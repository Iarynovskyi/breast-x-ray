import type { Prediction } from '../api/types';
import i18n from '../i18n';
import { levelOf } from './format';

function stem(word: string): string {
  const w = word.toLocaleLowerCase();
  if (w.length <= 5) return w.slice(0, Math.max(3, w.length - 2));
  return w.slice(0, Math.max(5, w.length - 2));
}

export function rejectedMentioned(
  text: string,
  verdicts: ReadonlyMap<number, { verdict: string }>,
  predictions: readonly Prediction[],
): Prediction[] {
  const sentences = text
    .toLocaleLowerCase()
    .split(/[.!?\n;]+/)
    .map((s) => s.replace(/[^\p{L}\s-]/gu, ' '));
  return predictions.filter((p) => {
    if (verdicts.get(p.id)?.verdict !== 'disagree' || levelOf(p) === 'unlikely') return false;
    const names = (['en', 'uk'] as const).map(
      (lng) => i18n.t(`common:class.${p.name_en}`, { lng, defaultValue: p.name_en }) as string,
    );
    return names.some((name) => {
      const stems = name.split(/\s+/).filter(Boolean).map(stem);
      return sentences.some((s) => {
        const words = s.split(/\s+/).filter(Boolean);
        return stems.every((st) => words.some((w) => w.startsWith(st)));
      });
    });
  });
}
