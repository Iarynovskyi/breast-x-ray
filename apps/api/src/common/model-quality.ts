export const LOW_ACCURACY_AUROC = 0.75;
export const MIN_RADIOLOGIST_POSITIVES = 10;

export const ACCURACY_SOURCES = ['chexpert_radiologists', 'nih', 'mimic_test'] as const;
export type AccuracySource = (typeof ACCURACY_SOURCES)[number];

export interface ClassAccuracy {
  auroc: number;
  source: AccuracySource;
  positives: number | null;
}

export interface ClassQuality {
  auroc: number | null;
  auroc_source: AccuracySource | null;
  low_accuracy: boolean;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function perClass(v: unknown): Record<string, { auroc: number; positives: number | null }> {
  const out: Record<string, { auroc: number; positives: number | null }> = {};
  for (const [name, m] of Object.entries(obj(v) ?? {})) {
    const auroc = num(m) ?? num(obj(m)?.auroc);
    if (auroc !== null) out[name] = { auroc, positives: num(obj(m)?.pos) };
  }
  return out;
}

export function classAccuracy(card: unknown): Record<string, ClassAccuracy> | null {
  const c = obj(card);
  if (!c) return null;
  const rad = obj(obj(c.radiologist_metrics)?.chexpert_valid_radiologists);
  const radiologists = perClass(rad?.per_class);
  for (const [key, m] of Object.entries(rad ?? {})) {
    const match = /^(\w+)_outside_macro$/.exec(key);
    const auroc = num(obj(m)?.auroc);
    if (match && auroc !== null) {
      const name = match[1].charAt(0).toUpperCase() + match[1].slice(1);
      radiologists[name] = { auroc, positives: num(obj(m)?.pos) };
    }
  }
  const nih = {
    ...perClass(obj(obj(c.metrics)?.nih_test)?.per_class_auroc),
    ...perClass(obj(obj(c.radiologist_metrics)?.nih_test_external)?.per_class),
  };
  const mimic = perClass(obj(c.metrics)?.test_per_class_auroc);

  const out: Record<string, ClassAccuracy> = {};
  for (const name of new Set([...Object.keys(radiologists), ...Object.keys(nih), ...Object.keys(mimic)])) {
    const r = radiologists[name];
    if (r && (r.positives ?? 0) >= MIN_RADIOLOGIST_POSITIVES)
      out[name] = { auroc: r.auroc, source: 'chexpert_radiologists', positives: r.positives };
    else if (nih[name]) out[name] = { auroc: nih[name].auroc, source: 'nih', positives: null };
    else if (mimic[name]) out[name] = { auroc: mimic[name].auroc, source: 'mimic_test', positives: null };
  }
  return out;
}

export function classQuality(
  name_en: string,
  accuracy: Record<string, ClassAccuracy> | null | undefined,
): ClassQuality {
  const a = accuracy?.[name_en];
  return {
    auroc: a?.auroc ?? null,
    auroc_source: a?.source ?? null,
    low_accuracy: a !== undefined && a.auroc < LOW_ACCURACY_AUROC,
  };
}

export function lowAccuracyClasses(accuracy: Record<string, ClassAccuracy> | null | undefined): string[] {
  return Object.keys(accuracy ?? {})
    .filter((k) => classQuality(k, accuracy).low_accuracy)
    .sort();
}
