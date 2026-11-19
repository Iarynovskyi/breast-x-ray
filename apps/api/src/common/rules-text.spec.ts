import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_RISK_POLICY, riskOf, riskPolicy, riskRuleUk } from '../analysis/risk';
import { LEVEL_RULE_UK, NO_FINDING_CAP_RULE_UK, noFindingCapNote, noFindingCapped } from './levels';
import type { Prediction } from './types';

function p(name_en: string, name_uk: string, probability: number, threshold = 0.2): Prediction {
  return {
    id: 0,
    name_en,
    name_uk,
    probability,
    threshold,
    is_detected: probability >= threshold,
    level: null,
  };
}

describe('«Без патологій» обмежено «можливо»: пояснення з фактичних даних', () => {
  it('60 % при можливому переломі 21 % — пояснення з назвою й відсотком', () => {
    const nf = { ...p('No Finding', 'Без патологій', 0.6, 0.4), is_detected: false };
    const preds = [nf, p('Fracture', 'Перелом', 0.21, 0.15), p('Support Devices', 'Медичні пристрої', 0.9)];
    expect(noFindingCapped(nf)).toBe(true);
    expect(noFindingCapNote(nf, preds)).toBe(
      'Не вище «можливо», бо модель знайшла можливу патологію: перелом (21 %).',
    );
  });

  it('кілька патологій — за спаданням; «Медичні пристрої» патологією не вважаються', () => {
    const nf = { ...p('No Finding', 'Без патологій', 0.55, 0.4), is_detected: false };
    const preds = [nf, p('Fracture', 'Перелом', 0.21, 0.15), p('Atelectasis', 'Ателектаз', 0.35, 0.3)];
    expect(noFindingCapNote(nf, preds)).toBe(
      'Не вище «можливо», бо модель знайшла можливі патології: ателектаз (35 %), перелом (21 %).',
    );
  });

  it('без обмеження — без пояснення: «ймовірно», нижче 50 % або інший стан', () => {
    const likely = p('No Finding', 'Без патологій', 0.6, 0.4); // is_detected = true -> «ймовірно»
    expect(noFindingCapNote(likely, [likely])).toBeNull();
    const low = { ...p('No Finding', 'Без патологій', 0.45, 0.4), is_detected: false }; // «можливо» і так
    expect(noFindingCapNote(low, [low])).toBeNull();
    const other = p('Fracture', 'Перелом', 0.6);
    expect(noFindingCapNote(other, [other])).toBeNull();
  });

  it('правило одним реченням — у легенді рівнів (LEVEL_RULE_UK)', () => {
    expect(LEVEL_RULE_UK).toContain(NO_FINDING_CAP_RULE_UK);
    expect(LEVEL_RULE_UK).toContain('не менше 50 %');
  });
});

describe('правило «Першочергово» словами — з тих самих констант, що й riskOf', () => {
  it('за замовчуванням: критичні стани «ймовірно» або будь-яка патологія від 70 %', () => {
    const r = riskRuleUk();
    expect(r.high).toBe(
      '«Першочергово» — критичний стан (пневмоторакс, плевральний випіт, набряк легень) з рівнем «ймовірно» ' +
        'або будь-яка патологія з імовірністю від 70 %.',
    );
    expect(r.full).toContain('«Без патологій» і «Медичні пристрої» патологією не вважаються.');
  });

  it('текст іде за налаштуваннями api (CRITICAL_CLASSES, HIGH_RISK_PROBABILITY)', () => {
    const policy = riskPolicy({ CRITICAL_CLASSES: ['Pneumothorax'], HIGH_RISK_PROBABILITY: 0.8 });
    expect(riskRuleUk(policy).high).toContain('(пневмоторакс)');
    expect(riskRuleUk(policy).high).toContain('від 80 %');
    // і правило справді таке: перелом 0.75 — «першочергово» при 0.7, але не при 0.8
    const fracture = [p('Fracture', 'Перелом', 0.75)];
    expect(riskOf({ decision: 'review' }, fracture, DEFAULT_RISK_POLICY)).toBe('high');
    expect(riskOf({ decision: 'review' }, fracture, policy)).toBe('mid');
  });

  it('документація (user_guide.md) містить ті самі тексти правил, що й код', () => {
    const guide = readFileSync(
      join(__dirname, '..', '..', '..', '..', 'docs', 'thesis', 'user_guide.md'),
      'utf8',
    )
      .replace(/\s*\n\s*/g, ' ')
      .replace(/\s+/g, ' ');
    expect(guide).toContain(LEVEL_RULE_UK);
    expect(guide).toContain(riskRuleUk().full);
    expect(guide).not.toMatch(/«Першочергово» ставиться лише за патологією «ймовірно»/);
  });
});
