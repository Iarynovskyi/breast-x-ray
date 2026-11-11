/**
 * Кольорова палітра для маски Grad-CAM (сіра PNG 0..255 з API). Палітра «jet» (синій → блакитний → жовтий →
 * червоний), як у дослідницькому накладанні. Прозорість зростає з інтенсивністю: слабка активація майже не видна,
 * тож анатомію під картою добре видно; загальну прозорість задає користувач (0 / 30 / 60 / 90%).
 */
export function jet(v: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, v / 255));
  const r = Math.min(1, Math.max(0, 1.5 - Math.abs(4 * x - 3)));
  const g = Math.min(1, Math.max(0, 1.5 - Math.abs(4 * x - 2)));
  const b = Math.min(1, Math.max(0, 1.5 - Math.abs(4 * x - 1)));
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

/** Нижче цього рівня маска повністю прозора. */
export const ALPHA_FLOOR = 40;

export function alphaOf(v: number): number {
  if (v <= ALPHA_FLOOR) return 0;
  return Math.round(Math.min(1, (v - ALPHA_FLOOR) / (200 - ALPHA_FLOOR)) * 255);
}

/** Таблиця 256 × RGBA. */
export function buildLut(): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 4);
  for (let v = 0; v < 256; v++) {
    const [r, g, b] = jet(v);
    lut.set([r, g, b, alphaOf(v)], v * 4);
  }
  return lut;
}

/** Сірі пікселі маски (R-канал RGBA) -> кольорові RGBA на місці. */
export function colorize(data: Uint8ClampedArray, lut: Uint8ClampedArray = buildLut()): Uint8ClampedArray {
  for (let i = 0; i < data.length; i += 4) {
    const v = data[i];
    data[i] = lut[v * 4];
    data[i + 1] = lut[v * 4 + 1];
    data[i + 2] = lut[v * 4 + 2];
    data[i + 3] = lut[v * 4 + 3];
  }
  return data;
}
