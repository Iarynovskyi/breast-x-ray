import { levelOf } from '../common/levels';
import type { Level, Prediction } from '../common/types';

/**
 * Демо на NIH ChestX-ray14: порівняння рівнів моделі з мітками NIH («Finding Labels» з Data_Entry_2017.csv).
 * Мапінг — як у дослідницькому репозиторії (mediscan/data/nih.py, NIH_TO_OURS): Effusion -> Pleural Effusion,
 * Mass | Nodule -> Lung Lesion, Pleural_Thickening -> Pleural Other, решта — напряму. Emphysema, Fibrosis, Hernia,
 * Infiltration у 14 станів моделі не входять; Enlarged Cardiomediastinum, Fracture, Lung Opacity і Support Devices
 * у NIH не розмічені — їх не порівнюємо. Мітки NIH видобуто з текстів звітів автоматично — вони теж шумні.
 */
export const NIH_TO_MODEL: Readonly<Record<string, string>> = {
  Atelectasis: 'Atelectasis',
  Cardiomegaly: 'Cardiomegaly',
  Consolidation: 'Consolidation',
  Edema: 'Edema',
  Effusion: 'Pleural Effusion',
  Mass: 'Lung Lesion',
  Nodule: 'Lung Lesion',
  Pleural_Thickening: 'Pleural Other',
  Pneumonia: 'Pneumonia',
  Pneumothorax: 'Pneumothorax',
  'No Finding': 'No Finding',
};

/** 10 спільних станів (порядок — як у моделі). */
export const SHARED_CLASSES = [
  'Atelectasis',
  'Cardiomegaly',
  'Consolidation',
  'Edema',
  'Lung Lesion',
  'No Finding',
  'Pleural Effusion',
  'Pleural Other',
  'Pneumonia',
  'Pneumothorax',
] as const;

/** Рядок файлу відповідності, який пише симулятор (поза git). */
export interface TruthRecord {
  study_instance_uid: string;
  file: string;
  /** «Finding Labels» NIH, напр. ["Effusion", "Infiltration"] */
  labels: string[];
  view?: string;
  followup?: number;
  sent_at?: string;
}

/**
 * hit — є в NIH і модель «можливо» / «ймовірно»; miss — є в NIH, модель «малоймовірно»;
 * false_alarm — немає в NIH, модель «можливо» / «ймовірно»; negative — немає ні там, ні там.
 */
export type TruthOutcome = 'hit' | 'miss' | 'false_alarm' | 'negative';

export interface TruthRow {
  name_en: string;
  name_uk: string;
  truth: boolean;
  level: Level;
  probability: number;
  outcome: TruthOutcome;
}

export interface TruthCounts {
  hit: number;
  miss: number;
  false_alarm: number;
  /** хибні тривоги з рівнем «ймовірно» (частина false_alarm) */
  false_alarm_likely: number;
}

export function emptyCounts(): TruthCounts {
  return { hit: 0, miss: 0, false_alarm: 0, false_alarm_likely: 0 };
}

/** Стани моделі, які NIH позначає для знімка (лише спільні). */
export function truthClasses(labels: readonly string[]): Set<string> {
  return new Set(labels.map((l) => NIH_TO_MODEL[l.trim()]).filter((x): x is string => Boolean(x)));
}

/**
 * Порівняння по спільних станах. «Без патологій» показується, але в підсумок (влучання / пропуски / хибні тривоги)
 * входять лише патології.
 */
export function compareWithTruth(
  labels: readonly string[],
  predictions: readonly Prediction[],
): { rows: TruthRow[]; counts: TruthCounts; unmapped: string[] } {
  const truth = truthClasses(labels);
  const byName = new Map(predictions.map((p) => [p.name_en, p]));
  const rows: TruthRow[] = [];
  const counts = emptyCounts();
  for (const name of SHARED_CLASSES) {
    const p = byName.get(name);
    if (!p) continue;
    const level = levelOf(p);
    const t = truth.has(name);
    const positive = level !== 'unlikely';
    const outcome: TruthOutcome = t ? (positive ? 'hit' : 'miss') : positive ? 'false_alarm' : 'negative';
    rows.push({ name_en: name, name_uk: p.name_uk, truth: t, level, probability: p.probability, outcome });
    if (name === 'No Finding' || outcome === 'negative') continue;
    counts[outcome]++;
    if (outcome === 'false_alarm' && level === 'likely') counts.false_alarm_likely++;
  }
  const unmapped = labels.map((l) => l.trim()).filter((l) => l && !(l in NIH_TO_MODEL));
  return { rows, counts, unmapped };
}

export function addCounts(a: TruthCounts, b: TruthCounts): TruthCounts {
  return {
    hit: a.hit + b.hit,
    miss: a.miss + b.miss,
    false_alarm: a.false_alarm + b.false_alarm,
    false_alarm_likely: a.false_alarm_likely + b.false_alarm_likely,
  };
}

/** Рядки JSONL; битий рядок пропускається, для однакового UID — останній запис. */
export function parseTruthFile(text: string): Map<string, TruthRecord> {
  const out = new Map<string, TruthRecord>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as Partial<TruthRecord>;
      if (typeof r.study_instance_uid === 'string' && typeof r.file === 'string' && Array.isArray(r.labels)) {
        out.set(r.study_instance_uid, {
          study_instance_uid: r.study_instance_uid,
          file: r.file,
          labels: r.labels.filter((x): x is string => typeof x === 'string'),
          view: typeof r.view === 'string' ? r.view : undefined,
          followup: typeof r.followup === 'number' ? r.followup : undefined,
          sent_at: typeof r.sent_at === 'string' ? r.sent_at : undefined,
        });
      }
    } catch {
      /* битий рядок (наприклад, обірваний запис) — пропускаємо */
    }
  }
  return out;
}
