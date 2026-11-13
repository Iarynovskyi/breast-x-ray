import type { Prisma } from '../generated/prisma/client';

/**
 * Пошук робочого списку за номером дослідження або кодом пацієнта (виправлення після ручної перевірки).
 *
 * Нормалізація: пробіли ігноруються; префікс пацієнта — кирилична П/п, латинська P/p (і схожа кирилична Р/р);
 * будь-який дефіс / тире або без нього; «№» на початку чи після префікса або без нього; провідні нулі або без них.
 * Часткові збіги: «43» — №0043, №0430–№0439, №4300…; з провідними нулями позиція фіксується як у «№0043»:
 * «004» — №0040–№0049, «0043» — лише №0043. Без префікса шукаються і номер дослідження, і код пацієнта; з префіксом —
 * лише пацієнт.
 */
export interface NumberQuery {
  /** true — був префікс пацієнта (П / P) */
  patientOnly: boolean;
  /** цифри як введено, з провідними нулями */
  digits: string;
  /** без провідних нулів ('' для «0», «000») */
  core: string;
}

const PAD = 4; // №0043, П-0043
const MAX_DIGITS = 9;

export function parseNumberQuery(text: string): NumberQuery | null {
  // без NFKC: вона перетворює «№» на «No»
  const t = text.replace(/\s+/g, '').replace(/[‐‑‒–—―−_]/g, '-');
  const m = /^№?([ПпPpРр])?-?№?-?(\d{1,9})$/.exec(t);
  if (!m) return null;
  const digits = m[2];
  return { patientOnly: Boolean(m[1]), digits, core: digits.replace(/^0+/, '') };
}

/** Діапазони номерів (Int), чий запис «№0043» відповідає запиту; числа без префікса — і як частковий збіг. */
export function numberRanges(q: NumberQuery): { gte: number; lte: number }[] {
  if (!q.core) return q.digits.length <= PAD ? [{ gte: 0, lte: 10 ** (PAD - q.digits.length) - 1 }] : [];
  const core = Number(q.core);
  if (q.digits !== q.core) {
    // провідні нулі: позиція в 4-значному записі фіксована
    if (q.digits.length >= PAD) return [{ gte: core, lte: core }];
    const span = 10 ** (PAD - q.digits.length);
    return [{ gte: core * span, lte: (core + 1) * span - 1 }];
  }
  // без нулів — номер, що починається з цих цифр: 43, 430–439, 4300–4399, …
  const out: { gte: number; lte: number }[] = [];
  for (let extra = 0; q.core.length + extra <= MAX_DIGITS; extra++) {
    const span = 10 ** extra;
    out.push({ gte: core * span, lte: (core + 1) * span - 1 });
  }
  return out;
}

/** Префікси коду пацієнта («П-0043», «П-043», «П-43»), що дають ті самі часткові збіги. */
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

/** Умова Prisma для робочого списку; null — запит не схожий на номер (результатів немає). */
export function searchWhere(text: string): Prisma.StudyWhereInput | null {
  const q = parseNumberQuery(text);
  if (!q) return null;
  const or: Prisma.StudyWhereInput[] = [];
  if (!q.patientOnly) for (const r of numberRanges(q)) or.push({ number: r });
  for (const prefix of patientCodePrefixes(q)) or.push({ patient: { code: { startsWith: prefix } } });
  return { OR: or };
}
