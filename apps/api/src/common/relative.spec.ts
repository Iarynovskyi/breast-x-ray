import { relativeRisk } from './relative';
import { warningReason, warningText } from './warnings';

describe('відносний ризик для «можливо» (class_stats.json)', () => {
  it('у скільки разів частіше, ніж зазвичай: < 1.5 без множника, ціле, 10×+', () => {
    expect(relativeRisk(0.21, 0.04)).toBe(5);
    expect(relativeRisk(0.06, 0.04)).toBe(2);
    expect(relativeRisk(0.05, 0.04)).toBeNull();
    expect(relativeRisk(0.5, 0.02)).toBe(10);
  });

  it('немає поширеності (старий пакет без class_stats.json): null, показ відсотків', () => {
    expect(relativeRisk(0.3, null)).toBeNull();
    expect(relativeRisk(0.3, undefined)).toBeNull();
    expect(relativeRisk(0.3, 0)).toBeNull();
  });
});

describe('попередження якості: код і параметри з тексту моделі', () => {
  it('числа витягуються за кодом; текст: обома мовами', () => {
    const w = {
      code: 'low_resolution',
      severity: 'warning',
      message:
        'Низька роздільність знімка (512x480 px): дрібні деталі (переломи, вузлики) можуть загубитися.',
    };
    expect(warningReason(w).params).toEqual({ h: '512', w: '480' });
    expect(warningText('en', w)).toBe(
      'Low image resolution (512×480 px): small details (fractures, nodules) may be lost.',
    );
    expect(warningText('uk', w)).toContain('(512×480 px)');
    const blur = {
      code: 'blurry',
      severity: 'severe',
      message: 'Знімок сильно розмитий (дисперсія лапласіана 3.2).',
    };
    expect(warningReason(blur).params).toEqual({ lap: '3.2' });
  });

  it('невідомий код: текст моделі як є', () => {
    const w = { code: 'new_check', severity: 'warning', message: 'Щось нове.' };
    expect(warningText('en', w)).toBe('Щось нове.');
  });
});
