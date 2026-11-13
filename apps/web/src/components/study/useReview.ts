import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError, send } from '../../api/client';
import type { ReviewState, StudyDetail, VerdictValue } from '../../api/types';

/** Затримка автозбереження після останньої зміни. */
export const SAVE_DEBOUNCE_MS = 1000;
/** ✓ / ✗ зберігаються майже одразу: від оцінки залежить чернетка висновку (стан з «Не згоден» з неї прибирається). */
export const VERDICT_SAVE_MS = 150;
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

/**
 * Локальна правка одного поля (оцінки стану або висновку) з номером версії. Правка живе, доки сервер не підтвердив
 * збереження саме цієї (або новішої) версії. Дані з сервера (SSE, відповідь на збереження, «В роботі») ніколи не
 * перезаписують правку — вони видні лише в полях, яких лікар не торкався.
 */
interface Edit<T> {
  value: T;
  v: number;
}

export interface LocalEdits {
  /** classId -> нова оцінка (null — оцінку знято). */
  verdicts: Map<number, Edit<DraftVerdict | null>>;
  conclusion: Edit<string> | null;
}

export const NO_EDITS: LocalEdits = { verdicts: new Map(), conclusion: null };

export function serverVerdicts(r: ReviewState | null): Map<number, DraftVerdict> {
  return new Map(
    (r?.verdicts ?? []).map((v) => [v.classId, { verdict: v.verdict, comment: v.comment ?? '' }]),
  );
}

/** Злиття поле за полем: сервер + локальні правки (правки мають пріоритет). */
export function mergeVerdicts(r: ReviewState | null, edits: LocalEdits): Map<number, DraftVerdict> {
  const out = serverVerdicts(r);
  for (const [classId, e] of edits.verdicts) {
    if (e.value === null) out.delete(classId);
    else out.set(classId, e.value);
  }
  return out;
}

/** Після успішного збереження: зняти правки, версія яких не новіша за надіслану (новіші — чекають наступного). */
export function settle(edits: LocalEdits, sentVersion: number): LocalEdits {
  const verdicts = new Map([...edits.verdicts].filter(([, e]) => e.v > sentVersion));
  const conclusion = edits.conclusion && edits.conclusion.v > sentVersion ? edits.conclusion : null;
  return { verdicts, conclusion };
}

export const hasEdits = (e: LocalEdits) => e.verdicts.size > 0 || e.conclusion !== null;

/**
 * Рецензія лікаря в картці:
 *  - відкриття картки -> «В роботі» (якщо вільно); поки картка відкрита — продовження раз на 3 хв; закриття — звільнення;
 *  - оцінки ✓ / ✗ і висновок — локальні правки поверх даних сервера, автозбереження через ~1 с після останньої зміни;
 *    оновлення з сервера (SSE, інший лікар, відповідь на збереження) не перезаписують незбережені правки;
 *  - підтвердження надсилає останні зміни разом із собою.
 */
