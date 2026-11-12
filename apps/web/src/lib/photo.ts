/** Обробка фото на телефоні перед відправкою: поворот на 90° і обрізання прямокутником (полотно браузера). */

export interface CropRect {
  /** частки ширини / висоти повернутого зображення, 0..1 */
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };

/** Розмір після повороту. */
export function rotatedSize(w: number, h: number, rotation: number): { w: number; h: number } {
  return rotation % 180 === 0 ? { w, h } : { w: h, h: w };
}

/** Прямокутник з двох точок (у частках), обрізаний до [0, 1]; null — замалий (випадковий дотик). */
export function rectFrom(
  a: { x: number; y: number },
  b: { x: number; y: number },
  min = 0.05,
): CropRect | null {
  const c = (v: number) => Math.min(1, Math.max(0, v));
  const x = c(Math.min(a.x, b.x));
  const y = c(Math.min(a.y, b.y));
  const w = c(Math.max(a.x, b.x)) - x;
  const h = c(Math.max(a.y, b.y)) - y;
  return w < min || h < min ? null : { x, y, w, h };
}

/**
 * Зображення -> полотно з поворотом (0 / 90 / 180 / 270) і обрізанням; maxSide — найдовша сторона результату
 * (фото 12 Мп зменшується, щоб файл був у межах ліміту).
 */
export function render(
  img: CanvasImageSource & { width: number; height: number },
  rotation: number,
  crop: CropRect,
  maxSide = 3000,
  doc: Document = document,
): HTMLCanvasElement {
  const r = ((rotation % 360) + 360) % 360;
  const full = rotatedSize(img.width, img.height, r);
  const sx = Math.round(crop.x * full.w);
  const sy = Math.round(crop.y * full.h);
  const sw = Math.max(1, Math.round(crop.w * full.w));
  const sh = Math.max(1, Math.round(crop.h * full.h));
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const out = doc.createElement('canvas');
  out.width = Math.max(1, Math.round(sw * scale));
  out.height = Math.max(1, Math.round(sh * scale));
  const ctx = out.getContext('2d');
  if (!ctx) return out;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(scale, scale);
  ctx.translate(-sx, -sy);
  // поворот повного зображення в системі координат повернутого
  ctx.translate(full.w / 2, full.h / 2);
  ctx.rotate((r * Math.PI) / 180);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  return out;
}

export function toJpeg(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  return new Promise((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Не вдалося підготувати фото'))), 'image/jpeg', quality),
  );
}

/** id завантажень з цього телефона (у пам'яті браузера; лише id, без даних пацієнта). */
const KEY = 'ms-mobile-uploads';
export function storedIds(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
export function rememberIds(ids: string[]): void {
  try {
    const all = [...new Set([...ids, ...storedIds()])].slice(0, 30);
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* приватний режим — список просто не запам'ятається */
  }
}
