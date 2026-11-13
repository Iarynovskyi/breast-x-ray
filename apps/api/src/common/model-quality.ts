/**
 * Позначка «низька точність моделі»: стани, у яких AUROC моделі на тестовій вибірці MIMIC (model_card.json,
 * metrics.test_per_class_auroc) нижче 0.75. Для них висновок моделі — лише орієнтир.
 */
export const LOW_ACCURACY_AUROC = 0.75;

export const LOW_ACCURACY_HINT_UK =
  'Низька точність моделі для цього стану (AUROC на тестовій вибірці нижче 0,75): ' +
  'модель часто помиляється — оцінюйте за знімком, а не за рівнем.';

export interface ClassQuality {
  test_auroc: number | null;
  low_accuracy: boolean;
}

export function classQuality(
  name_en: string,
  testAuroc: Record<string, number> | null | undefined,
): ClassQuality {
  const v = testAuroc?.[name_en];
  const auroc = typeof v === 'number' && Number.isFinite(v) ? v : null;
  return { test_auroc: auroc, low_accuracy: auroc !== null && auroc < LOW_ACCURACY_AUROC };
}

export function lowAccuracyClasses(testAuroc: Record<string, number> | null | undefined): string[] {
  return Object.keys(testAuroc ?? {})
    .filter((k) => classQuality(k, testAuroc).low_accuracy)
    .sort();
}
