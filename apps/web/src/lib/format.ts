import type { Level, Risk, StudyStatus, WarningReason } from '../api/types';
import i18n, { currentLang, intlLocale } from '../i18n';

const t = (key: string, opts: Record<string, unknown> = {}) => i18n.t(key, opts) as string;

export function levelOf(p: { level: Level | null; is_detected: boolean }): Level {
  return p.level ?? (p.is_detected ? 'possible' : 'unlikely');
}

export function levelLabel(level: Level): string {
  return t(`common:level.${level}`);
}

export function pct(p: number): string {
  return new Intl.NumberFormat(intlLocale(), { style: 'percent', maximumFractionDigits: 0 }).format(p);
}

export function num(v: number, digits = 2): string {
  return new Intl.NumberFormat(intlLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(v);
}

export function patientLabel(code: string): string {
  return currentLang() === 'en' ? code.replace(/^П-/, 'P-') : code;
}

export function className(nameEn: string): string {
  return t(`common:class.${nameEn}`, { defaultValue: nameEn });
}

export function classNameLower(nameEn: string): string {
  const n = className(nameEn);
  return n.charAt(0).toLocaleLowerCase(intlLocale()) + n.slice(1);
}

export function riskLabel(risk: Risk): string {
  return t(`common:risk.${risk}`);
}

export function sourceLabel(source: string): string {
  return t(`common:source.${source}`, { defaultValue: source });
}

export function statusLabel(
  s: { status: StudyStatus; lock: { login: string } | null },
  forTechnician = false,
): string {
  if (s.lock) return t('common:status.locked', { login: s.lock.login });
  if (s.status === 'done' && forTechnician) return t('common:status.doneTech');
  return t(`common:status.${s.status}`);
}

const two = (n: number) => String(n).padStart(2, '0');

export function timeLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return hm;
  const dm = new Intl.DateTimeFormat(intlLocale(), { day: '2-digit', month: '2-digit' }).format(d);
  return `${dm}, ${hm}`;
}

export function agoLabel(iso: string, now: Date = new Date()): string {
  const s = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (s < 60) return t('common:ago.justNow');
  const m = Math.floor(s / 60);
  if (m < 60) return t('common:ago.minutes', { count: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('common:ago.hours', { count: h });
  return '';
}

export function dateTimeLabel(iso: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

export function dateLabel(iso: string): string {
  return new Intl.DateTimeFormat(intlLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
    new Date(iso),
  );
}

export function viewLabel(s: { viewCode?: string | null; viewPosition?: string | null }): string {
  const code = s.viewCode || (s.viewPosition ? s.viewPosition.toUpperCase() : 'unknown');
  return t(`common:view.${code}`, { defaultValue: code });
}

export function warningText(
  w: WarningReason | { code: string; message: string; params?: Record<string, string> },
): string {
  const key = `common:warning.${w.code}`;
  const params = 'params' in w ? (w.params ?? {}) : {};
  const needs = (i18n.t(key, { lng: 'en', defaultValue: '' }) as string).match(/\{\{(\w+)\}\}/g) ?? [];
  const missing = needs.some((m) => !params[m.slice(2, -2)]);
  return i18n.exists(key) && !missing ? t(key, params) : w.message;
}
