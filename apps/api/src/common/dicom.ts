import { randomBytes, randomUUID } from 'node:crypto';

import { tzOffsetMinutes } from './format';

/** Новий DICOM UID з UUID (корінь 2.25, PS3.5 B.2): не потребує зареєстрованого префікса. */
export function newUid(): string {
  return `2.25.${BigInt(`0x${randomUUID().replace(/-/g, '')}`).toString()}`;
}

/** Непрозорий ідентифікатор пацієнта для PatientID знімків, завантажених вручну: MEDISCAN-<20 hex>. */
export const OPAQUE_PID_PREFIX = 'MEDISCAN-';
export const OPAQUE_PID_RE = /^MEDISCAN-([0-9a-f]{20})$/;
export const newOpaqueId = (): string => randomBytes(10).toString('hex');

const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0');

/** Момент -> DICOM дата (YYYYMMDD), час (HHMMSS) і зсув (+HHMM) у поясі лікарні. */
export function dicomLocalDateTime(
  at: Date,
  timeZone: string,
): { date: string; time: string; offset: string } {
  const off = tzOffsetMinutes(timeZone, at.getTime());
  const wall = new Date(at.getTime() + off * 60_000);
  return {
    date: `${wall.getUTCFullYear()}${pad(wall.getUTCMonth() + 1)}${pad(wall.getUTCDate())}`,
    time: `${pad(wall.getUTCHours())}${pad(wall.getUTCMinutes())}${pad(wall.getUTCSeconds())}`,
    offset: `${off < 0 ? '-' : '+'}${pad(Math.trunc(Math.abs(off) / 60))}${pad(Math.abs(off) % 60)}`,
  };
}

export type FileKind = 'dicom' | 'jpeg' | 'png';

/** Тип файлу за вмістом (сигнатурою), а не за розширенням. DICOM — лише Part 10 (128 байт преамбули + DICM). */
export function sniffKind(buf: Buffer): FileKind | null {
  if (buf.length >= 132 && buf.subarray(128, 132).toString('latin1') === 'DICM') return 'dicom';
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  return null;
}
