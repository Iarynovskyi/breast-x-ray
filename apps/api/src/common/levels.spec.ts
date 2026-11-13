import { riskOf } from '../analysis/risk';
import { LIKELY_MIN_PROBABILITY, levelOf, withLevels } from './levels';
import type { Prediction } from './types';

function p(
  name_en: string,
  probability: number,
  threshold: number,
  extra: Partial<Prediction> = {},
): Prediction {
  return {
    id: 0,
    name_en,
    name_uk: name_en,
    probability,
    threshold,
    is_detected: probability >= threshold,
    level: null,
    ...extra,
  };
}

describe('levelOf — правило рівнів (виправлення після ручної перевірки)', () => {
  it('«ймовірно» лише з каліброваною ймовірністю ≥ 0.5 (межа включно)', () => {
    expect(LIKELY_MIN_PROBABILITY).toBe(0.5);
    expect(levelOf(p('Edema', 0.5, 0.235))).toBe('likely');
    expect(levelOf(p('Edema', 0.97, 0.235))).toBe('likely');
    expect(levelOf(p('Edema', 0.4999, 0.235))).toBe('possible');
  });

  it('«можливо» — від порогу стану (включно) до 0.5', () => {
    expect(levelOf(p('Edema', 0.235, 0.235))).toBe('possible');
    expect(levelOf(p('Edema', 0.3, 0.235))).toBe('possible');
    expect(levelOf(p('Edema', 0.2349, 0.235))).toBe('unlikely');
  });

  it('поріг вище 0.5 (spec90 у деяких станів): нижче порогу — «малоймовірно», навіть якщо ≥ 0.5', () => {
    expect(levelOf(p('Support Devices', 0.55, 0.592))).toBe('unlikely');
    expect(levelOf(p('Support Devices', 0.6, 0.592))).toBe('likely');
  });

  it('рівень сервісу моделі (поле level) не впливає', () => {
    expect(levelOf(p('Atelectasis', 0.42, 0.299, { level: 'likely' }))).toBe('possible');
    expect(levelOf(p('Atelectasis', 0.1, 0.299, { level: 'possible' }))).toBe('unlikely');
  });

  it('«Без патологій» при виявленій патології (is_detected = false) — не вище «можливо»', () => {
    expect(levelOf(p('No Finding', 0.7, 0.225, { is_detected: false }))).toBe('possible');
    expect(levelOf(p('No Finding', 0.7, 0.225, { is_detected: true }))).toBe('likely');
    expect(levelOf(p('No Finding', 0.1, 0.225, { is_detected: false }))).toBe('unlikely');
  });

  it('ненормальні значення не дають «ймовірно»', () => {
    expect(levelOf(p('Edema', Number.NaN, 0.2))).toBe('unlikely');
  });
});

describe('withLevels', () => {
  it('ставить рівень за правилом API і зберігає рівень моделі в model_level', () => {
    const [a] = withLevels([p('Atelectasis', 0.42, 0.299, { level: 'likely' })]);
    expect(a.level).toBe('possible');
    expect(a.model_level).toBe('likely');
  });

  it('повторне застосування не губить рівень моделі', () => {
    const once = withLevels([p('Atelectasis', 0.42, 0.299, { level: 'likely' })]);
    const twice = withLevels(once);
    expect(twice[0].model_level).toBe('likely');
    expect(twice[0].level).toBe('possible');
  });
});

describe('ризик за новим правилом', () => {
  it('патологія, яку модель назвала «ймовірно», але з ймовірністю < 0.5 — не «першочергово»', () => {
    const preds = withLevels([p('Atelectasis', 0.45, 0.299, { level: 'likely' })]);
    expect(riskOf({ decision: 'review' }, preds)).toBe('mid');
  });

  it('критичний стан ≥ 0.5 — «першочергово» (і при deferrable); некритична ≥ 0.5, але < 0.7 — «переглянути»', () => {
    const preds = withLevels([p('Pneumothorax', 0.62, 0.242, { level: 'possible' })]);
    expect(riskOf({ decision: 'review' }, preds)).toBe('high');
    expect(riskOf({ decision: 'deferrable' }, preds)).toBe('high');
    const fracture = withLevels([p('Fracture', 0.62, 0.181, { level: 'possible' })]);
    expect(riskOf({ decision: 'review' }, fracture)).toBe('mid');
    expect(riskOf({ decision: 'deferrable' }, fracture)).toBe('mid');
  });
});
