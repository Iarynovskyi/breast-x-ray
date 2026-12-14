import { keepPreviousData, useQuery } from '@tanstack/react-query';

import i18n from '../i18n';

import type {
  AdminUser,
  AnalysisSettingsState,
  AuditFilters,
  AuditPage,
  Connections,
  Health,
  ModelCard,
  AccuracySource,
  InputCheck,
  PatientOption,
  RadiologistMetrics,
  StudiesQuery,
  StudiesSummary,
  StudyDetail,
  StudyList,
  Stats,
  Upload,
  UploadConfig,
  UploadItemResult,
} from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly body?: unknown,
    readonly params?: Record<string, string | number>,
  ) {
    super(message);
  }
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'NETWORK') return i18n.t('common:errors.network');
    if (e.code && i18n.exists(`common:errors.code.${e.code}`)) {
      return i18n.t(`common:errors.code.${e.code}`, e.params ?? {}) as string;
    }
    if (e.status === 502 || e.status === 503 || e.status === 504) return i18n.t('common:errors.unavailable');
    if (e.status === 413) return i18n.t('common:errors.tooLarge');
    return e.message || i18n.t('common:errors.generic', { status: e.status });
  }
  return e instanceof Error ? e.message : String(e);
}

export function codedErrorText(err: { code: string; detail?: string } | null | undefined): string {
  if (!err) return '';
  const head = i18n.exists(`common:errors.code.${err.code}`)
    ? (i18n.t(`common:errors.code.${err.code}`) as string)
    : err.code;
  return err.detail ? `${head}: ${err.detail}` : head;
}

export const UNAUTHORIZED_EVENT = 'ms:unauthorized';
export const PASSWORD_REQUIRED_EVENT = 'ms:password-required';

let csrfToken = '';
export function setCsrfToken(token: string): void {
  csrfToken = token;
}

async function toError(res: Response): Promise<ApiError> {
  let message = '';
  let code: string | undefined;
  let body: unknown;
  let params: Record<string, string | number> | undefined;
  try {
    body = await res.json();
    const b = body as {
      message?: string | string[];
      code?: string;
      params?: Record<string, string | number>;
    };
    if (b.message) message = Array.isArray(b.message) ? b.message.join('; ') : b.message;
    code = b.code;
    params = b.params;
  } catch {}
  return new ApiError(message, res.status, code, body, params);
}

export async function apiFetch(path: string, init: RequestInit = {}, notify = true): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: 'same-origin', ...init });
  } catch {
    throw new ApiError('Network error', 0, 'NETWORK');
  }
  if (!res.ok) {
    const err = await toError(res);
    if (notify && err.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    if (notify && err.code === 'PASSWORD_CHANGE_REQUIRED')
      window.dispatchEvent(new Event(PASSWORD_REQUIRED_EVENT));
    throw err;
  }
  return res;
}

export async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, { ...init, headers: { Accept: 'application/json', ...init?.headers } });
  return (await res.json()) as T;
}

export async function send<T = unknown>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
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

