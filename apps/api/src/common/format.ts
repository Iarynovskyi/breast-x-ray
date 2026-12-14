import type { Lang } from '../i18n/messages';

export function studyLabel(n: number): string {
  return `№${String(n).padStart(4, '0')}`;
}

export function patientCodeLabel(code: string, lang: Lang): string {
  return lang === 'en' ? code.replace(/^П-/, 'P-') : code;
}

export function tzOffsetMinutes(timeZone: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (t: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - utcMs) / 60_000);
}

export function zonedWallTimeToUtc(wallAsUtcMs: number, timeZone: string): Date {
  const first = tzOffsetMinutes(timeZone, wallAsUtcMs);
  let utc = wallAsUtcMs - first * 60_000;
  // Другий прохід потрібен біля переходу на літній і зимовий час
  const second = tzOffsetMinutes(timeZone, utc);
  if (second !== first) utc = wallAsUtcMs - second * 60_000;
  return new Date(utc);
}

export function parseDicomOffset(offset?: string | null): number | null {
  const m = /^([+-])(\d{2})(\d{2})$/.exec((offset ?? '').trim());
  if (!m) return null;
  const minutes = Number(m[2]) * 60 + Number(m[3]);
  return m[1] === '-' ? -minutes : minutes;
}

export interface DicomTimeOptions {
  timeZone: string;
  offset?: string | null;
}

export function parseDicomDateTime(
  date: string | null | undefined,
  time: string | null | undefined,
  opts: DicomTimeOptions,
): Date | null {
  const d = (date ?? '').trim();
  if (!/^\d{8}$/.test(d)) return null;
  const t = (time ?? '').trim().replace(/[^0-9.]/g, '');
  const [y, mo, day] = [Number(d.slice(0, 4)), Number(d.slice(4, 6)), Number(d.slice(6, 8))];
  const [hh, mm, ss] = [Number(t.slice(0, 2) || 0), Number(t.slice(2, 4) || 0), Number(t.slice(4, 6) || 0)];
  const wall = Date.UTC(y, mo - 1, day, hh, mm, ss);
  const check = new Date(wall);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== day ||
    hh > 23 ||
    mm > 59 ||
    ss > 59
  ) {
    return null;
  }
  const fixed = parseDicomOffset(opts.offset);
  if (fixed !== null) return new Date(wall - fixed * 60_000);
  return zonedWallTimeToUtc(wall, opts.timeZone);
}
