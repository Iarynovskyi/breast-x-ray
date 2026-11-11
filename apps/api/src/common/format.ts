/** №0042 — внутрішній номер дослідження для UI. */
export function studyLabel(n: number): string {
  return `№${String(n).padStart(4, '0')}`;
}

/** StudyDate (YYYYMMDD) + StudyTime (HHMMSS[.ffffff]) з DICOM -> Date (локальний час апарата як UTC) або null. */
export function parseDicomDateTime(date?: string | null, time?: string | null): Date | null {
  const d = (date ?? '').trim();
  if (!/^\d{8}$/.test(d)) return null;
  const t = (time ?? '').trim().replace(/[^0-9.]/g, '');
  const hh = t.slice(0, 2) || '00';
  const mm = t.slice(2, 4) || '00';
  const ss = t.slice(4, 6) || '00';
  const out = new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${hh}:${mm}:${ss}Z`);
  return Number.isNaN(out.getTime()) ? null : out;
}
