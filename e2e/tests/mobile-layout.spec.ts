import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { devices, expect, type Page, test } from '@playwright/test';

import { credentials, ROOT } from '../stack';
import { login } from './helpers';

const LONGEST_REASON =
  'схоже, це не фронтальна (PA/AP) рентгенограма грудної клітки (бічна проєкція або інше зображення)';
const UNUSUAL = 'зображення суттєво відрізняється від рентгенограм, на яких навчалася модель';
const NO_SPACES = 'дуже-довга-причина-без-пробілів-'.repeat(8);

function upload(id: string, over: Record<string, unknown>) {
  return {
    id,
    createdAt: new Date().toISOString(),
    kind: 'jpeg',
    kindLabel: 'JPEG',
    device: 'mobile',
    sizeBytes: 3_100_000,
    patientCode: 'П-0001',
    studyId: `00000000-0000-4000-8000-0000000000${id.slice(-2)}`,
    numberLabel: '№0021',
    stage: 'done',
    stageReason: null,
    warnings: [],
    risk: null,
    viewPosition: 'PA',
    viewCode: 'PA',
    error: null,
    ...over,
  };
}

const UPLOADS = [
  upload('up-e2e-01', {
    numberLabel: '№0021',
    stage: 'unreliable',
    stageReason: { code: 'not_frontal', severity: 'severe', params: {}, message: LONGEST_REASON },
    warnings: [{ code: 'not_frontal', severity: 'severe', message: `${LONGEST_REASON}.` }],
  }),
  upload('up-e2e-02', {
    numberLabel: '№0022',
    stage: 'unreliable',
    stageReason: { code: 'unusual_image', severity: 'severe', params: {}, message: UNUSUAL },
    warnings: [{ code: 'unusual_image', severity: 'severe', message: `${UNUSUAL}.` }],
  }),
  upload('up-e2e-03', {
    numberLabel: '№0023',
    stage: 'error',
    stageReason: null,
    error: { code: 'UPLOAD_FILE_REJECTED', detail: NO_SPACES },
  }),
  upload('up-e2e-04', { numberLabel: '№0024', stage: 'analyzing' }),
  upload('up-e2e-05', { numberLabel: '№0025' }),
];

async function mockUploads(page: Page): Promise<void> {
  await page.route(/\/api\/uploads(\?.*)?$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: UPLOADS }) : route.continue(),
  );
}

async function noHorizontalScroll(page: Page): Promise<void> {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `scrollWidth ${scroll} > clientWidth ${client}`).toBeLessThanOrEqual(client);
}

async function inViewportWidth(page: Page, testId: string, nth = 0): Promise<void> {
  const box = (await page.getByTestId(testId).nth(nth).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 0.5);
}

for (const width of [360, 390, 430]) {
  test(`/m на ${width} px: довга причина ненадійності не дає горизонтальної прокрутки`, async ({
    browser,
  }) => {
    const creds = credentials();
    const ctx = await browser.newContext({
      ...devices['iPhone 13'],
      viewport: { width, height: 844 },
      locale: 'uk-UA',
      timezoneId: 'Europe/Kyiv',
    });
    await ctx.addInitScript(
      (ids) => {
        localStorage.setItem('ms-mobile-uploads', JSON.stringify(ids));
      },
      UPLOADS.map((u) => u.id),
    );
    const page = await ctx.newPage();
    await mockUploads(page);
    await page.goto('/m');
    await page.getByLabel('Логін').fill(creds.technician.login);
    await page.locator('input[type="password"]').fill(creds.technician.password);
    await page.getByRole('button', { name: 'Увійти' }).click();
    await expect(page).toHaveURL(/\/m$/);
    const rows = page.getByTestId('mobile-upload');
    await expect(rows).toHaveCount(UPLOADS.length);

    if (process.env.E2E_SHOTS && width === 390) {
      const dir = join(ROOT, 'screenshots');
      mkdirSync(dir, { recursive: true });
      const height = await page.evaluate(() =>
        Math.ceil(
          document.querySelector('[data-testid="mobile-page"]')!.getBoundingClientRect().bottom +
            window.scrollY,
        ),
      );
      await page.screenshot({
        path: join(dir, `phone_m_390_${process.env.E2E_SHOTS}.png`),
        fullPage: true,
        scale: 'css',
        clip: { x: 0, y: 0, width, height },
      });
    }

    await noHorizontalScroll(page);
    const first = rows.first();
    const num = first.getByTestId('mobile-upload-number');
    await expect(num).toHaveText('П-0001 · №0021');
    const lineHeight = await num.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 20);
    expect((await num.boundingBox())!.height).toBeLessThan(lineHeight * 1.5);
    await expect(first.getByTestId('upload-status')).toHaveText('Перезняти');
    await expect(first.getByTestId('upload-reason')).toBeVisible();
    await expect(first.getByTestId('upload-reason')).toContainText('фронтальна (PA/AP) рентгенограма');
    await inViewportWidth(page, 'upload-status');
    await inViewportWidth(page, 'upload-reason');
    const err = rows.nth(2);
    await expect(err.getByTestId('upload-status')).toHaveText('Помилка');
    await expect(err.getByTestId('upload-reason')).toBeVisible();
    await inViewportWidth(page, 'upload-reason', 2);
    await ctx.close();
  });
}

test('/upload: «Щойно завантажені»: короткий бейдж, причина окремим рядком', async ({ browser }) => {
  const creds = credentials();
  const ctx = await browser.newContext({ locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  const page = await ctx.newPage();
  await mockUploads(page);
  await login(page, creds.technician);
  await page.goto('/upload');
  const rows = page.getByTestId('upload-row');
  await expect(rows).toHaveCount(UPLOADS.length);
  await expect(rows.first().getByTestId('upload-status')).toHaveText('Ненадійний');
  await expect(rows.first().getByTestId('upload-reason')).toContainText('фронтальна (PA/AP)');
  await noHorizontalScroll(page);
  expect((await rows.first().getByTestId('upload-status').boundingBox())!.width).toBeLessThan(200);
  await ctx.close();
});
