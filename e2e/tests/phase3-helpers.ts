import type { Page } from '@playwright/test';

/** Текст в EXIF тестового JPEG — його не має бути в DICOM, що потрапив в Orthanc. */
export const EXIF_SECRET = 'E2E-EXIF-SECRET-IVANENKO';

/** Мінімальний сегмент APP1 EXIF (TIFF big-endian, IFD0 з ImageDescription). */
export function exifSegment(text: string): Buffer {
  const str = Buffer.from(`${text}\0`, 'ascii');
  const tiff = Buffer.alloc(26 + str.length);
  tiff.write('MM', 0, 'ascii');
  tiff.writeUInt16BE(0x002a, 2);
  tiff.writeUInt32BE(8, 4); // IFD0
  tiff.writeUInt16BE(1, 8); // 1 запис
  tiff.writeUInt16BE(0x010e, 10); // ImageDescription
  tiff.writeUInt16BE(2, 12); // ASCII
  tiff.writeUInt32BE(str.length, 14);
  tiff.writeUInt32BE(26, 18); // зсув рядка
  tiff.writeUInt32BE(0, 22); // наступного IFD немає
  str.copy(tiff, 26);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/** PNG -> JPEG засобами браузера (полотно) + EXIF з «секретом», як у фото з телефона. */
export async function jpegWithExif(page: Page, png: Buffer, secret = EXIF_SECRET): Promise<Buffer> {
  const b64 = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = `data:image/png;base64,${src}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')!.drawImage(img, 0, 0);
    return c.toDataURL('image/jpeg', 0.92).split(',')[1];
  }, png.toString('base64'));
  const jpeg = Buffer.from(b64, 'base64');
  // після SOI (FF D8) — сегмент EXIF
  return Buffer.concat([jpeg.subarray(0, 2), exifSegment(secret), jpeg.subarray(2)]);
}

/** Розмір PNG з заголовка IHDR. */
export function pngSize(buf: Buffer): { w: number; h: number } {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}