export async function sendForm<T = unknown>(path: string, form: FormData): Promise<T> {
  const res = await apiFetch(path, {
    method: 'POST',
    headers: { Accept: 'application/json', 'X-CSRF-Token': csrfToken },
    body: form,
  });
  return (await res.json()) as T;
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
export function reportPdfUrl(id: string, heatmapClass?: number | null, lang?: 'en' | 'uk'): string {
  const q = new URLSearchParams();
  if (heatmapClass !== null && heatmapClass !== undefined) q.set('heatmap', String(heatmapClass));
  if (lang) q.set('lang', lang);
  const qs = q.toString();
  return `/api/studies/${id}/report.pdf${qs ? `?${qs}` : ''}`;
}

export function systemReportPdfUrl(id: string, heatmapClass?: number | null, lang?: 'en' | 'uk'): string {
  return reportPdfUrl(id, heatmapClass, lang).replace('/report.pdf', '/system-report.pdf');
}

export const uploadImageUrl = (id: string) => `/api/uploads/${id}/image`;

export function useUploads(device?: 'desktop' | 'mobile') {
  return useQuery({
    queryKey: ['uploads', device ?? 'all'],
    queryFn: () => getJson<Upload[]>(`/api/uploads?limit=30${device ? `&device=${device}` : ''}`),
    refetchInterval: (q) =>
      (q.state.data ?? []).some((u) => u.stage === 'uploaded' || u.stage === 'analyzing') ? 4000 : false,
  });
}

export function useUpload(id: string | undefined) {
  return useQuery({
    queryKey: ['uploads', 'one', id],
    queryFn: () => getJson<Upload>(`/api/uploads/${id}`),
    enabled: Boolean(id),
    refetchInterval: (q) =>
      q.state.data && (q.state.data.stage === 'uploaded' || q.state.data.stage === 'analyzing')
        ? 4000
        : false,
  });
}

export function useUploadConfig() {
  return useQuery({
    queryKey: ['uploads', 'config'],
    queryFn: () => getJson<UploadConfig>('/api/uploads/config'),
    staleTime: Infinity,
  });
}

export function usePatients(search: string) {
  const q = search.replace(/\D/g, '');
  return useQuery({
    queryKey: ['patients', q],
    queryFn: () => getJson<PatientOption[]>(`/api/patients?search=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
    staleTime: 30_000,
  });
}

export interface UploadFields {
  patientCode?: string;
  view?: 'auto' | 'PA' | 'AP';
  device?: 'desktop' | 'mobile';
  patientChoice?: 'file' | 'selected';
}

export function uploadFiles(
  files: Blob[],
  names: string[],
  f: UploadFields,
): Promise<{ items: UploadItemResult[] }> {
  const form = new FormData();
  for (const [k, v] of Object.entries(f)) if (v) form.append(k, v);
  files.forEach((file, i) => form.append('files', file, names[i] ?? `file-${i + 1}`));
  return sendForm('/api/uploads', form);
}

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

export function useModelDown(): boolean {
  return useHealth().data?.inference?.ok === false;
}

export async function openInOhif(id: string): Promise<void> {
  // Вікно відкривається до await, інакше браузер його заблокує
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

export function useStats(from: string, to: string) {
  return useQuery({
    queryKey: ['stats', from, to],
    queryFn: () => getJson<Stats>(`/api/stats?from=${from}&to=${to}`),
    placeholderData: keepPreviousData,
  });
}

export const verdictsCsvUrl = (from: string, to: string) => `/api/stats/verdicts.csv?from=${from}&to=${to}`;

export function useAdminUsers() {
  return useQuery({ queryKey: ['admin', 'users'], queryFn: () => getJson<AdminUser[]>('/api/users') });
}

export function useModelCard() {
  return useQuery({ queryKey: ['admin', 'model'], queryFn: () => getJson<ModelCard>('/api/admin/model') });
}

export function useAnalysisSettings() {
  return useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => getJson<AnalysisSettingsState>('/api/admin/settings'),
  });
}

export function useConnections() {
  return useQuery({
    queryKey: ['admin', 'connections'],
    queryFn: () => getJson<Connections>('/api/admin/connections'),
    refetchInterval: 30_000,
  });
}

function auditParams(f: AuditFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.login?.trim()) p.set('login', f.login.trim());
  if (f.action) p.set('action', f.action);
  if (f.study?.trim()) p.set('study', f.study.trim());
  if (f.from) p.set('from', new Date(`${f.from}T00:00:00`).toISOString());
  if (f.to) p.set('to', new Date(`${f.to}T23:59:59.999`).toISOString());
  return p;
}

export const auditCsvUrl = (f: AuditFilters) => `/api/audit.csv?${auditParams(f).toString()}`;

export function useAudit(f: AuditFilters, page: number, pageSize = 25) {
  const p = auditParams(f);
  p.set('page', String(page));
  p.set('pageSize', String(pageSize));
  return useQuery({
    queryKey: ['admin', 'audit', p.toString()],
    queryFn: () => getJson<AuditPage>(`/api/audit?${p.toString()}`),
    placeholderData: keepPreviousData,
  });
}

export interface About {
  version: string;
  facility: string;
  rules?: {
    level: { likelyMin: number; displayMethod?: string; noFindingCapped?: boolean; nonPathology?: string[] };
    risk: { critical: string[]; highProbability: number; nonPathology: string[]; generalSigns?: string[] };
  };
  lowAccuracy?: {
    auroc: number;
    minPositives?: number;
    classes: string[];
    perClass?: Record<string, { auroc: number; source: AccuracySource; positives: number | null }>;
  };
  model: {
    run: string | null;
    arch: string | null;
    paramsM: number | null;
    md5: string | null;
    nlpDecoder: string | null;
    inferenceVersion: string | null;
    valMacroAuroc: number | null;
    valImages: number | null;
    testMacroAuroc: number | null;
    testImages: number | null;
    nihMacroAuroc10: number | null;
    nihImages: number | null;
    perClassTest: Record<string, number> | null;
    radiologist?: RadiologistMetrics | null;
    inputCheck?: InputCheck | null;
  } | null;
}

export function useAbout() {
  return useQuery({ queryKey: ['about'], queryFn: () => getJson<About>('/api/about'), staleTime: 300_000 });
}
