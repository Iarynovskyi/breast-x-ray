import type { Prediction } from '../common/types';
import { compareAnalyses, labelOf } from './dynamics';

function p(id: number, name_en: string, probability: number, level: Prediction['level']): Prediction {
  return {
    id,
    name_en,
    name_uk: `uk:${name_en}`,
    probability,
    threshold: 0.5,
    is_detected: level !== 'unlikely',
    level,
  };
}

describe('labelOf', () => {
  it('«нове»: було unlikely, стало possible / likely (навіть з малою Δ)', () => {
    expect(labelOf(p(1, 'Edema', 0.3, 'unlikely'), p(1, 'Edema', 0.35, 'possible'))).toBe('new');
    expect(labelOf(p(1, 'Edema', 0.3, 'unlikely'), p(1, 'Edema', 0.9, 'likely'))).toBe('new');
  });

  it('«посилилось»: Δ ≥ +0.15 (межа включно)', () => {
    expect(labelOf(p(1, 'Edema', 0.5, 'possible'), p(1, 'Edema', 0.65, 'likely'))).toBe('increased');
    expect(labelOf(p(1, 'Edema', 0.5, 'possible'), p(1, 'Edema', 0.64, 'possible'))).toBe('unchanged');
  });

  it('«зменшилось»: Δ ≤ −0.15 (межа включно)', () => {
    expect(labelOf(p(1, 'Edema', 0.8, 'likely'), p(1, 'Edema', 0.65, 'possible'))).toBe('decreased');
    expect(labelOf(p(1, 'Edema', 0.8, 'likely'), p(1, 'Edema', 0.66, 'likely'))).toBe('unchanged');
  });

  it('зникнення стану (likely -> unlikely) — «зменшилось», а не «нове»', () => {
    expect(labelOf(p(1, 'Edema', 0.9, 'likely'), p(1, 'Edema', 0.1, 'unlikely'))).toBe('decreased');
  });

  it('«Без патологій» не буває «новим»', () => {
    expect(labelOf(p(8, 'No Finding', 0.2, 'unlikely'), p(8, 'No Finding', 0.3, 'possible'))).toBe(
      'unchanged',
    );
    expect(labelOf(p(8, 'No Finding', 0.2, 'unlikely'), p(8, 'No Finding', 0.6, 'possible'))).toBe(
      'increased',
    );
  });

  it('level = null — рівень з is_detected', () => {
    const prev = { ...p(1, 'Edema', 0.3, null), is_detected: false };
    const curr = { ...p(1, 'Edema', 0.35, null), is_detected: true };
    expect(labelOf(prev, curr)).toBe('new');
  });
});

describe('compareAnalyses', () => {
  it('сортує: нові, посилені, зменшені, без змін; усередині — за |Δ|', () => {
    const prev = [
      p(0, 'A', 0.5, 'possible'),
      p(1, 'B', 0.2, 'unlikely'),
      p(2, 'C', 0.9, 'likely'),
      p(3, 'D', 0.1, 'unlikely'),
      p(4, 'E', 0.3, 'possible'),
    ];
    const curr = [
      p(0, 'A', 0.7, 'likely'),
      p(1, 'B', 0.6, 'possible'),
      p(2, 'C', 0.5, 'possible'),
      p(3, 'D', 0.12, 'unlikely'),
      p(4, 'E', 0.6, 'possible'),
    ];
    const rows = compareAnalyses(curr, prev);
    expect(rows.map((r) => [r.name_en, r.label])).toEqual([
      ['B', 'new'],
      ['E', 'increased'],
      ['A', 'increased'],
      ['C', 'decreased'],
      ['D', 'unchanged'],
    ]);
    expect(rows[0].labelUk).toBe('нове');
    expect(rows[1].delta).toBeCloseTo(0.3);
  });

  it('пропускає стани, яких немає в попередньому аналізі', () => {
    expect(compareAnalyses([p(0, 'A', 0.5, 'possible')], [])).toEqual([]);
  });
});
