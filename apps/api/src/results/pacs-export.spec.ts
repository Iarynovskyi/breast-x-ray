import type { Prediction } from '../common/types';
import { normalizePatientCode } from '../uploads/uploads.service';
import { heatmapClassFor, parsePacsDestination } from './pacs-export.service';

function p(id: number, name_en: string, probability: number): Prediction {
  return {
    id,
    name_en,
    name_uk: name_en,
    probability,
    threshold: 0.5,
    is_detected: probability > 0.5,
    level: null,
  };
}

describe('PACS', () => {
  it('PACS_DESTINATION: AE@host:port', () => {
    expect(parsePacsDestination('EXTPACS@192.168.1.10:104')).toEqual({
      aet: 'EXTPACS',
      host: '192.168.1.10',
      port: 104,
    });
    expect(parsePacsDestination('PACS_1@pacs.local:11112')).toMatchObject({
      host: 'pacs.local',
      port: 11112,
    });
    expect(parsePacsDestination('')).toBeNull();
    expect(parsePacsDestination('192.168.1.10:104')).toBeNull();
  });

  it('теплова карта: вибір лікаря, інакше найімовірніша знахідка (не «Без патологій» і не пристрої)', () => {
    const preds = [
      p(8, 'No Finding', 0.95),
      p(13, 'Support Devices', 0.9),
      p(9, 'Pleural Effusion', 0.6),
      p(1, 'Cardiomegaly', 0.2),
    ];
    expect(heatmapClassFor(preds, null)?.id).toBe(9);
    expect(heatmapClassFor(preds, 1)?.id).toBe(1);
    expect(heatmapClassFor(preds, 99)?.id).toBe(9);
    expect(heatmapClassFor([p(8, 'No Finding', 0.9)], null)).toBeNull();
    expect(heatmapClassFor([p(8, 'No Finding', 0.9), p(1, 'Cardiomegaly', 0.2)], null)).toBeNull();
    expect(heatmapClassFor([p(13, 'Support Devices', 0.9), p(8, 'No Finding', 0.6)], null)?.id).toBe(13);
    expect(heatmapClassFor([], null)).toBeNull();
  });

  it('теплова карта за замовчуванням: головна знахідка: загальна ознака, яку пояснює показана причина, пропускається', () => {
    const preds = [
      p(7, 'Lung Opacity', 0.82),
      p(0, 'Atelectasis', 0.74),
      p(4, 'Enlarged Cardiomediastinum', 0.7),
      p(1, 'Cardiomegaly', 0.6),
    ];
    expect(heatmapClassFor(preds, null)?.id).toBe(0);
    expect(heatmapClassFor(preds, 7)?.id).toBe(7);
    expect(heatmapClassFor([p(7, 'Lung Opacity', 0.67), p(0, 'Atelectasis', 0.05)], null)?.id).toBe(7);
  });
});

describe('номер пацієнта для завантаження', () => {
  it.each([
    ['П-0187', 'П-0187'],
    ['п0187', 'П-0187'],
    ['187', 'П-0187'],
    ['P-187', 'П-0187'],
    [' П-12345 ', 'П-12345'],
  ])('%s -> %s', (raw, code) => expect(normalizePatientCode(raw)).toBe(code));

  it('не номер', () => {
    expect(normalizePatientCode('Іваненко')).toBeNull();
    expect(normalizePatientCode('')).toBeNull();
    expect(normalizePatientCode(undefined)).toBeNull();
  });
});
