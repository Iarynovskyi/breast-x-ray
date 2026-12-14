import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Page, test } from '@playwright/test';

import { credentials, nihPng, orthanc, psql, ROOT } from '../stack';
import { login } from './helpers';
import { jpegWithExif } from './upload-helpers';

const IMG = join(ROOT, 'screenshots');
const shot = (page: Page, name: string, fullPage = false) =>
  page.screenshot({ path: join(IMG, name), fullPage });

test.describe.configure({ mode: 'serial' });

let studyId = process.env.E2E_SHOTS_STUDY ?? '';

test('завантаження (комп’ютер, з QR) і перегляд знімка лаборантом', async ({ browser }) => {
  test.skip(Boolean(process.env.E2E_SHOTS_STUDY), 'перезйомка лише картки / OHIF');
  const creds = credentials();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const page = await ctx.newPage();
  await login(page, creds.technician);
  await page.goto('/upload');
  const jpeg = await jpegWithExif(page, nihPng(11).buffer);
  await page.getByTestId('file-input').setInputFiles([
    { name: 'IMG_20261112_0841.jpg', mimeType: 'image/jpeg', buffer: jpeg },
    { name: 'scan_film_02.png', mimeType: 'image/png', buffer: nihPng(12).buffer },
  ]);
  for (const name of ['IMG_20261112_0841.jpg', 'scan_film_02.png']) {
    await expect(
      page.getByTestId('upload-row').filter({ hasText: name }).getByTestId('upload-status'),
    ).toHaveText(/Готово|Ненадійний|Помилка/, { timeout: 120_000 });
  }
  await expect(page.getByTestId('qr-code').locator('svg')).toBeVisible();
  await page.mouse.move(0, 0);
  await shot(page, 'upload.png');

  await page
    .getByTestId('upload-row')
    .filter({ hasText: 'IMG_20261112_0841.jpg' })
    .getByRole('link', { name: 'Переглянути знімок' })
    .click();
  const uploadId = page.url().split('/').pop()!;
  const img = page.locator(`img[src="/api/uploads/${uploadId}/image"]`);
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 30_000 })
    .toBeGreaterThan(0);
  await shot(page, 'tech_view.png');
  studyId = psql(`SELECT study_id FROM uploads WHERE id = '${uploadId}'`);
  await ctx.close();
});

test('мобільна сторінка /m: редактор фото і список «Надіслано з цього телефона»', async ({ browser }) => {
  const creds = credentials();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
    locale: 'uk-UA',
    timezoneId: 'Europe/Kyiv',
  });
  const page = await ctx.newPage();
  await page.goto('/m');
  await page.getByLabel('Логін').fill(creds.technician.login);
  await page.locator('input[type="password"]').fill(creds.technician.password);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await expect(page).toHaveURL(/\/m$/);
  const code = psql(
    `SELECT p.code FROM studies s JOIN patients p ON p.id = s.patient_id WHERE s.id = '${studyId}'`,
  );
  await page.getByPlaceholder('П-… (порожньо: новий пацієнт)').fill(code);
  await page.keyboard.press('Escape');
  await page
    .getByTestId('gallery-input')
    .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: nihPng(13).buffer });
  const preview = page.getByTestId('photo-preview');
  await expect(preview).toBeVisible();
  await page.getByRole('button', { name: 'Обрізати' }).click();
  const box = (await preview.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.06, box.y + box.height * 0.05);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.94, box.y + box.height * 0.95, { steps: 5 });
  await page.mouse.up();
  await shot(page, 'mobile_editor.png');
  await page.getByRole('button', { name: 'Надіслати' }).click();
  await expect(page.getByTestId('mobile-upload').first().getByTestId('upload-status')).toHaveText(
    /Готово|Перезняти|Переглянуто/,
    { timeout: 120_000 },
  );
  await shot(page, 'mobile.png');
  await ctx.close();
});

test('картка: позначка «нові знімки після підтвердження»; OHIF із серією MediScan AI; PDF', async ({
  browser,
}) => {
  test.skip(!studyId, 'потрібне дослідження з першого тесту');
  const creds = credentials();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const page = await ctx.newPage();
  await login(page, creds.doctor);
  await page.goto(`/studies/${studyId}`);
  await expect(page.getByRole('region', { name: 'Стани' })).toBeVisible();
  const confirm = page.getByRole('button', { name: 'Підтвердити висновок' });
  const confirmed = page.getByText(/Підтверджено лікарем/);
  await expect(confirm.or(confirmed).first()).toBeVisible();
  if (await confirm.isVisible()) await confirm.click();
  await expect(page.getByText(/Підтверджено лікарем/)).toBeVisible();
  const orthancStudy = psql(`SELECT orthanc_id FROM studies WHERE id = '${studyId}'`);
  type Series = { ID: string; Instances: string[]; MainDicomTags: Record<string, string> };
  const seriesOf = async () => (await (await orthanc(`/studies/${orthancStudy}/series`)).json()) as Series[];
  await expect
    .poll(
      async () =>
        (await seriesOf()).filter((s) => s.MainDicomTags.SeriesDescription === 'MediScan AI').length,
      {
        timeout: 90_000,
      },
    )
    .toBe(2);

  const pdf = await page.request.get(`/api/studies/${studyId}/report.pdf`);
  expect(pdf.ok()).toBe(true);
  writeFileSync(join(ROOT, 'e2e', 'test-results', 'report.pdf'), await pdf.body());

  const { url } = (await (await page.request.get(`/api/studies/${studyId}/ohif-url`)).json()) as {
    url: string;
  };
  const ohif = await ctx.newPage();
  await ohif.goto(url);
  await expect(ohif.getByText('MediScan AI').first()).toBeVisible({ timeout: 60_000 });
  for (const name of ['Skip all', 'Confirm and hide']) {
    const b = ohif.getByRole('button', { name }).or(ohif.getByText(name, { exact: true }));
    if (
      await b
        .first()
        .isVisible()
        .catch(() => false)
    )
      await b.first().click();
  }
  await ohif.waitForTimeout(1500);
  const sc = ohif.getByText('MediScan AI', { exact: true }).first();
  await sc.dblclick({ timeout: 15_000 }).catch(() => undefined);
  await ohif.waitForTimeout(5000);
  await shot(ohif, 'ohif.png');
  const sr = ohif.getByText(/^SR\s*MediScan AI/).or(ohif.getByText('MediScan AI', { exact: true }).nth(1));
  await sr
    .first()
    .dblclick({ timeout: 15_000 })
    .catch(() => undefined);
  await ohif.waitForTimeout(5000);
  await shot(ohif, 'ohif_sr.png');
  await ohif.close();

  const original = (await seriesOf()).find((s) => s.MainDicomTags.SeriesDescription !== 'MediScan AI')!;
  const modified = await orthanc(`/instances/${original.Instances[0]}/modify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      Replace: { SeriesDescription: 'Додатковий знімок', SeriesNumber: '2' },
      Keep: ['StudyInstanceUID'],
      Force: true,
    }),
  });
  expect(modified.ok).toBe(true);
  const stored = await orthanc('/instances', {
    method: 'POST',
    headers: { 'Content-Type': 'application/dicom' },
    body: Buffer.from(await modified.arrayBuffer()),
  });
  expect(stored.ok).toBe(true);
  await expect
    .poll(() => psql(`SELECT new_images_after_review FROM studies WHERE id = '${studyId}'`), {
      timeout: 60_000,
    })
    .toBe('1');
  await page.reload();
  await expect(page.getByTestId('new-images-banner')).toBeVisible();
  await shot(page, 'card_new_images.png');
  await ctx.close();
});
