import type { AuditItem } from '../api/types';

/** Дії журналу українською (порядок — як у фільтрі). */
export const ACTION_UK: Record<string, string> = {
  login: 'вхід',
  login_failed: 'невдалий вхід',
  login_rate_limited: 'блокування входу за IP',
  logout: 'вихід',
  session_expired: 'сесію завершено (тайм-аут)',
  password_changed: 'зміна пароля',
  password_reset: 'скидання пароля',
  user_created: 'створено користувача',
  user_disabled: 'вимкнено користувача',
  user_enabled: 'увімкнено користувача',
  user_roles_changed: 'змінено ролі',
  study_opened: 'відкрито дослідження',
  study_taken_over: 'взято на себе',
  review_saved: 'збережено чернетку',
  review_confirmed: 'підтверджено висновок',
  review_unconfirmed: 'скасовано підтвердження',
  pdf_exported: 'експорт PDF',
  ohif_opened: 'відкрито OHIF',
  study_uploaded: 'завантажено знімки',
  study_extra_images: 'додаткові знімки',
  study_reanalyzed: 'повторний аналіз',
  results_exported: 'результати в PACS',
  settings_changed: 'змінено налаштування',
  stats_exported: 'експорт статистики',
  audit_exported: 'експорт журналу',
};

const SETTING_UK: Record<string, string> = { threshold_method: 'поріг', triage_target: 'ціль сортування' };

/** Коротко про подробиці запису (без даних пацієнта — їх у журналі й немає). */
export function auditSummary(r: AuditItem): string {
  const d = r.details ?? {};
  const parts: string[] = [];
  if (typeof d.number === 'number') parts.push(`№${String(d.number).padStart(4, '0')}`);
  if (typeof d.login === 'string' && r.objectType === 'user') parts.push(d.login);
  if (r.action === 'settings_changed' && Array.isArray(d.changes)) {
    for (const c of d.changes as { key: string; from: string; to: string }[]) {
      parts.push(`${SETTING_UK[c.key] ?? c.key}: ${c.from} → ${c.to}`);
    }
  }
  if (r.action === 'user_roles_changed' && Array.isArray(d.to))
    parts.push(`ролі: ${(d.to as string[]).join(', ')}`);
  if (typeof d.reason === 'string') parts.push(`причина: ${d.reason}`);
  if (typeof d.files === 'number') parts.push(`файлів: ${d.files}`);
  if (typeof d.rows === 'number') parts.push(`рядків: ${d.rows}`);
  if (typeof d.kind === 'string' && r.action === 'results_exported')
    parts.push(`${d.kind} v${String(d.version)}`);
  return parts.join(' · ');
}
