import { devices, expect, test } from '@playwright/test';

import { credentials, nihPng, orthanc, psql } from '../stack';
import { login } from './helpers';
import { EXIF_SECRET, jpegWithExif, pngSize } from './phase3-helpers';

/**
 * Фаза 3 у справжньому браузері на запущеному compose (модель, Orthanc, той самий конвеєр):
 * 1) лаборант завантажує JPEG (з EXIF) -> бачить стан і попередження, відкриває свій знімок; в Orthanc — без EXIF;
 *    лікар бачить дослідження в робочому списку («Вручну»);
 * 2) мобільна емуляція /m: фото з файлу -> поворот -> обрізання -> відправка;
 * 3) лікар підтверджує -> в Orthanc у тому самому дослідженні з'являється серія MediScan AI (SR + Secondary Capture).
 */
test.describe.configure({ mode: 'serial' });

let studyId = '';
let numberLabel = '';

test('лаборант завантажує JPEG: стан і якість, свій знімок; в Orthanc без EXIF; лікар бачить у списку', async ({
  browser,
}) => {
  const creds = credentials();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, creds.technician);
  await page.getByRole('link', { name: 'Завантаження' }).click();
  await expect(page).toHaveURL(/\/upload$/);
  await expect(page.getByRole('heading', { name: 'Завантаження знімків' })).toBeVisible();
  await expect(page.getByTestId('qr-code').locator('svg')).toBeVisible();

  const jpeg = await jpegWithExif(page, nihPng(5).buffer);
  await page
    .getByTestId('file-input')
    .setInputFiles({ name: 'IMG_e2e_upload.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  const row = page.getByTestId('upload-row').filter({ hasText: 'IMG_e2e_upload.jpg' });
  const status = row.getByTestId('upload-status');
  await expect(status).toHaveText(/Готово|Ненадійний|Переглянуто/, { timeout: 120_000 });
  // лаборант: стан без ризику
  await expect(status).not.toHaveText(/першочергово|переглянути|відкласти/i);
  const stage = await status.getAttribute('data-stage');
  // ненадійний: причина — у плашці стану (один раз, без дубля списком)
  if (stage === 'unreliable') {
    await expect(status).toHaveText(/^Ненадійний: .+/);
    await expect(row.getByTestId('upload-warnings')).toHaveCount(0);
  }

  await row.getByRole('link', { name: 'Переглянути знімок' }).click();
  await expect(page).toHaveURL(/\/uploads\/[0-9a-f-]{36}$/);
  const uploadId = page.url().split('/').pop()!;
  const img = page.locator(`img[src="/api/uploads/${uploadId}/image"]`);
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 30_000 })
    .toBeGreaterThan(0);
  await expect(
    page.getByText('Результати аналізу (ризик, стани, висновок) бачить лише лікар.'),
  ).toBeVisible();
  const header = await page.getByRole('heading', { level: 1 }).innerText();
  numberLabel = /№\d{4}/.exec(header)![0];

  // в Orthanc — Secondary Capture без EXIF і без «секрету» з нього
  const inst = psql(`SELECT orthanc_instance_id FROM uploads WHERE id = '${uploadId}'`);
  const file = Buffer.from(await (await orthanc(`/instances/${inst}/file`)).arrayBuffer());
  expect(file.length).toBeGreaterThan(10_000);
  expect(file.includes(EXIF_SECRET)).toBe(false);
  expect(file.includes('Exif')).toBe(false);
  const tags = (await (await orthanc(`/instances/${inst}/simplified-tags`)).json()) as Record<string, string>;
  expect(tags.SOPClassUID).toBe('1.2.840.10008.5.1.4.1.1.7');
  expect(tags.PatientID).toMatch(/^MEDISCAN-[0-9a-f]{20}$/);
  expect(tags.PatientName ?? '').toBe('');
  studyId = psql(`SELECT study_id FROM uploads WHERE id = '${uploadId}'`);
  // картка дослідження для лаборанта закрита
  await page.goto(`/studies/${studyId}`);
  await expect(page.getByText('Недостатньо прав')).toBeVisible();
  await ctx.close();

  // лікар: те саме дослідження в робочому списку, джерело «Вручну»
  const dctx = await browser.newContext();
  const doc = await dctx.newPage();
  await login(doc, creds.doctor);
  // досліджень багато — шукаємо саме це за номером (воно може бути не на першій сторінці)
  await doc.getByRole('textbox', { name: /Пошук/ }).fill(numberLabel);
  const drow = doc.locator('tbody tr').filter({ hasText: numberLabel });
  await expect(drow).toBeVisible();
  await expect(drow).toContainText('Вручну');
  await dctx.close();
});

