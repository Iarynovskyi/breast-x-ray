import type { Prediction } from '../common/types';
import { compareWithTruth, NIH_TO_MODEL, parseTruthFile, SHARED_CLASSES, truthClasses } from './nih-truth';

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
  it('мапінг як у дослідницькому репозиторії: 10 спільних станів', () => {
    expect(SHARED_CLASSES).toHaveLength(10);
    expect(new Set(Object.values(NIH_TO_MODEL))).toEqual(new Set(SHARED_CLASSES));
    expect(
      [...truthClasses(['Effusion', 'Mass', 'Nodule', 'Infiltration', 'Pleural_Thickening'])].sort(),
    ).toEqual(['Lung Lesion', 'Pleural Effusion', 'Pleural Other']);
  });

  it('влучання, пропуски, хибні тривоги (лише патології; рівень — за правилом API)', () => {
    const preds = [
      pr('Pleural Effusion', 0.8), // є в NIH, «ймовірно» -> влучання
      pr('Atelectasis', 0.1), // є в NIH, «малоймовірно» -> пропуск
      pr('Pneumothorax', 0.3), // немає, «можливо» -> хибна тривога
      pr('Cardiomegaly', 0.7), // немає, «ймовірно» -> хибна тривога «ймовірно»
      pr('Edema', 0.05), // немає, немає -> negative
      pr('No Finding', 0.6, 0.225, false), // показується, у підсумок не входить
      pr('Fracture', 0.9), // у NIH не розмічено -> не порівнюється
    ];
    const { rows, counts, unmapped } = compareWithTruth(['Effusion', 'Atelectasis', 'Infiltration'], preds);
    expect(counts).toEqual({ hit: 1, miss: 1, false_alarm: 2, false_alarm_likely: 1 });
    expect(unmapped).toEqual(['Infiltration']);
    expect(rows.map((r) => [r.name_en, r.level, r.outcome])).toEqual([
      ['Atelectasis', 'unlikely', 'miss'],
      ['Cardiomegaly', 'likely', 'false_alarm'],
      ['Edema', 'unlikely', 'negative'],
      ['No Finding', 'possible', 'false_alarm'],
      ['Pleural Effusion', 'likely', 'hit'],
      ['Pneumothorax', 'possible', 'false_alarm'],
    ]);
  });

  it('файл відповідності: JSONL, битий рядок пропускається, для однакового UID — останній запис', () => {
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
