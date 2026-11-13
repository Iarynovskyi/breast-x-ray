import type { Level, Prediction } from '../common/types';
import { levelOf } from '../common/levels';

/**
 * Пороги зміни ймовірності між двома знімками — евристика, не клінічно валідовані значення.
 * ±0.15 помітно більше за типові коливання ймовірностей між повторними знімками одного пацієнта;
 * підлягає перевірці на парах follow-up (NIH) у фазі 4.
 */
export const DELTA_INCREASED = 0.15;
export const DELTA_DECREASED = -0.15;

export type DynamicsLabel = 'new' | 'increased' | 'decreased' | 'unchanged' | 'not_comparable';

export const DYNAMICS_LABEL_UK: Record<DynamicsLabel, string> = {
  new: 'нове',
  increased: 'посилилось',
  decreased: 'зменшилось',
  unchanged: 'без змін',
  not_comparable: 'не порівнюється',
};

/**
 * Стани, які залежать від розміру серця / середостіння на знімку. На AP серце й середостіння виглядають більшими,
 * ніж на PA (геометричне збільшення), тож між різними проєкціями їх не порівнюємо.
 */
export const VIEW_DEPENDENT = new Set(['Cardiomegaly', 'Enlarged Cardiomediastinum']);

export const DIFFERENT_VIEWS_WARNING =
  'Різні проєкції (AP/PA): порівняння розміру серця і середостіння некоректне';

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

export interface Dynamics {
  /** Попередження для всього порівняння (різні проєкції) або null. */
  warning: string | null;
  previousView: string | null;
  currentView: string | null;
  rows: DynamicsRow[];
}

const ORDER: Record<DynamicsLabel, number> = {
  new: 0,
  increased: 1,
  decreased: 2,
  unchanged: 3,
  not_comparable: 4,
};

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

function normView(v: string | null | undefined): string | null {
  const s = (v ?? '').trim().toUpperCase();
  return s || null;
}

/** Проєкції різні, лише якщо обидві відомі (з DICOM) і не збігаються. Невідома проєкція — не різниця. */
export function viewsDiffer(previousView?: string | null, currentView?: string | null): boolean {
  const a = normView(previousView);
  const b = normView(currentView);
  return a !== null && b !== null && a !== b;
}

/**
 * Порівняння з попереднім аналізом того самого пацієнта: спершу нові, посилені, зменшені, без змін; далі — стани,
 * що не порівнюються; усередині групи — за |Δ|. Якщо проєкції різні — попередження, а для кардіомегалії й
 * розширення середостіння мітка «не порівнюється» (Δ лишається довідково).
 */
export function compareAnalyses(
  current: Prediction[],
  previous: Prediction[],
  views: { previousView?: string | null; currentView?: string | null } = {},
): Dynamics {
  const differ = viewsDiffer(views.previousView, views.currentView);
  const prevById = new Map(previous.map((p) => [p.id, p]));
  const rows: DynamicsRow[] = [];
  for (const curr of current) {
    const prev = prevById.get(curr.id);
    if (!prev) continue;
    const label: DynamicsLabel =
      differ && VIEW_DEPENDENT.has(curr.name_en) ? 'not_comparable' : labelOf(prev, curr);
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
  rows.sort((a, b) => ORDER[a.label] - ORDER[b.label] || Math.abs(b.delta) - Math.abs(a.delta));
  return {
    warning: differ ? DIFFERENT_VIEWS_WARNING : null,
    previousView: normView(views.previousView),
    currentView: normView(views.currentView),
    rows,
  };
}
