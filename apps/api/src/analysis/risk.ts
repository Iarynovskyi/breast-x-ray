import type { Prediction, Triage } from '../common/types';
import { levelOf } from '../common/types';

export type Risk = 'high' | 'mid' | 'low';
export type StudyStatus = 'received' | 'analyzing' | 'done' | 'unreliable' | 'failed';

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
 * Ризик для робочого списку (таск фази 1, розд. 4 «Ризик для UI»):
 *  - high «першочергово» — triage = review і є патологія з рівнем «ймовірно»;
 *  - mid «переглянути» — інший review (зокрема ненадійний знімок і пакет без triage);
 *  - low «можна відкласти» — triage = deferrable (сервіс моделі ніколи не відкладає ненадійні знімки).
 */
export function riskOf(triage: Pick<Triage, 'decision'> | null | undefined, predictions: Prediction[]): Risk {
  if (triage?.decision === 'deferrable') return 'low';
  const likely = predictions.some((p) => !NON_PATHOLOGY.has(p.name_en) && levelOf(p) === 'likely');
  return likely ? 'high' : 'mid';
}

/**
 * Ключ сортування робочого списку (менше — вище): нові й ті, що аналізуються, — нагорі (за секунди отримають
 * ризик), далі high, mid разом з помилками аналізу (їх треба переглянути вручну), low.
 */
export function sortRank(status: StudyStatus, risk: Risk | null): number {
  if (status === 'received' || status === 'analyzing') return 0;
  if (status === 'failed' || risk === null) return 2;
  return { high: 1, mid: 2, low: 3 }[risk];
}