test('мобільна сторінка /m: фото з файлу -> поворот -> обрізання -> відправка', async ({ browser }) => {
  const creds = credentials();
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  const page = await ctx.newPage();
  await page.goto('/m');
  await expect(page).toHaveURL(/\/login\?next=%2Fm$/);
  await page.getByLabel('Логін').fill(creds.technician.login);
  await page.getByLabel('Пароль').fill(creds.technician.password);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await expect(page).toHaveURL(/\/m$/);
  await expect(page.getByRole('button', { name: /Зробити фото/ })).toBeVisible();
  // сторінка вміщується в ширину телефона
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );

  await page
    .getByTestId('gallery-input')
    .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: nihPng(6).buffer });
  const preview = page.getByTestId('photo-preview');
  await expect(preview).toBeVisible();
  await page.getByRole('button', { name: 'Повернути на 90°' }).click();
  await expect(preview).toHaveAttribute('data-rotation', '90');
  await page.getByRole('button', { name: 'Обрізати' }).click();
  const box = (await preview.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.7, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('crop-rect')).toBeVisible();
  await page.getByRole('button', { name: 'Надіслати' }).click();

  const row = page.getByTestId('mobile-upload').first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByTestId('upload-status')).toHaveText(/Готово|Перезняти|Переглянуто/, {
    timeout: 120_000,
  });
  // на сервері — фото з телефона; обрізання (80 % × 60 % квадрата NIH) змінило пропорції
  const id = psql(
    `SELECT u.id FROM uploads u JOIN users us ON us.id = u.user_id WHERE us.login = '${creds.technician.login}' AND u.device = 'mobile' ORDER BY u.created_at DESC LIMIT 1`,
  );
  const png = await page.request.get(`/api/uploads/${id}/image`);
  expect(png.ok()).toBe(true);
  const { w, h } = pngSize(Buffer.from(await png.body()));
  expect(w / h).toBeGreaterThan(1.2);
  expect(w / h).toBeLessThan(1.45);
  await ctx.close();
});

test('лікар підтверджує -> в Orthanc у тому самому дослідженні серія MediScan AI (SR + SC)', async ({
  browser,
}) => {
  test.skip(!studyId, 'потрібне дослідження з першого тесту');
  const creds = credentials();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, creds.doctor);
  await page.goto(`/studies/${studyId}`);
  await expect(page.getByRole('region', { name: 'Стани' })).toBeVisible();
  await page.getByRole('button', { name: 'Підтвердити висновок' }).click();
  await expect(page.getByText(/Підтверджено лікарем/)).toBeVisible();

  const orthancStudy = psql(`SELECT orthanc_id FROM studies WHERE id = '${studyId}'`);
  type Series = { MainDicomTags: Record<string, string> };
  await expect
    .poll(
      async () => {
        const series = (await (await orthanc(`/studies/${orthancStudy}/series`)).json()) as Series[];
        return series
          .filter(
            (s) =>
              s.MainDicomTags.SeriesDescription === 'MediScan AI' &&
              s.MainDicomTags.Manufacturer === 'MediScan',
          )
          .map((s) => s.MainDicomTags.Modality)
          .sort()
          .join(',');
      },
      { timeout: 90_000, intervals: [1000] },
    )
    .toBe('OT,SR');
  // картка показує версію в PACS; статус «Переглянуто» не змінився (петлі немає)
  await page.reload();
  await expect(page.getByTestId('history-note')).toContainText('У PACS: версія 1 — підтверджено лікарем');
  expect(psql(`SELECT status FROM studies WHERE id = '${studyId}'`)).toBe('reviewed');
  await ctx.close();
});