export function useReview(s: StudyDetail) {
  const qc = useQueryClient();
  const id = s.id;
  const server = s.review;
  const [edits, setEdits] = useState<LocalEdits>(NO_EDITS);
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const version = useRef(0);
  const saving = useRef(false);
  // актуальна flush для таймерів (повторне збереження зсередини самої flush)
  const flushRef = useRef<() => Promise<void>>(async () => undefined);
  // останні значення для асинхронного збереження (обробники таймера бачать актуальний стан)
  const latest = useRef({ edits, server });
  useEffect(() => {
    latest.current = { edits, server };
  }, [edits, server]);

  const verdicts = useMemo(() => mergeVerdicts(server, edits), [server, edits]);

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

  /** Тіло збереження з поточних серверних даних і правок; повертає й версію, до якої воно актуальне. */
  const body = useCallback(() => {
    const { edits: e, server: r } = latest.current;
    const merged = mergeVerdicts(r, e);
    return {
      sentVersion: version.current,
      payload: {
        verdicts: [...merged.entries()].map(([classId, d]) => ({
          classId,
          verdict: d.verdict,
          comment: d.verdict === 'disagree' ? d.comment || null : null,
        })),
        ...(e.conclusion !== null ? { conclusion: e.conclusion.value } : {}),
      },
    };
  }, []);

  const flush = useCallback(async (): Promise<void> => {
    window.clearTimeout(timer.current);
    if (!hasEdits(latest.current.edits) || saving.current) return;
    saving.current = true;
    setSave({ kind: 'saving' });
    const { sentVersion, payload } = body();
    try {
      const r = await send<ReviewState>('PUT', `/api/studies/${id}/review`, payload);
      apply(r);
      const rest = settle(latest.current.edits, sentVersion);
      latest.current = { ...latest.current, edits: rest };
      setEdits(rest);
      if (hasEdits(rest)) {
        // за час збереження лікар змінив ще щось — зберегти й це
        setSave({ kind: 'pending' });
        timer.current = window.setTimeout(() => void flushRef.current(), SAVE_DEBOUNCE_MS);
      } else {
        setSave({ kind: 'saved', at: new Date() });
      }
    } catch (e) {
      setSave({ kind: 'error', message: e instanceof ApiError ? e.message : 'Сервер недоступний' });
      if (e instanceof ApiError && e.status === 409) void qc.invalidateQueries({ queryKey: ['study', id] });
    } finally {
      saving.current = false;
    }
  }, [id, body, apply, qc]);

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  const schedule = useCallback((delay: number = SAVE_DEBOUNCE_MS) => {
    setSave({ kind: 'pending' });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flushRef.current(), delay);
  }, []);

  // при закритті картки — зберегти те, що ще не збереглося
  useEffect(() => () => void flush(), [flush]);

  const edit = (f: (e: LocalEdits, v: number) => LocalEdits, delay?: number) => {
    const v = ++version.current;
    setEdits((prev) => {
      const next = f(prev, v);
      latest.current = { ...latest.current, edits: next };
      return next;
    });
    schedule(delay);
  };

  const setVerdict = (classId: number, verdict: VerdictValue | null) =>
    edit((prev, v) => {
      const cur = mergeVerdicts(latest.current.server, prev).get(classId);
      const value: DraftVerdict | null =
        verdict === null || cur?.verdict === verdict ? null : { verdict, comment: cur?.comment ?? '' };
      return { ...prev, verdicts: new Map(prev.verdicts).set(classId, { value, v }) };
    }, VERDICT_SAVE_MS);

  const setComment = (classId: number, comment: string) =>
    edit((prev, v) => {
      const cur = mergeVerdicts(latest.current.server, prev).get(classId);
      if (!cur) return prev;
      return { ...prev, verdicts: new Map(prev.verdicts).set(classId, { value: { ...cur, comment }, v }) };
    });

  const editConclusion = (text: string) => edit((prev, v) => ({ ...prev, conclusion: { value: text, v } }));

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
    conclusion: edits.conclusion?.value ?? server?.conclusion ?? server?.conclusionTemplate ?? '',
    conclusionEdited: edits.conclusion !== null,
    /** Лікар редагував текст висновку (зараз або раніше) — чернетка з шаблону вже не оновлюється сама. */
    conclusionManual: edits.conclusion !== null || Boolean(server?.conclusion),
    /** Є незбережені локальні правки. */
    dirty: hasEdits(edits),
    save,
    busy,
    setVerdict,
    setComment,
    editConclusion,
    /** pacsHeatmapClass — стан, чия теплова карта піде в Secondary Capture для PACS (зараз вибраний у переглядачі). */
    confirm: (pacsHeatmapClass?: number | null) =>
      run(async () => {
        window.clearTimeout(timer.current);
        const { payload } = body();
        const r = await send<ReviewState>('POST', `/api/studies/${id}/review/confirm`, {
          ...payload,
          ...(pacsHeatmapClass !== undefined && pacsHeatmapClass !== null ? { pacsHeatmapClass } : {}),
        });
        latest.current = { ...latest.current, edits: NO_EDITS };
        setEdits(NO_EDITS);
        setSave({ kind: 'idle' });
        return r;
      }),
    unconfirm: (reason: string) =>
      run(() => send<ReviewState>('POST', `/api/studies/${id}/review/unconfirm`, { reason })),
    takeOver: () => run(() => send<ReviewState>('POST', `/api/studies/${id}/lock`, { mode: 'takeover' })),
  };
}

export type ReviewApi = ReturnType<typeof useReview>;
