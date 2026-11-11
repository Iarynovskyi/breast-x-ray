import { PNG } from 'pngjs';

import { median } from '../studies/studies.service';
import { alphaOf, downscale, jet, reportImage, reportOverlay } from './pdf-images';

function png(w: number, h: number, v: (x: number, y: number) => number): Buffer {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) p.data.set([v(x, y), v(x, y), v(x, y), 255], (y * w + x) * 4);
  }
  return PNG.sync.write(p);
}

describe('зображення для PDF', () => {
  it('зменшення до maxSide усередненням блоків', () => {
    const src = new Uint8Array([0, 100, 200, 100, 0, 100, 200, 100]); // 4×2
    expect(downscale(src, 4, 2, 2)).toEqual({ px: new Uint8Array([50, 150]), w: 2, h: 1 });
    expect(downscale(src, 4, 2, 10).w).toBe(4); // менше — без змін
  });

  it('знімок у PDF не більший за maxSide і лишається сірим', () => {
    const out = PNG.sync.read(
      reportImage(
        png(40, 30, (x) => x * 6),
        20,
      ),
    );
    expect([out.width, out.height]).toEqual([20, 15]);
    expect(out.data[0]).toBe(out.data[1]);
  });

  it('теплова карта: слабка активація прозора, сильна — червона', () => {
    const base = png(4, 1, () => 128);
    const mask = png(4, 1, (x) => [0, 40, 200, 255][x]);
    const out = PNG.sync.read(reportOverlay(base, mask, 10, 1));
    const px = (i: number) => Array.from(out.data.subarray(i * 4, i * 4 + 3));
    expect(px(0)).toEqual([128, 128, 128]);
    expect(px(1)).toEqual([128, 128, 128]);
    expect(px(3)[0]).toBeGreaterThan(px(3)[2]); // червоне переважає
    expect(jet(255)[0]).toBe(128);
    expect(alphaOf(40)).toBe(0);
    expect(alphaOf(200)).toBe(1);
    expect(() =>
      reportOverlay(
        base,
        png(2, 1, () => 0),
      ),
    ).toThrow(/різного розміру/);
  });

  it('медіана хвилин до перегляду', () => {
    expect(median([])).toBeNull();
    expect(median([7])).toBe(7);
    expect(median([10, 2, 7])).toBe(7);
    expect(median([1, 2, 3, 10])).toBe(2.5);
  });
});
