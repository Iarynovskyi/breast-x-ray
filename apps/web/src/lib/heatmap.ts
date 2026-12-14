import type { Prediction } from '../api/types';
import { levelOf } from './format';

export function mainFindingClass(preds: readonly Prediction[]): number | null {
  const rank = (p: Prediction) => (p.name_en === 'Support Devices' ? 1 : 0);
  const best = preds
    .filter((p) => p.name_en !== 'No Finding' && levelOf(p) !== 'unlikely' && !p.covered_by?.length)
    .sort((a, b) => rank(a) - rank(b) || b.probability - a.probability)[0];
  return best?.id ?? null;
}
