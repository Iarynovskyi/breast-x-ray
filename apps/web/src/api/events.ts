import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { pushCriticalAlert } from '../lib/alerts';
import { apiFetch } from './client';

export type LiveState = 'connecting' | 'live' | 'reconnecting';

const EVENTS = ['study.received', 'study.analyzed', 'study.failed', 'study.updated'] as const;

export function useLiveEvents(): LiveState {
  const qc = useQueryClient();
  const [state, setState] = useState<LiveState>('connecting');
  useEffect(() => {
    const es = new EventSource('/api/events');
    const onStudy = (e: MessageEvent<string>) => {
      let studyId: string | undefined;
      try {
        const d = JSON.parse(e.data) as { studyId?: string; number?: number; critical?: string[] | null };
        studyId = d.studyId;
        if (e.type === 'study.analyzed' && d.studyId && d.critical?.length) {
          pushCriticalAlert({ studyId: d.studyId, number: d.number ?? 0, critical: d.critical });
        }
      } catch {}
      void qc.invalidateQueries({ queryKey: ['studies'] });
      void qc.invalidateQueries({ queryKey: ['summary'] });
      void qc.invalidateQueries({ queryKey: ['uploads'] });
      if (studyId) void qc.invalidateQueries({ queryKey: ['study', studyId] });
    };
    for (const t of EVENTS) es.addEventListener(t, onStudy as EventListener);
    es.onopen = () => setState('live');
    es.onerror = () => {
      setState('reconnecting');
      if (es.readyState === EventSource.CLOSED) {
        void apiFetch('/api/auth/me').catch(() => undefined);
      }
    };
    return () => es.close();
  }, [qc]);
  return state;
}
