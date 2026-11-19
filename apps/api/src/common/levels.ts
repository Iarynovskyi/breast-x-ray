import type { Level, Prediction } from './types';

/**
 * Правило рівнів станів — ЄДИНЕ місце в системі (виправлення після ручної перевірки, 13.11.2026).
 *
 *  - «ймовірно» (likely)      — калібрована ймовірність ≥ 0.5 (і не нижче поточного порогу стану);
 *  - «можливо» (possible)     — ймовірність ≥ поточного порогу стану (`threshold`: метод, обраний адміністратором,
 *                               F1 / Youden / spec90 — той самий поріг, що дає «виявлено»), але < 0.5;
 *  - «малоймовірно» (unlikely) — нижче порогу.
 *
 * «Без патологій» при виявленій патології не буває вище «можливо» (сервіс моделі в такому разі ставить
 * is_detected = false, хоча ймовірність може бути вище порогу).
 *
 * Сервіс моделі теж повертає свій `level` (з порогів F1 + spec90 пакета) — його не чіпаємо (паритет з дослідницьким
 * репозиторієм), лише зберігаємо як `model_level` для порівняння. Скрізь у системі (список, ризик, картка, PDF, SR,
 * статистика, CSV) рівень береться з цієї функції; збережене поле `level` не використовується.
 */
export const LIKELY_MIN_PROBABILITY = 0.5;

/**
 * Стани, що не є патологією: «Без патологій» і «Медичні пристрої» (трубки, катетери, дренажі — у реанімації
 * вони є майже на кожному знімку). Сервіс моделі так само не рахує їх патологією, коли знімає «виявлено» з
 * «Без патологій»; у ризику (analysis/risk.ts) їхній рівень «ймовірно» не робить знімок першочерговим.
 */
export const NON_PATHOLOGY: ReadonlySet<string> = new Set(['No Finding', 'Support Devices']);

/** Те саме правило «Без патологій», що в levelOf, — одним реченням (легенда рівнів, «Про систему», PDF). */
export const NO_FINDING_CAP_RULE_UK =
  '«Без патологій» не буває вище «можливо», якщо модель знайшла хоча б одну патологію (вище її порогу).';

export const LEVEL_RULE_UK =
  `«Ймовірно» — калібрована ймовірність не менше ${Math.round(LIKELY_MIN_PROBABILITY * 100)} %; ` +
  `«можливо» — вище порогу стану, але менше ${Math.round(LIKELY_MIN_PROBABILITY * 100)} %; ` +
  `інакше — «малоймовірно». ${NO_FINDING_CAP_RULE_UK}`;

export function levelOf(p: Pick<Prediction, 'name_en' | 'probability' | 'threshold' | 'is_detected'>): Level {
  if (!(p.probability >= p.threshold)) return 'unlikely';
  // «Без патологій» вище порогу, але не «виявлено» — є патологія -> не вище «можливо»
  if (p.name_en === 'No Finding' && !p.is_detected) return 'possible';
  return p.probability >= LIKELY_MIN_PROBABILITY ? 'likely' : 'possible';
}

/** «Без патологій» обмежено «можливо» правилом вище (без обмеження ймовірність дала б «ймовірно»). */
export function noFindingCapped(
  p: Pick<Prediction, 'name_en' | 'probability' | 'threshold' | 'is_detected'>,
): boolean {
  return (
    p.name_en === 'No Finding' &&
    levelOf(p) === 'possible' &&
    p.probability >= LIKELY_MIN_PROBABILITY &&
    p.probability >= p.threshold
  );
}

/**
 * Пояснення для картки біля «Без патологій · можливо · 60 %»: «Не вище «можливо», бо модель знайшла можливу
 * патологію: перелом (21 %).» Назви й відсотки — з цього ж аналізу; null — обмеження немає.
 */
export function noFindingCapNote(
  p: Pick<Prediction, 'name_en' | 'probability' | 'threshold' | 'is_detected'>,
  all: readonly Prediction[],
): string | null {
  if (!noFindingCapped(p)) return null;
  const found = all
    .filter((x) => !NON_PATHOLOGY.has(x.name_en) && levelOf(x) !== 'unlikely')
    .sort((a, b) => b.probability - a.probability);
  if (!found.length) return 'Не вище «можливо», бо модель знайшла можливу патологію.';
  const allPossible = found.every((x) => levelOf(x) === 'possible');
  const what =
    found.length === 1
      ? allPossible
        ? 'можливу патологію'
        : 'патологію'
      : allPossible
        ? 'можливі патології'
        : 'патології';
  const list = found
    .map((x) => `${x.name_uk.toLocaleLowerCase('uk-UA')} (${Math.round(x.probability * 100)} %)`)
    .join(', ');
  return `Не вище «можливо», бо модель знайшла ${what}: ${list}.`;
}

/** Рядок прогнозу з рівнем за правилом API; рівень сервісу моделі лишається в `model_level`. */
export type LeveledPrediction = Prediction & { level: Level; model_level: Level | null };

export function withLevels(preds: readonly Prediction[]): LeveledPrediction[] {
  return preds.map((p) => {
    const stored = p as Prediction & { model_level?: Level | null };
    return {
      ...p,
      level: levelOf(p),
      model_level: stored.model_level !== undefined ? stored.model_level : (p.level ?? null),
    };
  });
}
