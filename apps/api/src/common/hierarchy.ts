import { levelForDisplay, type LevelInput } from './levels';

export const SPECIFIC_CAUSES: Readonly<Record<string, readonly string[]>> = {
  'Lung Opacity': ['Atelectasis', 'Edema', 'Consolidation', 'Pneumonia', 'Lung Lesion'],
  'Enlarged Cardiomediastinum': ['Cardiomegaly'],
};

export const GENERAL_SIGNS: ReadonlySet<string> = new Set(Object.keys(SPECIFIC_CAUSES));

type Named = LevelInput & { name_en: string };

export function shownCauses(p: { name_en: string }, preds: readonly Named[]): string[] {
  const causes = SPECIFIC_CAUSES[p.name_en];
  if (!causes) return [];
  return preds
    .filter((c) => causes.includes(c.name_en) && levelForDisplay(c) !== 'unlikely')
    .map((c) => c.name_en);
}

export function coveredByCause(p: { name_en: string }, preds: readonly Named[]): boolean {
  return shownCauses(p, preds).length > 0;
}
