import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import { devices, expect, type Page, test } from '@playwright/test';

import { credentials } from '../stack';

test.use({ ...devices['Pixel 7'], locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });

async function colorPhoto(page: Page): Promise<Buffer> {
  await page.setContent(
    `<meta name="viewport" content="width=device-width, initial-scale=1">
    <body style="margin:0">
      <div style="width:360px;height:480px;position:relative;background:#2f7fd8">
        <div style="position:absolute;left:0;top:300px;width:360px;height:180px;background:#2e9e3e"></div>
        <div style="position:absolute;left:110px;top:190px;width:140px;height:110px;background:#d9342b"></div>
        <div style="position:absolute;left:270px;top:40px;width:60px;height:60px;border-radius:50%;
          background:#f5d000"></div>
      </div>
    </body>`,
  );
  return page.screenshot({ type: 'jpeg', quality: 90, clip: { x: 0, y: 0, width: 360, height: 480 } });
}

const extra = (process.env.E2E_PHOTOS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

for (const source of ['generated', ...extra]) {
  test(`/m: не рентген (${source === 'generated' ? 'кольорове фото' : basename(source)}) -> «Перезняти»`, async ({
    page,
  }) => {
    const buffer = source === 'generated' ? await colorPhoto(page) : readFileSync(source);
    const { technician } = credentials();
    await page.goto('/m');
    await page.getByLabel('Логін').fill(technician.login);
    await page.locator('input[type="password"]').fill(technician.password);
    await page.getByRole('button', { name: 'Увійти' }).click();
    await expect(page).toHaveURL(/\/m$/);
    const before = await page.getByTestId('mobile-upload').count();

    await page.getByTestId('gallery-input').setInputFiles({
      name: source === 'generated' ? 'photo.jpg' : basename(source),
      mimeType: 'image/jpeg',
      buffer,
    });
    await expect(page.getByTestId('photo-editor')).toBeVisible();
    await page.getByRole('button', { name: 'Надіслати' }).click();

    const rows = page.getByTestId('mobile-upload');
    await expect(rows).toHaveCount(before + 1, { timeout: 30_000 });
    const row = rows.first();
    await expect(row.getByTestId('upload-status')).toHaveText('Перезняти', { timeout: 90_000 });
    await expect(row.getByTestId('upload-reason')).toBeVisible();
  });
}
