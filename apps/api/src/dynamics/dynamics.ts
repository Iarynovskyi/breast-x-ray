import type { Level, Prediction } from '../common/types';
import { levelForDisplay as levelOf } from '../common/levels';

export const DELTA_INCREASED = 0.15;
export const DELTA_DECREASED = -0.15;

export type DynamicsLabel = 'new' | 'increased' | 'decreased' | 'unchanged' | 'not_comparable';

export const VIEW_DEPENDENT = new Set(['Cardiomegaly', 'Enlarged Cardiomediastinum']);

export const DIFFERENT_VIEWS_WARNING = 'different_views';

export interface DynamicsRow {
  id: number;
  name_en: string;
  previous: number;
  current: number;
  delta: number;
  previousLevel: Level;
  currentLevel: Level;
  label: DynamicsLabel;
}

export interface Dynamics {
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

const NEVER_NEW = new Set(['No Finding']);

export function labelOf(prev: Prediction, curr: Prediction): DynamicsLabel {
  const delta = curr.probability - prev.probability;
  if (!NEVER_NEW.has(curr.name_en) && levelOf(prev) === 'unlikely' && levelOf(curr) !== 'unlikely')
    return 'new';
  if (delta >= DELTA_INCREASED - 1e-9) return 'increased';
  if (delta <= DELTA_DECREASED + 1e-9) return 'decreased';
  return 'unchanged';
}

function normView(v: string | null | undefined): string | null {
  const s = (v ?? '').trim().toUpperCase();
  return s || null;
}

export function viewsDiffer(previousView?: string | null, currentView?: string | null): boolean {
  const a = normView(previousView);
  const b = normView(currentView);
  return a !== null && b !== null && a !== b;
}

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
      previous: prev.probability,
      current: curr.probability,
      delta: curr.probability - prev.probability,
      previousLevel: levelOf(prev),
      currentLevel: levelOf(curr),
      label,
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
