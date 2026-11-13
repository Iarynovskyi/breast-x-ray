import type { Prediction, Triage } from '../common/types';
import { levelOf } from '../common/levels';

export type Risk = 'high' | 'mid' | 'low';
export type StudyStatus = 'received' | 'analyzing' | 'done' | 'unreliable' | 'failed' | 'reviewed';

/**
 * Стани, що не є патологією: «Без патологій» і «Медичні пристрої» (трубки, катетери, дренажі — у реанімації
 * вони є майже на кожному знімку). Їхній рівень «ймовірно» не робить знімок першочерговим.
 */
export const NON_PATHOLOGY = new Set(['No Finding', 'Support Devices']);

export const RISK_LABEL_UK: Record<Risk, string> = {
  high: 'Першочергово',
  mid: 'Переглянути',
  low: 'Можна відкласти',
};

/**
 * Ризик для робочого списку (таск фази 1, розд. 4 «Ризик для UI»; рівні — за правилом common/levels.ts, тобто
 * «ймовірно» = калібрована ймовірність ≥ 0.5):
 *  - high «першочергово» — triage = review і є патологія з рівнем «ймовірно»;
 *  - mid «переглянути» — інший review (зокрема ненадійний знімок і пакет без triage), а також deferrable, якщо є
 *    патологія з рівнем «ймовірно» (triage рахується лише з P(Без патологій) і може «відкласти» такий знімок —
 *    рішення користувача від 11.11.2026, звіт phase1_backend, розд. 9.3);
 *  - low «можна відкласти» — triage = deferrable і жодної патології з «ймовірно» (сервіс моделі ніколи не відкладає
 *    ненадійні знімки).
 */
export function riskOf(triage: Pick<Triage, 'decision'> | null | undefined, predictions: Prediction[]): Risk {
  const likely = predictions.some((p) => !NON_PATHOLOGY.has(p.name_en) && levelOf(p) === 'likely');
  if (triage?.decision === 'deferrable') return likely ? 'mid' : 'low';
  return likely ? 'high' : 'mid';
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
