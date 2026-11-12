import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, send } from '../../api/client';
import type { ReviewState, StudyDetail, VerdictValue } from '../../api/types';

/** Затримка автозбереження після останньої зміни. */
export const SAVE_DEBOUNCE_MS = 1000;
/** Як часто продовжувати «В роботі», поки картка відкрита (блокування на сервері — 10 хв). */
export const LOCK_RENEW_MS = 3 * 60_000;

export interface DraftVerdict {
  verdict: VerdictValue;
  comment: string;
}

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: Date }
  | { kind: 'error'; message: string };

function draftFrom(r: ReviewState | null): Map<number, DraftVerdict> {
  return new Map(
    (r?.verdicts ?? []).map((v) => [v.classId, { verdict: v.verdict, comment: v.comment ?? '' }]),
  );
}

/**
 * Рецензія лікаря в картці:
 *  - відкриття картки -> «В роботі» (якщо вільно); поки картка відкрита — продовження раз на 3 хв; закриття — звільнення;
 *  - оцінки ✓ / ✗ і висновок — локальна чернетка, автозбереження через ~1 с після останньої зміни (робота не
 *    втрачається, навіть якщо сесія завершиться через неактивність);
 *  - підтвердження надсилає останні зміни разом із собою.
 */
export function useReview(s: StudyDetail) {
  const qc = useQueryClient();
  const id = s.id;
  const server = s.review;
  const [verdicts, setVerdicts] = useState<Map<number, DraftVerdict>>(() => draftFrom(server));
  const [conclusion, setConclusion] = useState<string | null>(null); // null — не редагував (шаблон / збережене)
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  // незбережені зміни: стан — для рендеру, ref — для асинхронного збереження
  const [dirtyState, setDirtyState] = useState(false);
  const dirty = useRef(false);
  const markDirty = useCallback((v: boolean) => {
    dirty.current = v;
    setDirtyState(v);
  }, []);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef({ verdicts, conclusion });
  useEffect(() => {
    latest.current = { verdicts, conclusion };
  }, [verdicts, conclusion]);

  // нова версія з сервера (SSE, інший лікар) — переносимо в чернетку, лише якщо немає незбережених змін
  const [seen, setSeen] = useState(server);
  if (server !== seen) {
    setSeen(server);
    if (!dirtyState) setVerdicts(draftFrom(server));
  }

  const apply = useCallback(
    (r: ReviewState) => {
      qc.setQueryData<StudyDetail>(['study', id], (old) => (old ? { ...old, review: r } : old));
    },
    [qc, id],
  );

  // «В роботі»: відкриття, продовження, звільнення
  useEffect(() => {
    let alive = true;
    send<ReviewState>('POST', `/api/studies/${id}/lock`, { mode: 'open' })
      .then((r) => alive && apply(r))
      .catch(() => undefined);
    const renew = window.setInterval(() => {
      send<ReviewState>('POST', `/api/studies/${id}/lock`, { mode: 'renew' })
        .then((r) => alive && apply(r))
        .catch(() => undefined);
    }, LOCK_RENEW_MS);
    return () => {
      alive = false;
      window.clearInterval(renew);
      void send('DELETE', `/api/studies/${id}/lock`, undefined, { keepalive: true, notify: false }).catch(
        () => undefined,
      );
    };
  }, [id, apply]);

  const body = useCallback(() => {
    const { verdicts: v, conclusion: c } = latest.current;
    return {
      verdicts: [...v.entries()].map(([classId, d]) => ({
        classId,
        verdict: d.verdict,
        comment: d.verdict === 'disagree' ? d.comment || null : null,
      })),
      ...(c !== null ? { conclusion: c } : {}),
    };
  }, []);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return;
    setSave({ kind: 'saving' });
    try {
      const r = await send<ReviewState>('PUT', `/api/studies/${id}/review`, body());
      markDirty(false);
      apply(r);
      setSave({ kind: 'saved', at: new Date() });
    } catch (e) {
      setSave({ kind: 'error', message: e instanceof ApiError ? e.message : 'Сервер недоступний' });
      if (e instanceof ApiError && e.status === 409) void qc.invalidateQueries({ queryKey: ['study', id] });
    }
  }, [id, body, apply, qc, markDirty]);

  const schedule = useCallback(() => {
    markDirty(true);
    setSave({ kind: 'pending' });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
  }, [flush, markDirty]);

  // при закритті картки — зберегти те, що ще не збереглося
  useEffect(() => () => void flush(), [flush]);

  const setVerdict = (classId: number, verdict: VerdictValue | null) => {
    setVerdicts((prev) => {
      const next = new Map(prev);
      if (verdict === null || prev.get(classId)?.verdict === verdict) next.delete(classId);
      else next.set(classId, { verdict, comment: prev.get(classId)?.comment ?? '' });
      return next;
    });
    schedule();
  };

  const setComment = (classId: number, comment: string) => {
    setVerdicts((prev) => {
      const cur = prev.get(classId);
      if (!cur) return prev;
      return new Map(prev).set(classId, { ...cur, comment });
    });
    schedule();
  };

  const editConclusion = (text: string) => {
    setConclusion(text);
    schedule();
  };

  const run = async (fn: () => Promise<ReviewState>) => {
    setBusy(true);
    try {
      const r = await fn();
      apply(r);
      void qc.invalidateQueries({ queryKey: ['studies'] });
      void qc.invalidateQueries({ queryKey: ['summary'] });
      return r;
    } finally {
      setBusy(false);
    }
  };

  return {
    review: server,
    verdicts,
    conclusion: conclusion ?? server?.conclusion ?? server?.conclusionTemplate ?? '',
    conclusionEdited: conclusion !== null,
    save,
    busy,
    setVerdict,
    setComment,
    editConclusion,
    /** pacsHeatmapClass — стан, чия теплова карта піде в Secondary Capture для PACS (зараз вибраний у переглядачі). */
    confirm: (pacsHeatmapClass?: number | null) =>
      run(async () => {
        window.clearTimeout(timer.current);
        const r = await send<ReviewState>('POST', `/api/studies/${id}/review/confirm`, {
          ...body(),
          ...(pacsHeatmapClass !== undefined && pacsHeatmapClass !== null ? { pacsHeatmapClass } : {}),
        });
        markDirty(false);
        setConclusion(null);
        setSave({ kind: 'idle' });
        return r;
      }),
    unconfirm: (reason: string) =>
      run(() => send<ReviewState>('POST', `/api/studies/${id}/review/unconfirm`, { reason })),
    takeOver: () => run(() => send<ReviewState>('POST', `/api/studies/${id}/lock`, { mode: 'takeover' })),
  };
}

export type ReviewApi = ReturnType<typeof useReview>;
