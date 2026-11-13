import type { Prediction } from '../common/types';
import { levelOf } from '../common/levels';

/**
 * Речення чернетки моделі (англійською), що заперечують стан, який класифікатор оцінив як «ймовірно».
 * Наприклад, «The lungs are clear.» при ймовірному ателектазі. Речення не видаляються з тексту — фронт їх
 * підсвічує. Правила — словник ключових слів і шаблонів заперечення, без NLP-моделі: вони навмисно прості й
 * перевіряються тестами; пропуски можливі (див. звіт phase1_web).
 */

export interface FlaggedSentence {
  /** Порядковий номер речення в тексті (0…), як у sentences(). */
  index: number;
  sentence: string;
  /** Стани (name_en) з рівнем «ймовірно», які речення заперечує. */
  classes: string[];
  classesUk: string[];
  reason: 'contradicts_likely';
}

/** Ключові слова станів у тексті висновку (регулярні вирази без меж слова — їх додає negates()). */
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

/** Загальні «чисті» фрази й стани, які вони заперечують. */
const GLOBAL_NEGATIONS: { pattern: RegExp; classes: string[] }[] = [
  {
    // «The lungs are clear», «clear lungs», «lungs are well expanded and clear». «The right lung is clear» — лише
    // один бік, стан може бути з іншого боку, тому односторонні фрази не враховуємо.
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
    // «No acute osseous abnormalities», «Bony structures are intact»
    pattern:
      /\bno (?:acute )?(?:osseous|bony) (?:abnormalit(?:y|ies)|injur(?:y|ies)|findings?)\b|\b(?:bony|osseous) structures? (?:is|are) intact\b/i,
    classes: ['Fracture'],
  },
  {
    // «The heart size is normal», «normal heart size», «cardiac silhouette is within normal limits»
    pattern:
      /\b(?:heart size|cardiac size|size of the heart|cardiac (?:and mediastinal )?silhouettes?|heart)\b[^.]*\b(?:is|are|remains?|appears?)\b[^.]*\b(?:normal|unremarkable|within normal limits|not enlarged)\b|\bnormal (?:heart|cardiac) size\b/i,
    classes: ['Cardiomegaly'],
  },
  {
    // «The cardiomediastinal silhouette is normal», «mediastinal and hilar contours are unremarkable»
    pattern:
      /\b(?:cardiomediastinal|mediastinal)\b[^.]*\b(?:silhouettes?|contours?)\b[^.]*\b(?:is|are|remains?|appears?)\b[^.]*\b(?:normal|unremarkable|within normal limits|not (?:enlarged|widened))\b/i,
    classes: ['Enlarged Cardiomediastinum'],
  },
  {
    pattern: /\bcardiomediastinal silhouette\b[^.]*\b(?:normal|unremarkable|within normal limits)\b/i,
    classes: ['Cardiomegaly'],
  },
];

/** «No change in …», «no interval change» — не заперечення стану, а порівняння: прибираємо перед перевіркою. */
const NOT_NEGATION = /\bno (?:significant |substantial |definite )?(?:interval )?changes?(?: in| of)?\b/gi;

/** Слова-заперечення перед ключовим словом (у межах речення, без іншого речення між ними). */
const NEG_BEFORE = '\\b(?:no|without|negative for|free of|resolution of|resolved|clear of|absence of)\\b';
/** Заперечення після ключового слова: «effusion is not seen», «… has resolved». */
const NEG_AFTER =
  '\\b(?:is|are|was|were|has|have)\\s+(?:not|no longer|resolved)\\b|\\b(?:not seen|not identified|not present|resolved)\\b';

function negates(sentence: string, keyword: string): boolean {
  const s = sentence.replace(NOT_NEGATION, ' ');
  const before = new RegExp(`${NEG_BEFORE}[^.;]*?\\b${keyword}\\b`, 'i');
  // «no X or Y» теж заперечує Y; «but» / «however» розриває заперечення
  const beforeMatch = before.exec(s);
  if (beforeMatch && !/\b(?:but|however|although|except)\b/i.test(beforeMatch[0])) return true;
  const after = new RegExp(`\\b${keyword}\\b[^.;]*?(?:${NEG_AFTER})`, 'i');
  return after.test(s);
}

/** Речення висновку: розбиття за кінцем речення і переносами рядків (як у тексті моделі). */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Які стани заперечує речення (name_en), без урахування рівнів. */
export function negatedClasses(sentence: string): string[] {
  const out = new Set<string>();
  for (const g of GLOBAL_NEGATIONS) if (g.pattern.test(sentence)) g.classes.forEach((c) => out.add(c));
  for (const [cls, keys] of Object.entries(KEYWORDS)) {
    if (keys.some((k) => negates(sentence, `(?:${k})`))) out.add(cls);
  }
  return [...out];
}

/** Речення, що заперечують стани з рівнем «ймовірно» («Без патологій» не враховується). */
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
        classesUk: classes.map((c) => likely.get(c) ?? c),
        reason: 'contradicts_likely',
      });
    }
  });
  return out;
}
