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

export const LEVEL_RULE_UK =
  '«Ймовірно» — калібрована ймовірність не менше 50 %; «можливо» — вище порогу стану, але менше 50 %; ' +
  'інакше — «малоймовірно».';

export function levelOf(p: Pick<Prediction, 'name_en' | 'probability' | 'threshold' | 'is_detected'>): Level {
  if (!(p.probability >= p.threshold)) return 'unlikely';
  // «Без патологій» вище порогу, але не «виявлено» — є патологія -> не вище «можливо»
  if (p.name_en === 'No Finding' && !p.is_detected) return 'possible';
  return p.probability >= LIKELY_MIN_PROBABILITY ? 'likely' : 'possible';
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
