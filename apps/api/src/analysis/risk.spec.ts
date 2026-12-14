import type { Prediction } from '../common/types';
import { DEFAULT_CRITICAL, riskOf, riskPolicy, riskReason, riskRuleParams, sortRank } from './risk';

function pred(name_en: string, level: Prediction['level'], probability?: number): Prediction {
  const p = probability ?? (level === 'likely' ? 0.6 : level === 'possible' ? 0.4 : 0.1);
  return { id: 0, name_en, name_uk: name_en, probability: p, threshold: 0.3, is_detected: p >= 0.3, level };
}
const review = { decision: 'review' } as const;
const deferrable = { decision: 'deferrable' } as const;

describe('riskOf: критичні стани і межа 0.7', () => {
  it('критичний стан «ймовірно» -> «першочергово», навіть якщо triage = deferrable', () => {
    for (const c of DEFAULT_CRITICAL) {
      expect(riskOf(review, [pred(c, 'likely')])).toBe('high');
      expect(riskOf(deferrable, [pred(c, 'likely')])).toBe('high');
    }
  });

  it('критичний стан «можливо»: ніколи не «можна відкласти» (мінімум «переглянути»)', () => {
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

  it('пакет без triage, як review', () => {
    expect(riskOf(null, [pred('Pneumothorax', 'likely')])).toBe('high');
    expect(riskOf(undefined, [])).toBe('mid');
  });

  it('список критичних і межа: з налаштувань', () => {
    const policy = riskPolicy({ CRITICAL_CLASSES: ['Fracture'], HIGH_RISK_PROBABILITY: 0.9 });
    expect(riskOf(deferrable, [pred('Fracture', 'possible')], policy)).toBe('mid');
    expect(riskOf(review, [pred('Fracture', 'likely')], policy)).toBe('high');
    expect(riskOf(review, [pred('Pneumothorax', 'likely', 0.8)], policy)).toBe('mid');
  });
});

describe('riskOf: загальні ознаки (затемнення, розширення середостіння)', () => {
  it('самі по собі з P ≥ 0.7: «переглянути», а не «першочергово»', () => {
    expect(riskOf(review, [pred('Lung Opacity', 'likely', 0.81)])).toBe('mid');
    expect(riskOf(review, [pred('Enlarged Cardiomediastinum', 'likely', 0.95)])).toBe('mid');
    expect(riskOf(deferrable, [pred('Lung Opacity', 'likely', 0.81)])).toBe('mid');
  });

  it('конкретна патологія ≥ 0.7 або критичний «ймовірно» поруч: «першочергово»', () => {
    expect(riskOf(review, [pred('Lung Opacity', 'likely', 0.81), pred('Pneumonia', 'likely', 0.7)])).toBe(
      'high',
    );
    expect(
      riskOf(review, [pred('Lung Opacity', 'likely', 0.81), pred('Pleural Effusion', 'likely', 0.55)]),
    ).toBe('high');
    expect(riskOf(review, [pred('Lung Opacity', 'likely', 0.81), pred('Pneumonia', 'possible', 0.21)])).toBe(
      'mid',
    );
  });

  it('пояснення: загальна ознака ≥ 70 % окремою групою, не «нижче 70 %»', () => {
    const r = riskReason(review, [pred('Lung Opacity', 'likely', 0.81), pred('Fracture', 'likely', 0.6)])!;
    expect(r.risk).toBe('mid');
    expect(r.generalStrong.map((x) => x.name_en)).toEqual(['Lung Opacity']);
    expect(r.likelyNonCritical.map((x) => x.name_en)).toEqual(['Fracture']);
    const high = riskReason(review, [
      pred('Lung Opacity', 'likely', 0.81),
      pred('Fracture', 'likely', 0.75),
    ])!;
    expect(high.strong.map((x) => x.name_en)).toEqual(['Fracture']);
  });

  it('параметри правила для текстів: з тих самих констант', () => {
    expect(riskRuleParams().generalSigns.sort()).toEqual(['Enlarged Cardiomediastinum', 'Lung Opacity']);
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
    expect(sortRank('reviewed', 'high')).toBe(4);
  });
});

describe('riskReason: пояснення в картці (коди й стани; речення будує інтерфейс)', () => {
  it('першочергово: критичний стан «ймовірно» і / або ймовірність ≥ 70 %', () => {
    expect(riskReason(review, [pred('Pneumothorax', 'likely')])).toMatchObject({
      risk: 'high',
      criticalLikely: [{ name_en: 'Pneumothorax', probability: 0.6, hidden: false }],
      strong: [],
    });
    expect(riskReason(deferrable, [pred('Fracture', 'likely', 0.88)])).toMatchObject({
      risk: 'high',
      deferrableScore: true,
      highProbability: 0.7,
      strong: [{ name_en: 'Fracture', probability: 0.88 }],
    });
  });

  it('переглянути: критичний «можливо» при deferrable; некритичне «ймовірно» < 70 %', () => {
    expect(riskReason(deferrable, [pred('Edema', 'possible')])).toMatchObject({
      risk: 'mid',
      deferrableScore: true,
      criticalPossible: [{ name_en: 'Edema' }],
    });
    expect(riskReason(review, [pred('Fracture', 'likely', 0.6)])).toMatchObject({
      risk: 'mid',
      likelyNonCritical: [{ name_en: 'Fracture', probability: 0.6 }],
    });
  });

  it('стан вище порогу сортування, але нижче порогу показу: позначка hidden', () => {
    const edema = { ...pred('Edema', 'possible', 0.35), display_threshold: 0.5 };
    expect(riskReason(deferrable, [edema])?.criticalPossible).toEqual([
      { name_en: 'Edema', probability: 0.35, hidden: true },
    ]);
  });

  it('некритичний стан нижче порогу показу: у hiddenPossible («Переглянути» не суперечить картці)', () => {
    const atelectasis = { ...pred('Atelectasis', 'possible', 0.42), display_threshold: 0.6 };
    expect(riskReason(review, [atelectasis])).toMatchObject({
      risk: 'mid',
      hiddenPossible: [{ name_en: 'Atelectasis', probability: 0.42, hidden: true }],
    });
    expect(riskReason(deferrable, [atelectasis])).toBeNull();
  });

  it('звичайні «переглянути» і «можна відкласти», без пояснення', () => {
    expect(riskReason(review, [pred('Fracture', 'possible')])).toBeNull();
    expect(riskReason(deferrable, [pred('Fracture', 'possible')])).toBeNull();
  });
});
