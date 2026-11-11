import { keepPreviousData, useQuery } from '@tanstack/react-query';

import type { Health, StudiesQuery, StudiesSummary, StudyDetail, StudyList } from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

/** Події для AuthProvider: сесія закінчилась (401) або треба змінити пароль. */
export const UNAUTHORIZED_EVENT = 'ms:unauthorized';
export const PASSWORD_REQUIRED_EVENT = 'ms:password-required';

/** Токен CSRF поточної сесії (з /api/auth/me або відповіді входу) — для змінюючих запитів. */
let csrfToken = '';
export function setCsrfToken(token: string): void {
  csrfToken = token;
}

async function toError(res: Response): Promise<ApiError> {
  let message = `Помилка сервера (${res.status})`;
  let code: string | undefined;
  let body: unknown;
  try {
    body = await res.json();
    const b = body as { message?: string | string[]; code?: string };
    if (b.message) message = Array.isArray(b.message) ? b.message.join('; ') : b.message;
    code = b.code;
  } catch {
    /* не JSON */
  }
  return new ApiError(message, res.status, code, body);
}

/**
 * Будь-який запит до /api: 401 (сесія закінчилась) і 403 «змініть пароль» сповіщають AuthProvider, який
 * переводить на сторінку входу / зміни пароля. Запит самого входу — без сповіщення (його 401 — «неправильний пароль»).
 */
export async function apiFetch(path: string, init: RequestInit = {}, notify = true): Promise<Response> {
  const res = await fetch(path, { credentials: 'same-origin', ...init });
  if (!res.ok) {
    const err = await toError(res);
    if (notify && err.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    if (notify && err.code === 'PASSWORD_CHANGE_REQUIRED')
      window.dispatchEvent(new Event(PASSWORD_REQUIRED_EVENT));
    throw err;
  }
  return res;
}

/** GET /api/... -> JSON. Тексти помилок API — українською (поле message). */
export async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, { ...init, headers: { Accept: 'application/json', ...init?.headers } });
  return (await res.json()) as T;
}

/** POST / PUT / DELETE з JSON і токеном CSRF. 204 -> undefined. */
export async function send<T = unknown>(
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  opts: { notify?: boolean; keepalive?: boolean } = {},
): Promise<T> {
  const res = await apiFetch(
    path,
    {
      method,
      keepalive: opts.keepalive,
      headers: {
        Accept: 'application/json',
        'X-CSRF-Token': csrfToken,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    opts.notify ?? true,
  );
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export function studiesUrl(q: StudiesQuery): string {
  const p = new URLSearchParams({ queue: q.queue, page: String(q.page), pageSize: String(q.pageSize ?? 50) });
  if (q.risk) p.set('risk', q.risk);
  if (q.search?.trim()) p.set('search', q.search.trim());
  if (q.hideReviewed) p.set('hideReviewed', 'true');
  return `/api/studies?${p.toString()}`;
}

export const imageUrl = (id: string) => `/api/studies/${id}/image`;
export const heatmapUrl = (id: string, classId: number) => `/api/studies/${id}/heatmap?class=${classId}`;
export const reportPdfUrl = (id: string, heatmapClass?: number | null) =>
  `/api/studies/${id}/report.pdf${heatmapClass !== null && heatmapClass !== undefined ? `?heatmap=${heatmapClass}` : ''}`;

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

/** /api/health/details повертає 503 з тим самим JSON, коли щось недоступне — це теж відповідь, а не помилка. */
export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      const res = await fetch('/api/health/details', { credentials: 'same-origin' });
      if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
      return (await res.json()) as Health;
    },
    refetchInterval: 30_000,
  });
}

export async function openInOhif(id: string): Promise<void> {
  // вікно відкривається одразу (інакше браузер блокує спливне вікно після await), адреса — після відповіді API
  const w = window.open('about:blank', '_blank');
  try {
    const { url } = await getJson<{ url: string }>(`/api/studies/${id}/ohif-url`);
    if (w) {
      w.opener = null;
      w.location.href = url;
    } else {
      window.open(url, '_blank', 'noopener');
    }
  } catch (e) {
    w?.close();
    throw e;
  }
}
