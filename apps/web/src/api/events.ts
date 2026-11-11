import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

export type LiveState = 'connecting' | 'live' | 'reconnecting';

const EVENTS = ['study.received', 'study.analyzed', 'study.failed'] as const;

/**
 * Живе оновлення через SSE /api/events: на кожну подію про дослідження оновлюються робочий список, лічильники
 * і картка цього дослідження. EventSource сам перепідключається після обриву.
 */
export function useLiveEvents(): LiveState {
  const qc = useQueryClient();
  const [state, setState] = useState<LiveState>('connecting');
  useEffect(() => {
    const es = new EventSource('/api/events');
    const onStudy = (e: MessageEvent<string>) => {
      let studyId: string | undefined;
      try {
        studyId = (JSON.parse(e.data) as { studyId?: string }).studyId;
      } catch {
        /* ігноруємо зіпсовану подію */
      }
      void qc.invalidateQueries({ queryKey: ['studies'] });
      void qc.invalidateQueries({ queryKey: ['summary'] });
      if (studyId) void qc.invalidateQueries({ queryKey: ['study', studyId] });
    };
    for (const t of EVENTS) es.addEventListener(t, onStudy as EventListener);
    es.onopen = () => setState('live');
    es.onerror = () => setState('reconnecting');
    return () => es.close();
  }, [qc]);
  return state;
}
