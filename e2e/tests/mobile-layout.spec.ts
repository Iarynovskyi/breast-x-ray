import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { devices, expect, type Page, test } from '@playwright/test';

import { credentials, ROOT } from '../stack';
import { login } from './helpers';

/**
 * Мобільна сторінка /m і список «Щойно завантажені» на /upload: довга причина ненадійності не розширює сторінку.
 * Список завантажень підмінено (page.route) — так перевіряється найдовша причина з input_guard моделі і штучний
 * рядок без пробілів, яких на стеку не відтворити по-справжньому. Вхід, сторінка й решта API — справжні.
 *
 *   E2E_SHOTS=before|after — зберегти скріншот /m на 390 px у docs/reports/img/phone_m_390_<before|after>.png
 */

/** Найдовше повідомлення input_guard (not_frontal), як його віддає api: з малої літери, без крапки. */
const LONGEST_REASON =
  'схоже, це не фронтальна (PA/AP) рентгенограма грудної клітки (бічна проєкція або інше зображення)';
const UNUSUAL = 'зображення суттєво відрізняється від рентгенограм, на яких навчалася модель';
/** Рядок без пробілів: перенос можливий лише з overflow-wrap: anywhere. */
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
    stageLabel: 'Готово',
    stageReason: null,
    warnings: [],
    risk: null,
    riskLabel: null,
    viewPosition: 'PA',
    error: null,
    ...over,
  };
}

const UPLOADS = [
  upload('up-e2e-01', {
    numberLabel: '№0021',
    stage: 'unreliable',
    stageLabel: `Ненадійний: ${LONGEST_REASON}`,
    stageReason: LONGEST_REASON,
    warnings: [{ code: 'not_frontal', severity: 'severe', message: `${LONGEST_REASON}.` }],
  }),
  upload('up-e2e-02', {
    numberLabel: '№0022',
    stage: 'unreliable',
    stageLabel: `Ненадійний: ${UNUSUAL}`,
    stageReason: UNUSUAL,
    warnings: [{ code: 'unusual_image', severity: 'severe', message: `${UNUSUAL}.` }],
  }),
  upload('up-e2e-03', {
    numberLabel: '№0023',
    stage: 'error',
    stageLabel: `Помилка: ${NO_SPACES}`,
    stageReason: NO_SPACES,
    error: NO_SPACES,
  }),
  upload('up-e2e-04', { numberLabel: '№0024', stage: 'analyzing', stageLabel: 'Аналіз…' }),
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

/** Елемент повністю в межах ширини вікна. */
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
    // «надіслано з цього телефона» — id у localStorage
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
    await page.getByLabel('Пароль').fill(creds.technician.password);
    await page.getByRole('button', { name: 'Увійти' }).click();
    await expect(page).toHaveURL(/\/m$/);
    const rows = page.getByTestId('mobile-upload');
    await expect(rows).toHaveCount(UPLOADS.length);

    if (process.env.E2E_SHOTS && width === 390) {
      const dir = join(ROOT, 'docs', 'reports', 'img');
      mkdirSync(dir, { recursive: true });
      // ширина екрана телефона (те, що бачить лаборант), уся висота сторінки
      const height = await page.evaluate(() =>
        Math.ceil(document.querySelector('.ms-narrow-ok')!.getBoundingClientRect().bottom + window.scrollY),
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
    // номер «П-0001 · №0021» в один рядок
    const num = first.getByTestId('mobile-upload-number');
    await expect(num).toHaveText('П-0001 · №0021');
    const lineHeight = await num.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 20);
    expect((await num.boundingBox())!.height).toBeLessThan(lineHeight * 1.5);
    // короткий бейдж і причина під номером — видимі й у межах екрана
    await expect(first.getByTestId('upload-status')).toHaveText('Перезняти');
    await expect(first.getByTestId('upload-reason')).toBeVisible();
    await expect(first.getByTestId('upload-reason')).toContainText('фронтальна (PA/AP) рентгенограма');
    await inViewportWidth(page, 'upload-status');
    await inViewportWidth(page, 'upload-reason');
    // рядок без пробілів теж переноситься
    const err = rows.nth(2);
    await expect(err.getByTestId('upload-status')).toHaveText('Помилка');
    await expect(err.getByTestId('upload-reason')).toBeVisible();
    await inViewportWidth(page, 'upload-reason', 2);
    await ctx.close();
  });
}

test('/upload: «Щойно завантажені» — короткий бейдж, причина окремим рядком', async ({ browser }) => {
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
  // бейдж не ширший за свій вміст — причина не в ньому
  expect((await rows.first().getByTestId('upload-status').boundingBox())!.width).toBeLessThan(200);
  await ctx.close();
});
