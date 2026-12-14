import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import i18n from '../i18n';
import { levelNoteText, levelRuleText, riskReasonText, riskRuleText } from './rules';

const LEVEL = { likelyMin: 0.5, displayMethod: 'spec90', noFindingCapped: true };
const RISK = {
  critical: ['Pneumothorax', 'Pleural Effusion', 'Edema'],
  highProbability: 0.7,
  nonPathology: ['No Finding', 'Support Devices'],
  generalSigns: ['Lung Opacity', 'Enlarged Cardiomediastinum'],
};

const guide = () =>
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'docs', 'thesis', 'user_guide.md'),
    'utf8',
  )
    .replace(/\s*\n\s*(?:>\s*)?/g, ' ')
    .replace(/\s+/g, ' ');

describe('правила рівнів і ризику: з параметрів api, обома мовами', () => {
  it('українська', async () => {
    await i18n.changeLanguage('uk');
    expect(riskRuleText(RISK)).toBe(
      '«Першочергово»: критичний стан (пневмоторакс, плевральний випіт, набряк легень) з рівнем «ймовірно» або ' +
        'будь-яка патологія з імовірністю від 70%. Загальні ознаки (затемнення в легенях, розширення середостіння) ' +
        'самі по собі «Першочергово» за ймовірністю не дають, лише «Переглянути». ' +
        '«Можна відкласти»: бал нижче порогу сортування, жодної патології ' +
        '«ймовірно» і жодного критичного стану «можливо» / «ймовірно». «Переглянути»: решта, зокрема ненадійні знімки. ' +
        '«Без патологій» і «Медичні пристрої» патологією не вважаються.',
    );
    expect(levelRuleText(LEVEL)).toContain('Поріг показу «можливо»');
    expect(levelRuleText({ ...LEVEL, displayMethod: 'risk' })).not.toContain('Поріг показу');
  });

  it('англійська', async () => {
    await i18n.changeLanguage('en');
    expect(riskRuleText(RISK)).toContain('“No finding” and “Support devices”');
    expect(riskRuleText(RISK)).toContain('pneumothorax, pleural effusion, pulmonary edema');
    expect(riskRuleText(RISK)).toContain(
      'General signs (lung opacity, enlarged cardiomediastinum) on their own never make an image “Priority” by ' +
        'probability, only “Review”.',
    );
    expect(riskRuleText({ ...RISK, generalSigns: [] })).not.toContain('General signs');
    expect(levelRuleText(LEVEL)).toMatch(/^“Likely”: calibrated probability of at least 50%/);
  });

  it('пояснення ризику: стан вище порогу сортування, але нижче порогу показу', async () => {
    await i18n.changeLanguage('uk');
    const text = riskReasonText({
      risk: 'mid',
      criticalLikely: [],
      strong: [],
      criticalPossible: [{ name_en: 'Pleural Effusion', probability: 0.12, hidden: true }],
      likelyNonCritical: [],
      highProbability: 0.7,
      deferrableScore: false,
    });
    expect(text).toContain('плевральний випіт');
    expect(text).toContain('вище порогу сортування, але нижче порогу показу');
  });

  it('«Переглянути» через некритичний стан, прихований порогом показу,: пояснення каже це прямо', async () => {
    const reason = {
      risk: 'mid' as const,
      criticalLikely: [],
      strong: [],
      criticalPossible: [],
      likelyNonCritical: [],
      hiddenPossible: [{ name_en: 'Atelectasis', probability: 0.42, hidden: true }],
      highProbability: 0.7,
      deferrableScore: false,
    };
    await i18n.changeLanguage('uk');
    expect(riskReasonText(reason)).toBe(
      'Є стан ателектаз (42%) (вище порогу сортування, але нижче порогу показу), тому «Переглянути».',
    );
    await i18n.changeLanguage('en');
    expect(riskReasonText(reason)).toBe(
      'There is a condition: atelectasis (42%) (above the sorting threshold but below the display threshold), hence “Review”.',
    );
  });

  it('«Переглянути» через загальну ознаку ≥ 70 %: окреме речення, а не «нижче 70 %»', async () => {
    const reason = {
      risk: 'mid' as const,
      criticalLikely: [],
      strong: [],
      criticalPossible: [],
      likelyNonCritical: [],
      generalStrong: [{ name_en: 'Lung Opacity', probability: 0.81, hidden: false }],
      hiddenPossible: [],
      highProbability: 0.7,
      deferrableScore: false,
    };
    await i18n.changeLanguage('uk');
    expect(riskReasonText(reason)).toBe(
      'Є загальна ознака з імовірністю ≥ 70% (сама по собі не «Першочергово»): затемнення в легенях (81%), тому «Переглянути».',
    );
    await i18n.changeLanguage('en');
    expect(riskReasonText(reason)).toBe(
      'There is a general sign with probability ≥ 70% (on its own not “Priority”): lung opacity (81%), hence “Review”.',
    );
  });

  it('«Без патологій» не вище «можливо»: з фактичних даних, множина', async () => {
    await i18n.changeLanguage('uk');
    expect(
      levelNoteText({ pathologies: [{ name_en: 'Fracture', probability: 0.21, level: 'possible' }] }),
    ).toBe('Не вище «можливо», бо модель знайшла можливу патологію: перелом (21%).');
    expect(
      levelNoteText({
        pathologies: [
          { name_en: 'Atelectasis', probability: 0.35, level: 'possible' },
          { name_en: 'Fracture', probability: 0.21, level: 'possible' },
        ],
      }),
    ).toBe('Не вище «можливо», бо модель знайшла можливі патології: ателектаз (35%), перелом (21%).');
  });

  it('документація (docs/thesis/user_guide.md) цитує ті самі тексти правил обома мовами', async () => {
    const g = guide();
    for (const lang of ['uk', 'en'] as const) {
      await i18n.changeLanguage(lang);
      expect(g).toContain(levelRuleText(LEVEL));
      expect(g).toContain(riskRuleText(RISK));
    }
    expect(g).not.toMatch(/«Першочергово» ставиться лише за патологією «ймовірно»/);
  });
});
