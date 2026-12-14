import type { Prediction } from '../common/types';
import {
  compareWithTruth,
  latestPerFile,
  NIH_TO_MODEL,
  parseTruthFile,
  SHARED_CLASSES,
  sortingTable,
  truthClasses,
} from './nih-truth';

const pr = (
  name_en: string,
  probability: number,
  threshold = 0.25,
  is_detected = probability >= threshold,
): Prediction => ({
  id: 0,
  name_en,
  name_uk: `uk:${name_en}`,
  probability,
  threshold,
  is_detected,
  level: null,
});

describe('мітки NIH проти рівнів моделі', () => {
  it('мапінг як у дослідницькому репозиторії + Infiltration ≈ Lung Opacity: 11 спільних станів', () => {
    expect(SHARED_CLASSES).toHaveLength(11);
    expect(new Set(Object.values(NIH_TO_MODEL))).toEqual(new Set(SHARED_CLASSES));
    expect(
      [...truthClasses(['Effusion', 'Mass', 'Nodule', 'Infiltration', 'Pleural_Thickening'])].sort(),
    ).toEqual(['Lung Lesion', 'Lung Opacity', 'Pleural Effusion', 'Pleural Other']);
  });

  it('влучання, пропуски, хибні тривоги (лише патології; рівень: за правилом API)', () => {
    const preds = [
      pr('Pleural Effusion', 0.8),
      pr('Atelectasis', 0.1),
      pr('Pneumothorax', 0.3),
      pr('Cardiomegaly', 0.7),
      pr('Edema', 0.05),
      pr('No Finding', 0.6, 0.225, false),
      pr('Fracture', 0.9),
    ];
    const { rows, counts, countsLikely, unmapped } = compareWithTruth(
      ['Effusion', 'Atelectasis', 'Emphysema'],
      preds,
    );
    expect(counts).toEqual({ hit: 1, miss: 1, false_alarm: 2, false_alarm_likely: 1 });
    expect(countsLikely).toEqual({ hit: 1, miss: 1, false_alarm: 1, false_alarm_likely: 1 });
    expect(unmapped).toEqual(['Emphysema']);
    expect(rows.map((r) => [r.name_en, r.level, r.outcome])).toEqual([
      ['Atelectasis', 'unlikely', 'miss'],
      ['Cardiomegaly', 'likely', 'false_alarm'],
      ['Edema', 'unlikely', 'negative'],
      ['No Finding', 'possible', 'false_alarm'],
      ['Pleural Effusion', 'likely', 'hit'],
      ['Pneumothorax', 'possible', 'false_alarm'],
    ]);
  });

  it('Infiltration NIH ↔ Lung Opacity: збіг стану з приміткою approximate', () => {
    const { rows, counts } = compareWithTruth(['Infiltration'], [pr('Lung Opacity', 0.4)]);
    expect(rows).toEqual([
      {
        name_en: 'Lung Opacity',
        truth: true,
        approximate: true,
        level: 'possible',
        probability: 0.4,
        outcome: 'hit',
      },
    ]);
    expect(counts.hit).toBe(1);
  });

  it('сортування проти NIH: таблиця 2×2, ненадійні (risk null) не відкладені', () => {
    expect(
      sortingTable([
        { labels: ['Effusion'], risk: 'low' },
        { labels: ['Mass'], risk: 'high' },
        { labels: ['No Finding'], risk: 'low' },
        { labels: ['No Finding'], risk: null },
      ]),
    ).toEqual({ pathologyDeferred: 1, pathologyReview: 1, normalDeferred: 1, normalReview: 1 });
  });

  it('дублікати: той самий файл кілька разів рахується один раз, останнє дослідження', () => {
    const rows = latestPerFile([
      { file: 'a.png', number: 3 },
      { file: 'b.png', number: 4 },
      { file: 'a.png', number: 9 },
    ]);
    expect(rows).toEqual([
      { file: 'b.png', number: 4 },
      { file: 'a.png', number: 9 },
    ]);
  });

  it('файл відповідності: JSONL, битий рядок пропускається, для однакового UID: останній запис', () => {
    const text = [
      '{"study_instance_uid":"1.2","file":"a.png","labels":["No Finding"]}',
      '{обірвано',
      '',
      '{"study_instance_uid":"1.3","file":"b.png","labels":["Effusion"],"followup":2}',
      '{"study_instance_uid":"1.2","file":"c.png","labels":["Edema"]}',
      '{"study_instance_uid":"1.4","labels":["Edema"]}',
    ].join('\r\n');
    const m = parseTruthFile(text);
    expect([...m.keys()]).toEqual(['1.2', '1.3']);
    expect(m.get('1.2')?.file).toBe('c.png');
    expect(m.get('1.3')?.followup).toBe(2);
  });
});
