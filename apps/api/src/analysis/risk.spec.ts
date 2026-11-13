import type { Prediction } from '../common/types';
import { riskOf, sortRank } from './risk';

function pred(name_en: string, level: Prediction['level'], is_detected = level !== 'unlikely'): Prediction {
  // рівень рахується з ймовірності й порогу (common/levels.ts): likely >= 0.5, possible — між порогом і 0.5
  const probability = level === 'likely' ? 0.7 : level === 'possible' ? 0.4 : 0.1;
  return { id: 0, name_en, name_uk: name_en, probability, threshold: 0.3, is_detected, level };
}

describe('riskOf', () => {
  it('deferrable без патологій «ймовірно» -> «можна відкласти»', () => {
    expect(
      riskOf({ decision: 'deferrable' }, [pred('Pneumothorax', 'possible'), pred('Edema', 'unlikely')]),
    ).toBe('low');
  });

  it('deferrable, але є патологія «ймовірно» -> «переглянути», не «можна відкласти»', () => {
    expect(riskOf({ decision: 'deferrable' }, [pred('Fracture', 'likely')])).toBe('mid');
  });

  it('deferrable з «ймовірно» лише для пристроїв / «Без патологій» -> «можна відкласти»', () => {
    const preds = [pred('Support Devices', 'likely'), pred('No Finding', 'likely')];
    expect(riskOf({ decision: 'deferrable' }, preds)).toBe('low');
  });

  it('review + патологія «ймовірно» -> «першочергово»', () => {
    const preds = [pred('Pleural Effusion', 'likely'), pred('Edema', 'unlikely')];
    expect(riskOf({ decision: 'review' }, preds)).toBe('high');
  });

  it('review лише з «можливо» -> «переглянути»', () => {
    expect(riskOf({ decision: 'review' }, [pred('Edema', 'possible')])).toBe('mid');
  });

  it('«Без патологій» і «Медичні пристрої» з «ймовірно» не роблять знімок першочерговим', () => {
    const preds = [pred('No Finding', 'likely'), pred('Support Devices', 'likely')];
    expect(riskOf({ decision: 'review' }, preds)).toBe('mid');
  });

  it('пакет без triage — як review', () => {
    expect(riskOf(null, [pred('Pneumothorax', 'likely')])).toBe('high');
    expect(riskOf(undefined, [])).toBe('mid');
  });

  it('level = null (без порогів spec90) — рівень з is_detected, «ймовірно» не буває', () => {
    expect(riskOf({ decision: 'review' }, [pred('Pneumothorax', null, true)])).toBe('mid');
  });
});

describe('sortRank', () => {
  it('нові нагорі, далі high < mid = failed < low', () => {
    expect(sortRank('received', null)).toBe(0);
    expect(sortRank('analyzing', null)).toBe(0);
    expect(sortRank('done', 'high')).toBe(1);
    expect(sortRank('done', 'mid')).toBe(2);
    expect(sortRank('failed', null)).toBe(2);
    expect(sortRank('unreliable', 'mid')).toBe(2);
    expect(sortRank('done', 'low')).toBe(3);
    expect(sortRank('reviewed', 'high')).toBe(4); // переглянуті — в кінці списку
  });
});
