import { agoLabel, levelOf, pct, timeLabel, viewLabel } from './format';
import { ALPHA_FLOOR, alphaOf, colorize, jet } from './palette';
import { clampZoom, DEFAULT_VIEW, zoomAt } from '../components/viewer/Viewer';

describe('format', () => {
  it('рівень з is_detected, якщо level = null', () => {
    expect(levelOf({ level: null, is_detected: true })).toBe('possible');
    expect(levelOf({ level: null, is_detected: false })).toBe('unlikely');
    expect(levelOf({ level: 'likely', is_detected: true })).toBe('likely');
  });

  it('відсотки й проєкція', () => {
    expect(pct(0.856)).toBe('86%');
    expect(viewLabel({ viewPosition: 'pa' })).toBe('PA');
    expect(viewLabel({ viewPosition: null })).toBe('проєкція не визначена');
    // підпис з api має перевагу (детектор: фронтальна, PA / AP не відрізняє)
    expect(viewLabel({ viewPosition: null, viewLabel: 'фронтальна (авто)' })).toBe('фронтальна (авто)');
  });

  it('час: сьогодні — лише година, інакше з датою', () => {
    const now = new Date(2026, 10, 11, 18, 40);
    expect(timeLabel(new Date(2026, 10, 11, 18, 32).toISOString(), now)).toBe('18:32');
    expect(timeLabel(new Date(2026, 10, 10, 8, 5).toISOString(), now)).toBe('10.11, 08:05');
    expect(agoLabel(new Date(2026, 10, 11, 18, 39, 30).toISOString(), now)).toBe('щойно');
    expect(agoLabel(new Date(2026, 10, 11, 18, 32).toISOString(), now)).toBe('8 хв тому');
    expect(agoLabel(new Date(2026, 10, 11, 15, 32).toISOString(), now)).toBe('3 год тому');
    expect(agoLabel(new Date(2026, 10, 9, 15, 32).toISOString(), now)).toBe('');
  });
});

describe('palette (маска Grad-CAM)', () => {
  it('jet: 0 — синій, 255 — червоний', () => {
    expect(jet(0)[2]).toBeGreaterThan(100);
    expect(jet(0)[0]).toBe(0);
    expect(jet(255)[0]).toBeGreaterThan(100);
    expect(jet(255)[2]).toBe(0);
  });

  it('слабка активація прозора, сильна — непрозора', () => {
    expect(alphaOf(0)).toBe(0);
    expect(alphaOf(ALPHA_FLOOR)).toBe(0);
    expect(alphaOf(255)).toBe(255);
    expect(alphaOf(120)).toBeGreaterThan(0);
    expect(alphaOf(120)).toBeLessThan(255);
  });

  it('colorize бере R-канал сірої маски', () => {
    const px = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]);
    colorize(px);
    expect(Array.from(px.slice(0, 4))).toEqual([...jet(255), 255]);
    expect(px[7]).toBe(0);
  });
});

describe('переглядач: масштаб', () => {
  it('межі масштабу', () => {
    expect(clampZoom(100)).toBe(8);
    expect(clampZoom(0.01)).toBe(0.5);
  });

  it('точка під курсором лишається на місці', () => {
    const box = { w: 800, h: 600 };
    const nat = { w: 1000, h: 1000 };
    const v1 = zoomAt(DEFAULT_VIEW, 2, 300, 200, box, nat);
    const pos = (v: typeof v1) => {
      const s = Math.min(box.w / nat.w, box.h / nat.h) * v.zoom;
      const x0 = (box.w - nat.w * s) / 2 + v.panX;
      const y0 = (box.h - nat.h * s) / 2 + v.panY;
      return [(300 - x0) / s, (200 - y0) / s];
    };
    const [a, b] = pos(DEFAULT_VIEW);
    const [c, d] = pos(v1);
    expect(c).toBeCloseTo(a);
    expect(d).toBeCloseTo(b);
  });
});
