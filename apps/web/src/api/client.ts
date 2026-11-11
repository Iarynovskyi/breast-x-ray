import { keepPreviousData, useQuery } from '@tanstack/react-query';

import type { Health, StudiesQuery, StudiesSummary, StudyDetail, StudyList } from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** GET /api/... -> JSON. Тексти помилок API — українською (поле message). */
export async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { Accept: 'application/json', ...init?.headers } });
  if (!res.ok) {
    let message = `Помилка сервера (${res.status})`;
    try {
      const body = (await res.json()) as { message?: string | string[] };
      if (body.message) message = Array.isArray(body.message) ? body.message.join('; ') : body.message;
    } catch {
      /* не JSON */
    }
    throw new ApiError(message, res.status);
  }
  return (await res.json()) as T;
}

export function studiesUrl(q: StudiesQuery): string {
  const p = new URLSearchParams({ queue: q.queue, page: String(q.page), pageSize: String(q.pageSize ?? 50) });
  if (q.risk) p.set('risk', q.risk);
  if (q.search?.trim()) p.set('search', q.search.trim());
  return `/api/studies?${p.toString()}`;
}

export const imageUrl = (id: string) => `/api/studies/${id}/image`;
export const heatmapUrl = (id: string, classId: number) => `/api/studies/${id}/heatmap?class=${classId}`;

export function useStudies(q: StudiesQuery) {
  return useQuery({
    queryKey: ['studies', q],
    queryFn: () => getJson<StudyList>(studiesUrl(q)),
    placeholderData: keepPreviousData,
  });
}

export function useSummary() {
  return useQuery({ queryKey: ['summary'], queryFn: () => getJson<StudiesSummary>('/api/studies/summary') });
}

export function useStudy(id: string | undefined) {
  return useQuery({
    queryKey: ['study', id],
    queryFn: () => getJson<StudyDetail>(`/api/studies/${id}`),
    enabled: Boolean(id),
  });
}

/** /api/health повертає 503 з тим самим JSON, коли щось недоступне — це теж відповідь, а не помилка. */
export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      const res = await fetch('/api/health');
      return (await res.json()) as Health;
    },
    refetchInterval: 30_000,
  });
}

export async function openInOhif(id: string): Promise<void> {
  const { url } = await getJson<{ url: string }>(`/api/studies/${id}/ohif-url`);
  window.open(url, '_blank', 'noopener');
}
