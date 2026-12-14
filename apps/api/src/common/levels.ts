import type { Level, Prediction } from './types';

export const LIKELY_MIN_PROBABILITY = 0.5;

export const NON_PATHOLOGY: ReadonlySet<string> = new Set(['No Finding', 'Support Devices']);

export const DISPLAY_METHODS = ['risk', 'spec90'] as const;
export type DisplayMethod = (typeof DISPLAY_METHODS)[number];
export const DEFAULT_DISPLAY_METHOD: DisplayMethod = 'spec90';

export type LevelInput = Pick<Prediction, 'name_en' | 'probability' | 'threshold' | 'is_detected'> & {
  display_threshold?: number | null;
};

export function levelForRisk(p: LevelInput): Level {
  if (!(p.probability >= p.threshold)) return 'unlikely';
  if (p.name_en === 'No Finding' && !p.is_detected) return 'possible';
  return p.probability >= LIKELY_MIN_PROBABILITY ? 'likely' : 'possible';
}

export function displayThreshold(p: LevelInput): number {
  const d = p.display_threshold;
  return typeof d === 'number' && Number.isFinite(d) ? Math.max(d, p.threshold) : p.threshold;
}

export function levelForDisplay(p: LevelInput): Level {
  const risk = levelForRisk(p);
  if (risk !== 'possible') return risk;
  return p.probability >= displayThreshold(p) ? 'possible' : 'unlikely';
}

export function hiddenInDisplay(p: LevelInput): boolean {
  return levelForRisk(p) !== 'unlikely' && levelForDisplay(p) === 'unlikely';
}

export function withDisplayThresholds<T extends Pick<Prediction, 'name_en' | 'threshold'>>(
  preds: readonly T[],
  method: DisplayMethod,
  sets: Record<string, Record<string, number>> | null | undefined,
  critical: ReadonlySet<string>,
): (T & { display_threshold: number })[] {
  const set = method === 'risk' ? null : (sets?.[method] ?? null);
  return preds.map((p) => {
    const extra = set?.[p.name_en];
    const display =
      critical.has(p.name_en) || typeof extra !== 'number' ? p.threshold : Math.max(p.threshold, extra);
    return { ...p, display_threshold: display };
  });
}

export function levelRuleParams(displayMethod: DisplayMethod) {
  return {
    likelyMin: LIKELY_MIN_PROBABILITY,
    displayMethod,
    noFindingCapped: true,
    nonPathology: [...NON_PATHOLOGY],
  };
}

export function noFindingCapped(p: LevelInput): boolean {
  return (
    p.name_en === 'No Finding' &&
    levelForRisk(p) === 'possible' &&
    p.probability >= LIKELY_MIN_PROBABILITY &&
    p.probability >= p.threshold
  );
}

export function noFindingCapNote(
  p: LevelInput,
  all: readonly (Prediction & { display_threshold?: number | null })[],
): { pathologies: { name_en: string; probability: number; level: Level }[] } | null {
  if (!noFindingCapped(p)) return null;
  const path = all.filter((x) => !NON_PATHOLOGY.has(x.name_en)).sort((a, b) => b.probability - a.probability);
  const shown = path.filter((x) => levelForDisplay(x) !== 'unlikely');
  const found = shown.length ? shown : path.filter((x) => levelForRisk(x) !== 'unlikely');
  return {
    pathologies: found.map((x) => ({
      name_en: x.name_en,
      probability: x.probability,
      level: levelForDisplay(x) === 'unlikely' ? levelForRisk(x) : levelForDisplay(x),
    })),
  };
}

export type LeveledPrediction = Prediction & {
  level: Level;
  model_level: Level | null;
  display_threshold?: number | null;
};

export function withLevels<T extends Prediction>(preds: readonly T[]): (T & LeveledPrediction)[] {
  return preds.map((p) => {
    const stored = p as T & { model_level?: Level | null };
    return {
      ...p,
      level: levelForRisk(p),
      model_level: stored.model_level !== undefined ? stored.model_level : (p.level ?? null),
    };
  });
}
