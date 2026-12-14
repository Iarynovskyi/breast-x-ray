import type { Prediction } from '../common/types';
import { levelForDisplay as levelOf } from '../common/levels';

export interface FlaggedSentence {
  index: number;
  sentence: string;
  classes: string[];
  reason: 'contradicts_likely';
}

const KEYWORDS: Record<string, string[]> = {
  Atelectasis: ['atelecta\\w*'],
  Cardiomegaly: [
    'cardiomegaly',
    'cardiac enlargement',
    'enlarged heart',
    'enlargement of the (?:heart|cardiac silhouette)',
  ],
  Consolidation: ['consolidations?', 'airspace disease'],
  Edema: ['(?:pulmonary |interstitial )?edema', 'vascular congestion', 'congestive failure', 'chf'],
  'Enlarged Cardiomediastinum': ['mediastinal widening', 'widened mediastinum', 'mediastinal enlargement'],
  Fracture: ['fractures?'],
  'Lung Lesion': ['nodules?', 'mass(?:es)?', 'lesions?'],
  'Lung Opacity': ['opacit(?:y|ies)', 'opacifications?', 'infiltrates?'],
  'Pleural Effusion': ['(?:pleural )?effusions?'],
  'Pleural Other': ['pleural thickening', 'pleural plaques?', 'fibrothorax'],
  Pneumonia: ['pneumonias?', 'infectious process', 'infection'],
  Pneumothorax: ['pneumothora(?:x|ces)'],
  'Support Devices': ['(?:support )?devices?', 'lines?', 'tubes?', 'catheters?', 'pacemakers?'],
};

const GLOBAL_NEGATIONS: { pattern: RegExp; classes: string[] }[] = [
  {
    pattern:
      /(?<!\b(?:right|left) )\blungs?\b[^.]*\b(?:are|is|remains?|appears?)\b[^.]*\bclear\b|\bclear lungs?\b/i,
    classes: ['Atelectasis', 'Consolidation', 'Edema', 'Lung Lesion', 'Lung Opacity', 'Pneumonia'],
  },
  {
    pattern:
      /\bno (?:evidence of )?(?:definite |significant )?acute (?:cardiopulmonary|intrathoracic|pulmonary) (?:process|abnormality|disease|findings?)\b/i,
    classes: [
      'Atelectasis',
      'Consolidation',
      'Edema',
      'Lung Opacity',
      'Pneumonia',
      'Pleural Effusion',
      'Pneumothorax',
    ],
  },
  {
    pattern:
      /\bno (?:acute )?(?:osseous|bony) (?:abnormalit(?:y|ies)|injur(?:y|ies)|findings?)\b|\b(?:bony|osseous) structures? (?:is|are) intact\b/i,
    classes: ['Fracture'],
  },
  {
    pattern:
      /\b(?:heart size|cardiac size|size of the heart|cardiac (?:and mediastinal )?silhouettes?|heart)\b[^.]*\b(?:is|are|remains?|appears?)\b[^.]*\b(?:normal|unremarkable|within normal limits|not enlarged)\b|\bnormal (?:heart|cardiac) size\b/i,
    classes: ['Cardiomegaly'],
  },
  {
    pattern:
      /\b(?:cardiomediastinal|mediastinal)\b[^.]*\b(?:silhouettes?|contours?)\b[^.]*\b(?:is|are|remains?|appears?)\b[^.]*\b(?:normal|unremarkable|within normal limits|not (?:enlarged|widened))\b/i,
    classes: ['Enlarged Cardiomediastinum'],
  },
  {
    pattern: /\bcardiomediastinal silhouette\b[^.]*\b(?:normal|unremarkable|within normal limits)\b/i,
    classes: ['Cardiomegaly'],
  },
];

const NOT_NEGATION = /\bno (?:significant |substantial |definite )?(?:interval )?changes?(?: in| of)?\b/gi;

const NEG_BEFORE = '\\b(?:no|without|negative for|free of|resolution of|resolved|clear of|absence of)\\b';
const NEG_AFTER =
  '\\b(?:is|are|was|were|has|have)\\s+(?:not|no longer|resolved)\\b|\\b(?:not seen|not identified|not present|resolved)\\b';

function negates(sentence: string, keyword: string): boolean {
  const s = sentence.replace(NOT_NEGATION, ' ');
  const before = new RegExp(`${NEG_BEFORE}[^.;]*?\\b${keyword}\\b`, 'i');
  const beforeMatch = before.exec(s);
  if (beforeMatch && !/\b(?:but|however|although|except)\b/i.test(beforeMatch[0])) return true;
  const after = new RegExp(`\\b${keyword}\\b[^.;]*?(?:${NEG_AFTER})`, 'i');
  return after.test(s);
}

export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function negatedClasses(sentence: string): string[] {
  const out = new Set<string>();
  for (const g of GLOBAL_NEGATIONS) if (g.pattern.test(sentence)) g.classes.forEach((c) => out.add(c));
  for (const [cls, keys] of Object.entries(KEYWORDS)) {
    if (keys.some((k) => negates(sentence, `(?:${k})`))) out.add(cls);
  }
  return [...out];
}

export function contradictingSentences(text: string, predictions: Prediction[]): FlaggedSentence[] {
  const likely = new Map(
    predictions
      .filter((p) => p.name_en !== 'No Finding' && levelOf(p) === 'likely')
      .map((p) => [p.name_en, p.name_uk]),
  );
  if (!likely.size) return [];
  const out: FlaggedSentence[] = [];
  sentences(text).forEach((sentence, index) => {
    const classes = negatedClasses(sentence).filter((c) => likely.has(c));
    if (classes.length) {
      out.push({
        index,
        sentence,
        classes,
        reason: 'contradicts_likely',
      });
    }
  });
  return out;
}
