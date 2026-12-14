import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError, errorText, send } from '../../api/client';
import type { ReviewState, StudyDetail, VerdictValue } from '../../api/types';
import i18n from '../../i18n';

export const SAVE_DEBOUNCE_MS = 1000;
export const VERDICT_SAVE_MS = 150;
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

// Правка живе, доки сервер не збереже цю або новішу версію
interface Edit<T> {
  value: T;
  v: number;
}

export interface LocalEdits {
  verdicts: Map<number, Edit<DraftVerdict | null>>;
  conclusion: Edit<string> | null;
}

export const NO_EDITS: LocalEdits = { verdicts: new Map(), conclusion: null };

export function serverVerdicts(r: ReviewState | null): Map<number, DraftVerdict> {
  return new Map(
    (r?.verdicts ?? []).map((v) => [v.classId, { verdict: v.verdict, comment: v.comment ?? '' }]),
  );
}

export function mergeVerdicts(r: ReviewState | null, edits: LocalEdits): Map<number, DraftVerdict> {
  const out = serverVerdicts(r);
  for (const [classId, e] of edits.verdicts) {
    if (e.value === null) out.delete(classId);
    else out.set(classId, e.value);
  }
  return out;
}

export function settle(edits: LocalEdits, sentVersion: number): LocalEdits {
  const verdicts = new Map([...edits.verdicts].filter(([, e]) => e.v > sentVersion));
  const conclusion = edits.conclusion && edits.conclusion.v > sentVersion ? edits.conclusion : null;
  return { verdicts, conclusion };
}

export const hasEdits = (e: LocalEdits) => e.verdicts.size > 0 || e.conclusion !== null;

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
  const flushRef = useRef<() => Promise<boolean>>(async () => true);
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

  const flush = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current);
    if (!hasEdits(latest.current.edits) || saving.current) return !saving.current;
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
        setSave({ kind: 'pending' });
        timer.current = window.setTimeout(() => void flushRef.current(), SAVE_DEBOUNCE_MS);
      } else {
        setSave({ kind: 'saved', at: new Date() });
      }
      return true;
    } catch (e) {
      setSave({ kind: 'error', message: errorText(e) });
      if (e instanceof ApiError && e.status === 409) void qc.invalidateQueries({ queryKey: ['study', id] });
      return false;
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
    conclusionManual: edits.conclusion !== null || Boolean(server?.conclusion),
    dirty: hasEdits(edits),
    save,
    busy,
    setVerdict,
    setComment,
    editConclusion,
    confirm: (pacsHeatmapClass?: number | null) =>
      run(async () => {
        window.clearTimeout(timer.current);
        while (saving.current) await new Promise((resolve) => window.setTimeout(resolve, 25));
        if (hasEdits(latest.current.edits) && !(await flushRef.current())) {
          throw new Error(i18n.t('study:conclusion.saveBeforeConfirm'));
        }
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
