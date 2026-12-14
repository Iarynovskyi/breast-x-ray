import type { Prediction, Triage } from '../common/types';
import { GENERAL_SIGNS } from '../common/hierarchy';
import { hiddenInDisplay, levelForRisk as levelOf, NON_PATHOLOGY } from '../common/levels';

export { GENERAL_SIGNS, NON_PATHOLOGY };

export type Risk = 'high' | 'mid' | 'low';
export type StudyStatus = 'received' | 'analyzing' | 'done' | 'unreliable' | 'failed' | 'reviewed';

export interface RiskPolicy {
  critical: ReadonlySet<string>;
  highProbability: number;
}

export const DEFAULT_CRITICAL = ['Pneumothorax', 'Pleural Effusion', 'Edema'] as const;
export const DEFAULT_RISK_POLICY: RiskPolicy = { critical: new Set(DEFAULT_CRITICAL), highProbability: 0.7 };

export function riskPolicy(c: { CRITICAL_CLASSES: string[]; HIGH_RISK_PROBABILITY: number }): RiskPolicy {
  return { critical: new Set(c.CRITICAL_CLASSES), highProbability: c.HIGH_RISK_PROBABILITY };
}

export function strongByProbability(p: Prediction, policy: RiskPolicy = DEFAULT_RISK_POLICY): boolean {
  return (
    !NON_PATHOLOGY.has(p.name_en) && !GENERAL_SIGNS.has(p.name_en) && p.probability >= policy.highProbability
  );
}

export function riskOf(
  triage: Pick<Triage, 'decision'> | null | undefined,
  predictions: Prediction[],
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
): Risk {
  const pathology = predictions.filter((p) => !NON_PATHOLOGY.has(p.name_en));
  const critical = pathology.filter((p) => policy.critical.has(p.name_en));
  if (
    critical.some((p) => levelOf(p) === 'likely') ||
    pathology.some((p) => strongByProbability(p, policy))
  ) {
    return 'high';
  }
  const blocksDeferral =
    pathology.some((p) => levelOf(p) === 'likely') || critical.some((p) => levelOf(p) !== 'unlikely');
  if (triage?.decision === 'deferrable' && !blocksDeferral) return 'low';
  return 'mid';
}

export function riskRuleParams(policy: RiskPolicy = DEFAULT_RISK_POLICY) {
  return {
    critical: [...policy.critical],
    highProbability: policy.highProbability,
    nonPathology: [...NON_PATHOLOGY],
    generalSigns: [...GENERAL_SIGNS],
  };
}

export function criticalLikely(
  predictions: Prediction[],
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
): string[] {
  return predictions
    .filter((p) => policy.critical.has(p.name_en) && levelOf(p) === 'likely')
    .sort((a, b) => b.probability - a.probability)
    .map((p) => p.name_en);
}

export interface RiskStateRef {
  name_en: string;
  probability: number;
  hidden: boolean;
}

export interface RiskReason {
  risk: Risk;
  deferrableScore: boolean;
  highProbability: number;
  criticalLikely: RiskStateRef[];
  strong: RiskStateRef[];
  criticalPossible: RiskStateRef[];
  likelyNonCritical: RiskStateRef[];
  generalStrong: RiskStateRef[];
  hiddenPossible: RiskStateRef[];
}

export function riskReason(
  triage: Pick<Triage, 'decision'> | null | undefined,
  predictions: (Prediction & { display_threshold?: number | null })[],
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
): RiskReason | null {
  const ref = (ps: typeof predictions): RiskStateRef[] =>
    [...ps]
      .sort((a, b) => b.probability - a.probability)
      .map((p) => ({ name_en: p.name_en, probability: p.probability, hidden: hiddenInDisplay(p) }));
  const pathology = predictions.filter((p) => !NON_PATHOLOGY.has(p.name_en));
  const critical = pathology.filter((p) => policy.critical.has(p.name_en));
  const critLikely = critical.filter((p) => levelOf(p) === 'likely');
  const risk = riskOf(triage, predictions, policy);
  const base: RiskReason = {
    risk,
    deferrableScore: triage?.decision === 'deferrable',
    highProbability: policy.highProbability,
    criticalLikely: [],
    strong: [],
    criticalPossible: [],
    likelyNonCritical: [],
    generalStrong: [],
    hiddenPossible: [],
  };
  if (risk === 'high') {
    return {
      ...base,
      criticalLikely: ref(critLikely),
      strong: ref(pathology.filter((p) => strongByProbability(p, policy) && !critLikely.includes(p))),
    };
  }
  if (risk === 'mid') {
    const criticalPossible = ref(critical.filter((p) => levelOf(p) === 'possible'));
    const isGeneralStrong = (p: Prediction) =>
      GENERAL_SIGNS.has(p.name_en) && p.probability >= policy.highProbability;
    const likelyNonCritical = ref(pathology.filter((p) => levelOf(p) === 'likely' && !isGeneralStrong(p)));
    const generalStrong = ref(pathology.filter(isGeneralStrong));
    const hiddenPossible = ref(pathology.filter((p) => hiddenInDisplay(p) && !critical.includes(p)));
    if (
      !criticalPossible.length &&
      !likelyNonCritical.length &&
      !generalStrong.length &&
      !hiddenPossible.length
    )
      return null;
    return { ...base, criticalPossible, likelyNonCritical, generalStrong, hiddenPossible };
  }
  return null;
}

export function sortRank(status: StudyStatus, risk: Risk | null): number {
  if (status === 'reviewed') return 4;
  if (status === 'received' || status === 'analyzing') return 0;
  if (status === 'failed' || risk === null) return 2;
  return { high: 1, mid: 2, low: 3 }[risk];
}
