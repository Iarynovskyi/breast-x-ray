import type { Prediction } from '../common/types';
import { contradictingSentences, negatedClasses, sentences } from './contradictions';

function p(name_en: string, level: Prediction['level'], name_uk = `uk:${name_en}`): Prediction {
  return {
    id: 0,
    name_en,
    name_uk,
    probability: level === 'likely' ? 0.9 : level === 'possible' ? 0.4 : 0.1,
    threshold: 0.3,
    is_detected: level !== 'unlikely',
    level,
  };
}

describe('sentences', () => {
  it('ділить за крапками й переносами рядків', () => {
    expect(sentences('The heart size is normal.\nThe lungs are clear. No effusion.')).toEqual([
      'The heart size is normal.',
      'The lungs are clear.',
      'No effusion.',
    ]);
  });
});

describe('negatedClasses', () => {
  it.each([
    ['The lungs are clear.', ['Atelectasis', 'Lung Opacity', 'Pneumonia']],
    ['There is no pleural effusion or pneumothorax.', ['Pleural Effusion', 'Pneumothorax']],
    ['No focal consolidation is seen.', ['Consolidation']],
    ['The heart size is normal.', ['Cardiomegaly']],
    [
      'The cardiomediastinal silhouette is within normal limits.',
      ['Cardiomegaly', 'Enlarged Cardiomediastinum'],
    ],
    ['No acute cardiopulmonary process.', ['Pneumothorax', 'Edema', 'Pleural Effusion']],
    ['Pneumothorax has resolved.', ['Pneumothorax']],
    ['There is no evidence of pulmonary edema.', ['Edema']],
    ['No definite acute cardiopulmonary process.', ['Pneumothorax', 'Atelectasis']],
    ['No acute osseous abnormalities.', ['Fracture']],
    ['Bony structures are intact.', ['Fracture']],
    ['No displaced rib fractures identified.', ['Fracture']],
    [
      'The cardiac and mediastinal silhouettes are unremarkable.',
      ['Cardiomegaly', 'Enlarged Cardiomediastinum'],
    ],
  ])('%s', (sentence, expected) => {
    const got = negatedClasses(sentence);
    for (const c of expected) expect(got).toContain(c);
  });

  it.each([
    'Small left pleural effusion.',
    'There is a moderate right pneumothorax.',
    'No change in the moderate left pleural effusion.',
    'No interval change in the right basilar atelectasis.',
    'Cardiomegaly is again noted.',
    'No pneumothorax, but there is a small left effusion.',
    'The right lung remains clear.',
  ])('не заперечує стан: %s', (sentence) => {
    const got = negatedClasses(sentence);
    if (sentence.includes('effusion')) expect(got).not.toContain('Pleural Effusion');
    if (sentence.includes('atelectasis')) expect(got).not.toContain('Atelectasis');
    if (sentence.includes('Cardiomegaly')) expect(got).not.toContain('Cardiomegaly');
    if (sentence.startsWith('There is a moderate')) expect(got).not.toContain('Pneumothorax');
    if (sentence.startsWith('The right lung')) expect(got).not.toContain('Atelectasis');
  });
});

describe('contradictingSentences', () => {
  const text =
    'The heart size is normal.\nThe mediastinal and hilar contours are normal.\nThere is no pleural effusion or pneumothorax.\nThe lungs are clear.';

  it('позначає речення, що заперечують стани «ймовірно» (приклад з прогону: ателектаз)', () => {
    const preds = [
      p('Atelectasis', 'likely', 'Ателектаз'),
      p('Pneumothorax', 'likely', 'Пневмоторакс'),
      p('Edema', 'possible'),
    ];
    const flagged = contradictingSentences(text, preds);
    expect(flagged).toEqual([
      {
        index: 2,
        sentence: 'There is no pleural effusion or pneumothorax.',
        classes: ['Pneumothorax'],
        classesUk: ['Пневмоторакс'],
        reason: 'contradicts_likely',
      },
      {
        index: 3,
        sentence: 'The lungs are clear.',
        classes: ['Atelectasis'],
        classesUk: ['Ателектаз'],
        reason: 'contradicts_likely',
      },
    ]);
  });

  it('стани «можливо» й «Без патологій» не враховуються', () => {
    expect(contradictingSentences(text, [p('Edema', 'possible'), p('No Finding', 'likely')])).toEqual([]);
  });

  it('кардіомегалія «ймовірно» проти «heart size is normal»', () => {
    const flagged = contradictingSentences(text, [p('Cardiomegaly', 'likely')]);
    expect(flagged.map((f) => f.index)).toEqual([0]);
  });

  it('порожній текст — порожній список', () => {
    expect(contradictingSentences('', [p('Atelectasis', 'likely')])).toEqual([]);
  });
});
