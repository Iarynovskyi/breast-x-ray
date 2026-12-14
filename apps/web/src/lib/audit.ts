import type { AuditItem } from '../api/types';
import i18n from '../i18n';

export const AUDIT_ACTIONS = [
  'login',
  'login_failed',
  'login_rate_limited',
  'logout',
  'session_expired',
  'password_changed',
  'password_reset',
  'user_created',
  'user_disabled',
  'user_enabled',
  'user_roles_changed',
  'locale_changed',
  'study_opened',
  'study_taken_over',
  'review_saved',
  'review_confirmed',
  'review_unconfirmed',
  'pdf_exported',
  'ohif_opened',
  'study_uploaded',
  'study_extra_images',
  'study_reanalyzed',
  'results_exported',
  'settings_changed',
  'stats_exported',
  'audit_exported',
] as const;

const t = (k: string, o: Record<string, unknown> = {}) => i18n.t(`admin:audit.${k}`, o) as string;

export function auditAction(action: string): string {
  return t(`act.${action}`, { defaultValue: action });
}

export function auditSummary(r: AuditItem): string {
  const d = r.details ?? {};
  const parts: string[] = [];
  if (typeof d.number === 'number') parts.push(`№${String(d.number).padStart(4, '0')}`);
  if (typeof d.login === 'string' && r.objectType === 'user') parts.push(d.login);
  if (r.action === 'settings_changed' && Array.isArray(d.changes)) {
    for (const c of d.changes as { key: string; from: string; to: string }[]) {
      parts.push(`${t(`setting.${c.key}`, { defaultValue: c.key })}: ${c.from} → ${c.to}`);
    }
  }
  if (r.action === 'locale_changed' && typeof d.to === 'string') parts.push(`${String(d.from)} → ${d.to}`);
  if (r.action === 'user_roles_changed' && Array.isArray(d.to))
    parts.push(t('roles', { list: (d.to as string[]).join(', ') }));
  if (typeof d.reason === 'string') parts.push(t('reason', { reason: d.reason }));
  if (typeof d.files === 'number') parts.push(t('files', { count: d.files }));
  if (typeof d.rows === 'number') parts.push(t('rows', { count: d.rows }));
  if (typeof d.kind === 'string' && r.action === 'results_exported')
    parts.push(`${d.kind} v${String(d.version)}`);
  return parts.join(' · ');
}
