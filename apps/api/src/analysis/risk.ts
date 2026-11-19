import type { Prediction, Triage } from '../common/types';
import { CLASS_NAME_UK, classNameLower } from '../common/class-names';
import { levelOf, NON_PATHOLOGY } from '../common/levels';

export { NON_PATHOLOGY };

export type Risk = 'high' | 'mid' | 'low';
export type StudyStatus = 'received' | 'analyzing' | 'done' | 'unreliable' | 'failed' | 'reviewed';

export const RISK_LABEL_UK: Record<Risk, string> = {
  high: 'Першочергово',
  mid: 'Переглянути',
  low: 'Можна відкласти',
};

/** Налаштування правила ризику (config: CRITICAL_CLASSES, HIGH_RISK_PROBABILITY). */
export interface RiskPolicy {
  /** Критичні стани (name_en): на рівні «можливо» / «ймовірно» знімок ніколи не «можна відкласти». */
  critical: ReadonlySet<string>;
  /** Будь-яка патологія з каліброваною ймовірністю ≥ цього — «першочергово». */
  highProbability: number;
}

export const DEFAULT_CRITICAL = ['Pneumothorax', 'Pleural Effusion', 'Edema'] as const;
export const DEFAULT_RISK_POLICY: RiskPolicy = { critical: new Set(DEFAULT_CRITICAL), highProbability: 0.7 };

export function riskPolicy(c: { CRITICAL_CLASSES: string[]; HIGH_RISK_PROBABILITY: number }): RiskPolicy {
  return { critical: new Set(c.CRITICAL_CLASSES), highProbability: c.HIGH_RISK_PROBABILITY };
}

/**
 * Ризик для робочого списку (ручне тестування, 13.11.2026; рівні — common/levels.ts):
 *  - high «першочергово» — критичний стан (пневмоторакс, плевральний випіт, набряк — CRITICAL_CLASSES) з рівнем
 *    «ймовірно» АБО будь-яка патологія з P ≥ HIGH_RISK_PROBABILITY (0.7). Незалежно від triage: triage рахується лише
 *    з P(Без патологій) і може «відкласти» знімок із явною патологією;
 *  - low «можна відкласти» — triage = deferrable, жодної патології «ймовірно» і жодного критичного стану
 *    «можливо» / «ймовірно» (сервіс моделі ніколи не відкладає ненадійні знімки);
 *  - mid «переглянути» — решта: review (зокрема ненадійний знімок і пакет без triage), патологія «ймовірно» з
 *    P < 0.7, критичний стан «можливо».
 */
export function riskOf(
  triage: Pick<Triage, 'decision'> | null | undefined,
  predictions: Prediction[],
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
): Risk {
  const pathology = predictions.filter((p) => !NON_PATHOLOGY.has(p.name_en));
  const critical = pathology.filter((p) => policy.critical.has(p.name_en));
  if (
    critical.some((p) => levelOf(p) === 'likely') ||
    pathology.some((p) => p.probability >= policy.highProbability)
  ) {
    return 'high';
  }
  const blocksDeferral =
    pathology.some((p) => levelOf(p) === 'likely') || critical.some((p) => levelOf(p) !== 'unlikely');
  if (triage?.decision === 'deferrable' && !blocksDeferral) return 'low';
  return 'mid';
}

/** «70 %» */
const pctLabel = (p: number) => `${Math.round(p * 100)} %`;

/**
 * Правило ризику словами — з тих самих констант, що й riskOf (як LEVEL_RULE_UK у common/levels.ts), щоб текст у
 * «Про систему», PDF і документації не розходився з кодом. Критичні стани й межа — з налаштувань api.
 */
