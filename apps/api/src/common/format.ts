/** №0042 — внутрішній номер дослідження для UI. */
export function studyLabel(n: number): string {
  return `№${String(n).padStart(4, '0')}`;
}

/** Зсув поясу tz у момент utcMs, хвилини: настінний час у tz мінус UTC (Київ узимку = +120). */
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

/**
 * Настінний час у поясі timeZone -> момент UTC. Друга ітерація потрібна біля переходу на літній / зимовий час:
 * зсув у «наївний» момент і в справжній можуть відрізнятися на годину.
 */
export function zonedWallTimeToUtc(wallAsUtcMs: number, timeZone: string): Date {
  const first = tzOffsetMinutes(timeZone, wallAsUtcMs);
  let utc = wallAsUtcMs - first * 60_000;
  const second = tzOffsetMinutes(timeZone, utc);
  if (second !== first) utc = wallAsUtcMs - second * 60_000;
  return new Date(utc);
}

/** «+0200» / «-0530» (DICOM TimezoneOffsetFromUTC) -> хвилини, або null. */
export function parseDicomOffset(offset?: string | null): number | null {
  const m = /^([+-])(\d{2})(\d{2})$/.exec((offset ?? '').trim());
  if (!m) return null;
  const minutes = Number(m[2]) * 60 + Number(m[3]);
  return m[1] === '-' ? -minutes : minutes;
}

export interface DicomTimeOptions {
  /** Пояс лікарні (IANA, напр. Europe/Kyiv): у ньому апарат записує StudyDate / StudyTime. */
  timeZone: string;
  /** TimezoneOffsetFromUTC з DICOM, якщо апарат його пише — має перевагу над timeZone. */
  offset?: string | null;
}

/**
 * StudyDate (YYYYMMDD) + StudyTime (HHMMSS[.ffffff]) з DICOM -> момент UTC або null.
 * DICOM зберігає місцевий настінний час апарата без поясу, тож його треба тлумачити як час лікарні, а не як UTC.
 */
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
  // відкидаємо неіснуючі дати й час (20261332, 256000) замість тихого переносу на наступний день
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
