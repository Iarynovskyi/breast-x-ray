import type { Level, Prediction } from '../common/types';
import { levelOf } from '../common/types';

/**
 * Пороги зміни ймовірності між двома знімками — евристика, не клінічно валідовані значення.
 * ±0.15 помітно більше за типові коливання ймовірностей між повторними знімками одного пацієнта;
 * підлягає перевірці на парах follow-up (NIH) у фазі 4.
 */
export const DELTA_INCREASED = 0.15;
export const DELTA_DECREASED = -0.15;

export type DynamicsLabel = 'new' | 'increased' | 'decreased' | 'unchanged';

export const DYNAMICS_LABEL_UK: Record<DynamicsLabel, string> = {
  new: 'нове',
  increased: 'посилилось',
  decreased: 'зменшилось',
  unchanged: 'без змін',
};

export interface DynamicsRow {
  id: number;
  name_en: string;
  name_uk: string;
  previous: number;
  current: number;
  delta: number;
  previousLevel: Level;
  currentLevel: Level;
  label: DynamicsLabel;
  labelUk: string;
}

const ORDER: Record<DynamicsLabel, number> = { new: 0, increased: 1, decreased: 2, unchanged: 3 };

/** «Без патологій» не буває «новим»: поява цього стану означає покращення, а не нову знахідку. */
const NEVER_NEW = new Set(['No Finding']);

export function labelOf(prev: Prediction, curr: Prediction): DynamicsLabel {
  const delta = curr.probability - prev.probability;
  if (!NEVER_NEW.has(curr.name_en) && levelOf(prev) === 'unlikely' && levelOf(curr) !== 'unlikely')
    return 'new';
  // невелике eps: 0.65 − 0.5 у double = 0.15000000000000002, а 0.64 − 0.79 = −0.15000000000000002
  if (delta >= DELTA_INCREASED - 1e-9) return 'increased';
  if (delta <= DELTA_DECREASED + 1e-9) return 'decreased';
  return 'unchanged';
}

/** Порівняння з попереднім аналізом того самого пацієнта: спершу нові, посилені, зменшені; далі за |Δ|. */
export function compareAnalyses(current: Prediction[], previous: Prediction[]): DynamicsRow[] {
  const prevById = new Map(previous.map((p) => [p.id, p]));
  const rows: DynamicsRow[] = [];
  for (const curr of current) {
    const prev = prevById.get(curr.id);
    if (!prev) continue;
    const label = labelOf(prev, curr);
    rows.push({
      id: curr.id,
      name_en: curr.name_en,
      name_uk: curr.name_uk,
      previous: prev.probability,
      current: curr.probability,
      delta: curr.probability - prev.probability,
      previousLevel: levelOf(prev),
      currentLevel: levelOf(curr),
      label,
      labelUk: DYNAMICS_LABEL_UK[label],
    });
  }
  return rows.sort((a, b) => ORDER[a.label] - ORDER[b.label] || Math.abs(b.delta) - Math.abs(a.delta));
}