export function riskRuleUk(policy: RiskPolicy = DEFAULT_RISK_POLICY): {
  high: string;
  mid: string;
  low: string;
  full: string;
} {
  const crit = [...policy.critical].map((en) => classNameLower(en, CLASS_NAME_UK[en])).join(', ');
  const nonPath = [...NON_PATHOLOGY].map((en) => `«${CLASS_NAME_UK[en] ?? en}»`).join(' і ');
  const high =
    `«${RISK_LABEL_UK.high}» — критичний стан (${crit}) з рівнем «ймовірно» або будь-яка патологія ` +
    `з імовірністю від ${pctLabel(policy.highProbability)}.`;
  const low =
    `«${RISK_LABEL_UK.low}» — бал нижче порогу сортування, жодної патології «ймовірно» і жодного критичного ` +
    `стану «можливо» / «ймовірно».`;
  const mid = `«${RISK_LABEL_UK.mid}» — решта, зокрема ненадійні знімки.`;
  const note = `${nonPath} патологією не вважаються.`;
  return { high, mid, low, full: `${high} ${low} ${mid} ${note}` };
}

/** Критичні стани з рівнем «ймовірно» (name_uk) — для сигналу лікарю про новий першочерговий знімок. */
export function criticalLikely(
  predictions: Prediction[],
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
): string[] {
  return predictions
    .filter((p) => policy.critical.has(p.name_en) && levelOf(p) === 'likely')
    .sort((a, b) => b.probability - a.probability)
    .map((p) => p.name_uk);
}

/** Чому саме такий ризик — для картки (той самий розбір, що й riskOf; null — пояснювати нічого). */
export function riskReason(
  triage: Pick<Triage, 'decision'> | null | undefined,
  predictions: Prediction[],
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
): string | null {
  const names = (ps: Prediction[], withPct = false) =>
    ps
      .sort((a, b) => b.probability - a.probability)
      .map(
        (p) =>
          `${p.name_uk.toLocaleLowerCase('uk-UA')}${withPct ? ` (${Math.round(p.probability * 100)} %)` : ''}`,
      )
      .join(', ');
  const pathology = predictions.filter((p) => !NON_PATHOLOGY.has(p.name_en));
  const critical = pathology.filter((p) => policy.critical.has(p.name_en));
  const critLikely = critical.filter((p) => levelOf(p) === 'likely');
  const strong = pathology.filter((p) => p.probability >= policy.highProbability && !critLikely.includes(p));
  const pct = Math.round(policy.highProbability * 100);
  const risk = riskOf(triage, predictions, policy);
  if (risk === 'high') {
    const parts = [];
    if (critLikely.length) parts.push(`критичний стан «ймовірно»: ${names(critLikely)}`);
    if (strong.length) parts.push(`ймовірність ≥ ${pct} %: ${names(strong, true)}`);
    return `Першочергово — ${parts.join('; ')}.`;
  }
  if (risk === 'mid') {
    const critPossible = critical.filter((p) => levelOf(p) === 'possible');
    const likely = pathology.filter((p) => levelOf(p) === 'likely');
    const parts = [];
    if (critPossible.length)
      parts.push(`критичний стан «можливо»: ${names(critPossible)} (такі не відкладаються)`);
    if (likely.length) parts.push(`«ймовірно», але некритичне і нижче ${pct} %: ${names(likely, true)}`);
    if (!parts.length) return null;
    const lead = triage?.decision === 'deferrable' ? 'Бал нижче порогу «можна відкласти», але є ' : 'Є ';
    return `${lead}${parts.join('; ')} — тому «Переглянути».`;
  }
  return null;
}

/**
 * Ключ сортування робочого списку (менше — вище): нові й ті, що аналізуються, — нагорі (за секунди отримають
 * ризик), далі high, mid разом з помилками аналізу (їх треба переглянути вручну), low, і в самому кінці — переглянуті
 * (лишаються в списку, але не заважають черзі).
 */
export function sortRank(status: StudyStatus, risk: Risk | null): number {
  if (status === 'reviewed') return 4;
  if (status === 'received' || status === 'analyzing') return 0;
  if (status === 'failed' || risk === null) return 2;
  return { high: 1, mid: 2, low: 3 }[risk];
}
