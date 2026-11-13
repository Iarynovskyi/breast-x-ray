import type { Prediction } from '../common/types';
import { DEFAULT_CRITICAL, riskOf, riskPolicy, riskReason, sortRank } from './risk';

function pred(name_en: string, level: Prediction['level'], probability?: number): Prediction {
  // рівень рахується з ймовірності й порогу (common/levels.ts): likely >= 0.5, possible — між порогом (0.3) і 0.5;
  // «ймовірно» за замовчуванням 0.6 — нижче межі «першочергово» 0.7, щоб її перевіряти окремо
  const p = probability ?? (level === 'likely' ? 0.6 : level === 'possible' ? 0.4 : 0.1);
  return { id: 0, name_en, name_uk: name_en, probability: p, threshold: 0.3, is_detected: p >= 0.3, level };
}
const review = { decision: 'review' } as const;
const deferrable = { decision: 'deferrable' } as const;

describe('riskOf — критичні стани і межа 0.7', () => {
  it('критичний стан «ймовірно» -> «першочергово», навіть якщо triage = deferrable', () => {
    for (const c of DEFAULT_CRITICAL) {
      expect(riskOf(review, [pred(c, 'likely')])).toBe('high');
      expect(riskOf(deferrable, [pred(c, 'likely')])).toBe('high');
    }
  });

  it('критичний стан «можливо» — ніколи не «можна відкласти» (мінімум «переглянути»)', () => {
    expect(riskOf(deferrable, [pred('Pneumothorax', 'possible')])).toBe('mid');
    expect(riskOf(deferrable, [pred('Pleural Effusion', 'possible')])).toBe('mid');
    expect(riskOf(deferrable, [pred('Edema', 'possible')])).toBe('mid');
    expect(riskOf(review, [pred('Edema', 'possible')])).toBe('mid');
  });

  it('некритична патологія «ймовірно» з P < 0.7 -> «переглянути»; з P ≥ 0.7 (межа включно) -> «першочергово»', () => {
    expect(riskOf(review, [pred('Fracture', 'likely', 0.69)])).toBe('mid');
    expect(riskOf(deferrable, [pred('Fracture', 'likely', 0.69)])).toBe('mid');
    expect(riskOf(review, [pred('Fracture', 'likely', 0.7)])).toBe('high');
    expect(riskOf(deferrable, [pred('Consolidation', 'likely', 0.85)])).toBe('high');
  });

  it('некритична патологія «можливо» + deferrable -> «можна відкласти»', () => {
    expect(riskOf(deferrable, [pred('Fracture', 'possible'), pred('Pneumothorax', 'unlikely')])).toBe('low');
  });

  it('«Без патологій» і «Медичні пристрої» не впливають, навіть з P ≥ 0.7', () => {
    const preds = [pred('No Finding', 'likely', 0.9), pred('Support Devices', 'likely', 0.95)];
    expect(riskOf(review, preds)).toBe('mid');
    expect(riskOf(deferrable, preds)).toBe('low');
  });

  it('пакет без triage — як review', () => {
    expect(riskOf(null, [pred('Pneumothorax', 'likely')])).toBe('high');
    expect(riskOf(undefined, [])).toBe('mid');
  });

  it('список критичних і межа — з налаштувань', () => {
    const policy = riskPolicy({ CRITICAL_CLASSES: ['Fracture'], HIGH_RISK_PROBABILITY: 0.9 });
    expect(riskOf(deferrable, [pred('Fracture', 'possible')], policy)).toBe('mid');
    expect(riskOf(review, [pred('Fracture', 'likely')], policy)).toBe('high');
    expect(riskOf(review, [pred('Pneumothorax', 'likely', 0.8)], policy)).toBe('mid'); // не критичний, P < 0.9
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

describe('riskReason — пояснення в картці', () => {
  const uk = (name_en: string, name_uk: string, level: Prediction['level'], p?: number) => ({
    ...pred(name_en, level, p),
    name_uk,
  });

  it('першочергово: критичний стан «ймовірно» і / або ймовірність ≥ 70 %', () => {
    expect(riskReason(review, [uk('Pneumothorax', 'Пневмоторакс', 'likely')])).toBe(
      'Першочергово — критичний стан «ймовірно»: пневмоторакс.',
    );
    expect(riskReason(deferrable, [uk('Fracture', 'Перелом', 'likely', 0.88)])).toBe(
      'Першочергово — ймовірність ≥ 70 %: перелом (88 %).',
    );
  });

  it('переглянути: критичний «можливо» при deferrable; некритичне «ймовірно» < 70 %', () => {
    expect(riskReason(deferrable, [uk('Edema', 'Набряк легень', 'possible')])).toBe(
      'Бал нижче порогу «можна відкласти», але є критичний стан «можливо»: набряк легень (такі не відкладаються) — тому «Переглянути».',
    );
    expect(riskReason(review, [uk('Fracture', 'Перелом', 'likely', 0.6)])).toBe(
      'Є «ймовірно», але некритичне і нижче 70 %: перелом (60 %) — тому «Переглянути».',
    );
  });

  it('звичайні «переглянути» і «можна відкласти» — без пояснення', () => {
    expect(riskReason(review, [uk('Fracture', 'Перелом', 'possible')])).toBeNull();
    expect(riskReason(deferrable, [uk('Fracture', 'Перелом', 'possible')])).toBeNull();
  });
});
