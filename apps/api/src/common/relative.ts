export const RELATIVE_MIN = 1.5;
export const RELATIVE_MAX = 10;

export function relativeRisk(probability: number, prevalence: number | null | undefined): number | null {
  if (typeof prevalence !== 'number' || !(prevalence > 0) || !(probability > 0)) return null;
  const ratio = probability / prevalence;
  if (ratio < RELATIVE_MIN) return null;
  if (ratio >= RELATIVE_MAX) return RELATIVE_MAX;
  return Math.max(2, Math.round(ratio));
}
