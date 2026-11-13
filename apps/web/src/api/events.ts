import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { pushCriticalAlert } from '../lib/alerts';
import { apiFetch } from './client';

export type LiveState = 'connecting' | 'live' | 'reconnecting';

const EVENTS = ['study.received', 'study.analyzed', 'study.failed', 'study.updated'] as const;

/**
 * Живе оновлення через SSE /api/events (лише після входу: cookie сесії надсилається автоматично): на кожну подію
 * про дослідження оновлюються робочий список, лічильники і картка цього дослідження. EventSource сам
 * перепідключається після обриву.
 */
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
        // новий «першочерговий» з критичним станом — звуковий і візуальний сигнал (якщо увімкнено в меню)
        if (e.type === 'study.analyzed' && d.studyId && d.critical?.length) {
          pushCriticalAlert({ studyId: d.studyId, number: d.number ?? 0, critical: d.critical });
        }
      } catch {
        /* ігноруємо зіпсовану подію */
      }
      void qc.invalidateQueries({ queryKey: ['studies'] });
      void qc.invalidateQueries({ queryKey: ['summary'] });
      void qc.invalidateQueries({ queryKey: ['uploads'] });
      if (studyId) void qc.invalidateQueries({ queryKey: ['study', studyId] });
    };
    for (const t of EVENTS) es.addEventListener(t, onStudy as EventListener);
    es.onopen = () => setState('live');
    es.onerror = () => {
      setState('reconnecting');
      // CLOSED — сервер відповів не 200 (зазвичай 401: сесія закінчилась). Перевіряємо сесію: 401 переведе на вхід
      if (es.readyState === EventSource.CLOSED) {
        void apiFetch('/api/auth/me').catch(() => undefined);
      }
    };
    return () => es.close();
  }, [qc]);
  return state;
}
