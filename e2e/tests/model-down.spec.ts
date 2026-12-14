import { execFileSync } from 'node:child_process';

import { expect, test } from '@playwright/test';

import { credentials, ROOT } from '../stack';
import { firstNewRow, login } from './helpers';

const compose = (...args: string[]) =>
  execFileSync('docker', ['compose', ...args], { cwd: ROOT, encoding: 'utf8' });

test('inference зупинено -> картка відкривається, знімок з Orthanc, пояснення замість помилки', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const { doctor } = credentials();
  await login(page, doctor);
  const row = firstNewRow(page);
  await expect(row).toBeVisible();
  compose('stop', 'inference');
  try {
    await expect
      .poll(
        async () => ((await (await page.request.get('/api/health/details')).json()) as Health).inference.ok,
        {
          timeout: 30_000,
        },
      )
      .toBe(false);
    await page.reload();
    await expect(page.getByTestId('model-down-banner')).toContainText('Сервіс моделі недоступний', {
      timeout: 40_000,
    });
    await expect(page.getByTestId('system-status')).toHaveAttribute('data-level', 'down');

    await firstNewRow(page).click();
    await expect(page).toHaveURL(/\/studies\/[0-9a-f-]{36}$/);
    const id = page.url().split('/').pop()!;
    const img = await page.request.get(`/api/studies/${id}/image`);
    expect(img.status()).toBe(200);
    expect(['orthanc', 'model']).toContain(img.headers()['x-image-source']);
    const viewer = page.getByRole('img', { name: /Знімок/ }).locator('img');
    await expect
      .poll(async () => viewer.evaluate((el) => (el as HTMLImageElement).naturalWidth), { timeout: 30_000 })
      .toBeGreaterThan(0);
    await expect(page.getByText('Не вдалося завантажити знімок')).toHaveCount(0);
    await expect(page.getByTestId('heatmap-unavailable')).toHaveText(
      'Сервіс моделі недоступний, теплова карта тимчасово недоступна',
    );
    await expect(page.getByRole('region', { name: 'Стани' })).toBeVisible();
    let unavailable: string | null = null;
    for (let cls = 0; cls < 14 && !unavailable; cls++) {
      const hm = await page.request.get(`/api/studies/${id}/heatmap?class=${cls}`);
      expect([200, 503]).toContain(hm.status());
      if (hm.status() === 503) unavailable = ((await hm.json()) as { code: string }).code;
    }
    expect(unavailable).toBe('MODEL_UNAVAILABLE');
  } finally {
    compose('start', 'inference');
    await expect
      .poll(
        async () =>
          ((await (await page.request.get('/api/health/details')).json()) as Health).inference.ok === true,
        { timeout: 180_000, intervals: [2000] },
      )
      .toBe(true);
  }
  await page.reload();
  await expect(page.getByTestId('model-down-banner')).toHaveCount(0, { timeout: 40_000 });
});

interface Health {
  inference: { ok: boolean };
}
