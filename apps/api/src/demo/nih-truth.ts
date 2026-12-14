import { levelForDisplay as levelOf } from '../common/levels';
import type { Level, Prediction } from '../common/types';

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
  Infiltration: 'Lung Opacity',
  'No Finding': 'No Finding',
};

export const APPROXIMATE: ReadonlySet<string> = new Set(['Lung Opacity']);

export const SHARED_CLASSES = [
  'Atelectasis',
  'Cardiomegaly',
  'Consolidation',
  'Edema',
  'Lung Lesion',
  'Lung Opacity',
  'No Finding',
  'Pleural Effusion',
  'Pleural Other',
  'Pneumonia',
  'Pneumothorax',
] as const;

export interface TruthRecord {
  study_instance_uid: string;
  file: string;
  labels: string[];
  view?: string;
  followup?: number;
  sent_at?: string;
}

export type TruthOutcome = 'hit' | 'miss' | 'false_alarm' | 'negative';

export interface TruthRow {
  name_en: string;
  truth: boolean;
  approximate: boolean;
  level: Level;
  probability: number;
  outcome: TruthOutcome;
}

export interface TruthCounts {
  hit: number;
  miss: number;
  false_alarm: number;
  false_alarm_likely: number;
}

export function emptyCounts(): TruthCounts {
  return { hit: 0, miss: 0, false_alarm: 0, false_alarm_likely: 0 };
}

export function truthClasses(labels: readonly string[]): Set<string> {
  return new Set(labels.map((l) => NIH_TO_MODEL[l.trim()]).filter((x): x is string => Boolean(x)));
}

export function compareWithTruth(
  labels: readonly string[],
  predictions: readonly Prediction[],
): { rows: TruthRow[]; counts: TruthCounts; countsLikely: TruthCounts; unmapped: string[] } {
  const truth = truthClasses(labels);
  const byName = new Map(predictions.map((p) => [p.name_en, p]));
  const rows: TruthRow[] = [];
  const counts = emptyCounts();
  const countsLikely = emptyCounts();
  for (const name of SHARED_CLASSES) {
    const p = byName.get(name);
    if (!p) continue;
    const level = levelOf(p);
    const t = truth.has(name);
    const positive = level !== 'unlikely';
    const outcome: TruthOutcome = t ? (positive ? 'hit' : 'miss') : positive ? 'false_alarm' : 'negative';
    rows.push({
      name_en: name,
      truth: t,
      approximate: APPROXIMATE.has(name),
      level,
      probability: p.probability,
      outcome,
    });
    if (name === 'No Finding') continue;
    if (outcome !== 'negative') {
      counts[outcome]++;
      if (outcome === 'false_alarm' && level === 'likely') counts.false_alarm_likely++;
    }
    const likely = level === 'likely';
    const lo: TruthOutcome = t ? (likely ? 'hit' : 'miss') : likely ? 'false_alarm' : 'negative';
    if (lo !== 'negative') {
      countsLikely[lo]++;
      if (lo === 'false_alarm') countsLikely.false_alarm_likely++;
    }
  }
  const unmapped = labels.map((l) => l.trim()).filter((l) => l && !(l in NIH_TO_MODEL));
  return { rows, counts, countsLikely, unmapped };
}

export function nihHasPathology(labels: readonly string[]): boolean {
  return labels.some((l) => l.trim() && l.trim() !== 'No Finding');
}

export interface SortingTable {
  pathologyDeferred: number;
  pathologyReview: number;
  normalDeferred: number;
  normalReview: number;
}

export function sortingTable(
  rows: readonly { labels: readonly string[]; risk: string | null }[],
): SortingTable {
  const t: SortingTable = { pathologyDeferred: 0, pathologyReview: 0, normalDeferred: 0, normalReview: 0 };
  for (const r of rows) {
    const path = nihHasPathology(r.labels);
    const deferred = r.risk === 'low';
    if (path && deferred) t.pathologyDeferred++;
    else if (path) t.pathologyReview++;
    else if (deferred) t.normalDeferred++;
    else t.normalReview++;
  }
  return t;
}

export function latestPerFile<T extends { file: string; number: number }>(rows: readonly T[]): T[] {
  const by = new Map<string, T>();
  for (const r of rows) {
    const prev = by.get(r.file);
    if (!prev || r.number > prev.number) by.set(r.file, r);
  }
  return [...by.values()].sort((a, b) => a.number - b.number);
}

export function addCounts(a: TruthCounts, b: TruthCounts): TruthCounts {
  return {
    hit: a.hit + b.hit,
    miss: a.miss + b.miss,
    false_alarm: a.false_alarm + b.false_alarm,
    false_alarm_likely: a.false_alarm_likely + b.false_alarm_likely,
  };
}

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
    } catch {}
  }
  return out;
}
