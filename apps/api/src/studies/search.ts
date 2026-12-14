import type { Prisma } from '../generated/prisma/client';

export interface NumberQuery {
  patientOnly: boolean;
  digits: string;
  core: string;
}

const PAD = 4;
const MAX_DIGITS = 9;

export function parseNumberQuery(text: string): NumberQuery | null {
  const t = text.replace(/\s+/g, '').replace(/[\u2010-\u2015\u2212_]/g, '-');
  const m = /^№?([ПпPpРр])?-?№?-?(\d{1,9})$/.exec(t);
  if (!m) return null;
  const digits = m[2];
  return { patientOnly: Boolean(m[1]), digits, core: digits.replace(/^0+/, '') };
}

export function numberRanges(q: NumberQuery): { gte: number; lte: number }[] {
  if (!q.core) return q.digits.length <= PAD ? [{ gte: 0, lte: 10 ** (PAD - q.digits.length) - 1 }] : [];
  const core = Number(q.core);
  if (q.digits !== q.core) {
    if (q.digits.length >= PAD) return [{ gte: core, lte: core }];
    const span = 10 ** (PAD - q.digits.length);
    return [{ gte: core * span, lte: (core + 1) * span - 1 }];
  }
  const out: { gte: number; lte: number }[] = [];
  for (let extra = 0; q.core.length + extra <= MAX_DIGITS; extra++) {
    const span = 10 ** extra;
    out.push({ gte: core * span, lte: (core + 1) * span - 1 });
  }
  return out;
}

export function patientCodePrefixes(q: NumberQuery): string[] {
  if (!q.core || q.digits !== q.core) {
    const d = q.digits.length < PAD ? q.digits : q.digits.replace(/^0+/, '').padStart(PAD, '0');
    return [`П-${d}`];
  }
  const out: string[] = [];
  for (let zeros = Math.max(0, PAD - q.core.length); zeros >= 0; zeros--)
    out.push(`П-${'0'.repeat(zeros)}${q.core}`);
  return out;
}

export function searchWhere(text: string): Prisma.StudyWhereInput | null {
  const q = parseNumberQuery(text);
  if (!q) return null;
  const or: Prisma.StudyWhereInput[] = [];
  if (!q.patientOnly) for (const r of numberRanges(q)) or.push({ number: r });
  for (const prefix of patientCodePrefixes(q)) or.push({ patient: { code: { startsWith: prefix } } });
  return { OR: or };
}
