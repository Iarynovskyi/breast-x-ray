import type { Prediction } from '../common/types';
import { compareAnalyses, DIFFERENT_VIEWS_WARNING, labelOf, viewsDiffer } from './dynamics';

function p(id: number, name_en: string, probability: number, level: Prediction['level']): Prediction {
  return {
    id,
    name_en,
    name_uk: `uk:${name_en}`,
    probability,
    // рівень — з ймовірності й порогу (common/levels.ts); для «нове» важливо лише unlikely / не unlikely
    threshold: level === 'unlikely' ? Math.min(1, probability + 0.05) : Math.min(probability, 0.3),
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

  it('рівень — з ймовірності й порогу, а не з поля level сервісу моделі', () => {
    const prev = { ...p(1, 'Edema', 0.3, 'unlikely'), level: 'likely' as const };
    const curr = { ...p(1, 'Edema', 0.35, 'possible'), level: 'unlikely' as const };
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
    const { rows, warning } = compareAnalyses(curr, prev);
    expect(warning).toBeNull();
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
    expect(compareAnalyses([p(0, 'A', 0.5, 'possible')], []).rows).toEqual([]);
  });

  describe('різні проєкції', () => {
    const prev = [
      p(1, 'Cardiomegaly', 0.9, 'likely'),
      p(4, 'Enlarged Cardiomediastinum', 0.2, 'unlikely'),
      p(3, 'Edema', 0.6, 'possible'),
    ];
    const curr = [
      p(1, 'Cardiomegaly', 0.3, 'unlikely'),
      p(4, 'Enlarged Cardiomediastinum', 0.7, 'possible'),
      p(3, 'Edema', 0.3, 'unlikely'),
    ];

    it('AP -> PA: попередження, серце й середостіння «не порівнюється», решта — як завжди', () => {
      const d = compareAnalyses(curr, prev, { previousView: 'AP', currentView: 'pa' });
      expect(d.warning).toBe(DIFFERENT_VIEWS_WARNING);
      expect(d.warning).toBe('Різні проєкції (AP/PA): порівняння розміру серця і середостіння некоректне');
      expect(d.previousView).toBe('AP');
      expect(d.currentView).toBe('PA');
      expect(d.rows.map((r) => [r.name_en, r.label, r.labelUk])).toEqual([
        ['Edema', 'decreased', 'зменшилось'],
        ['Cardiomegaly', 'not_comparable', 'не порівнюється'],
        ['Enlarged Cardiomediastinum', 'not_comparable', 'не порівнюється'],
      ]);
      expect(d.rows[1].delta).toBeCloseTo(-0.6); // Δ лишається довідково
    });

    it('однакові проєкції — без попередження, мітки звичайні', () => {
      const d = compareAnalyses(curr, prev, { previousView: 'PA', currentView: 'PA' });
      expect(d.warning).toBeNull();
      expect(d.rows.find((r) => r.name_en === 'Cardiomegaly')?.label).toBe('decreased');
      expect(d.rows.find((r) => r.name_en === 'Enlarged Cardiomediastinum')?.label).toBe('new');
    });

    it('невідома проєкція не вважається різною', () => {
      expect(viewsDiffer(null, 'PA')).toBe(false);
      expect(viewsDiffer('AP', '')).toBe(false);
      expect(viewsDiffer(' ap ', 'AP')).toBe(false);
      expect(viewsDiffer('AP', 'PA')).toBe(true);
      expect(compareAnalyses(curr, prev, { previousView: null, currentView: 'PA' }).warning).toBeNull();
    });
  });
});
