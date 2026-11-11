import { PNG } from 'pngjs';

/**
 * Зображення для PDF без нативних залежностей (pngjs): зменшення знімка і накладання теплової карти тією самою
 * палітрою «jet» з прозорістю, що й у переглядачі (apps/web/src/lib/palette.ts).
 */

export function jet(v: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, v / 255));
  const c = (k: number) => Math.round(Math.min(1, Math.max(0, 1.5 - Math.abs(4 * x - k))) * 255);
  return [c(3), c(2), c(1)];
}

const ALPHA_FLOOR = 40;
export function alphaOf(v: number): number {
  if (v <= ALPHA_FLOOR) return 0;
  return Math.min(1, (v - ALPHA_FLOOR) / (200 - ALPHA_FLOOR));
}

/** Сірий канал PNG (R для RGB(A), сам канал для grey), без альфи. */
function grey(png: PNG): Uint8Array {
  const out = new Uint8Array(png.width * png.height);
  for (let i = 0; i < out.length; i++) out[i] = png.data[i * 4];
  return out;
}

/** Зменшення усередненням блоків (без змін, якщо вже менше). */
export function downscale(
  src: Uint8Array,
  w: number,
  h: number,
  maxSide: number,
): { px: Uint8Array; w: number; h: number } {
  const k = Math.max(1, Math.ceil(Math.max(w, h) / maxSide));
  if (k === 1) return { px: src, w, h };
  const nw = Math.floor(w / k);
  const nh = Math.floor(h / k);
  const out = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      let sum = 0;
      for (let dy = 0; dy < k; dy++) {
        const row = (y * k + dy) * w + x * k;
        for (let dx = 0; dx < k; dx++) sum += src[row + dx];
      }
      out[y * nw + x] = Math.round(sum / (k * k));
    }
  }
  return { px: out, w: nw, h: nh };
}

function encode(w: number, h: number, rgb: (i: number) => [number, number, number]): Buffer {
  const png = new PNG({ width: w, height: h, colorType: 2, inputColorType: 6, inputHasAlpha: true });
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = rgb(i);
    png.data[i * 4] = r;
    png.data[i * 4 + 1] = g;
    png.data[i * 4 + 2] = b;
    png.data[i * 4 + 3] = 255;
  }
  return PNG.sync.write(png, { colorType: 2 });
}

/** Знімок для PDF: сірий PNG, довша сторона ≤ maxSide. */
export function reportImage(renderPng: Buffer, maxSide = 900): Buffer {
  const src = PNG.sync.read(renderPng);
  const { px, w, h } = downscale(grey(src), src.width, src.height, maxSide);
  return encode(w, h, (i) => [px[i], px[i], px[i]]);
}

/** Знімок з тепловою картою (маска 0..255 того самого розміру), непрозорість накладання opacity. */
export function reportOverlay(renderPng: Buffer, maskPng: Buffer, maxSide = 900, opacity = 0.6): Buffer {
  const base = PNG.sync.read(renderPng);
  const mask = PNG.sync.read(maskPng);
  if (base.width !== mask.width || base.height !== mask.height) {
    throw new Error('Маска і знімок різного розміру');
  }
  const b = downscale(grey(base), base.width, base.height, maxSide);
  const m = downscale(grey(mask), mask.width, mask.height, maxSide);
  return encode(b.w, b.h, (i) => {
    const v = m.px[i];
    const a = alphaOf(v) * opacity;
    const [r, g, bl] = jet(v);
    const g0 = b.px[i];
    return [
      Math.round(g0 * (1 - a) + r * a),
      Math.round(g0 * (1 - a) + g * a),
      Math.round(g0 * (1 - a) + bl * a),
    ];
  });
}
