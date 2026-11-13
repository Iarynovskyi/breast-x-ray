import type { Prediction } from '../api/types';
import { levelOf } from './format';

/**
 * Основа слова без закінчення (відмінки: «набряк» / «набряку», «плевральний» / «плевральним»); у коротких словах —
 * і без голосної, що чергується («випіт» / «випоту»).
 */
function stem(word: string): string {
  const w = word.toLocaleLowerCase('uk-UA');
  if (w.length <= 5) return w.slice(0, Math.max(3, w.length - 2));
  return w.slice(0, Math.max(5, w.length - 2));
}

/**
 * Стани з «Не згоден» (модель: «можливо» / «ймовірно»), які все ще згадано в тексті висновку, — для підказки, коли
 * лікар уже редагував висновок вручну (тоді чернетка з шаблону не оновлюється сама). Збіг — за основами всіх слів
 * назви стану в одному реченні тексту.
 */
export function rejectedMentioned(
  text: string,
  verdicts: ReadonlyMap<number, { verdict: string }>,
  predictions: readonly Prediction[],
): Prediction[] {
  const sentences = text
    .toLocaleLowerCase('uk-UA')
    .split(/[.!?\n;]+/)
    .map((s) => s.replace(/[^\p{L}\s-]/gu, ' '));
  return predictions.filter((p) => {
    if (verdicts.get(p.id)?.verdict !== 'disagree' || levelOf(p) === 'unlikely') return false;
    const stems = p.name_uk.split(/\s+/).filter(Boolean).map(stem);
    return sentences.some((s) => {
      const words = s.split(/\s+/).filter(Boolean);
      return stems.every((st) => words.some((w) => w.startsWith(st)));
    });
  });
}
