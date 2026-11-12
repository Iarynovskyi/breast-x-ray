import { join } from 'node:path';

import { expect, type Page, test } from '@playwright/test';

import { credentials, ROOT } from '../stack';
import { login } from './helpers';

/**
 * Скріншоти звіту фази 4 (docs/reports/img/phase4_*.png): статистика, адміністрування, «Про систему», світла тема
 * (робочий список, картка, статистика). Дані — знімки NIH у демо-БД.
 *   pnpm --filter @mediscan/e2e shots:phase4
 */
const IMG = join(ROOT, 'docs', 'reports', 'img');
const shot = (page: Page, name: string, fullPage = false) =>
  page.screenshot({ path: join(IMG, name), fullPage });

async function theme(page: Page, scheme: 'dark' | 'light') {
  await page.addInitScript((s) => {
    try {
      localStorage.setItem('mantine-color-scheme-value', s);
    } catch {
      /* немає сховища */
    }
  }, scheme);
}

test('статистика, адміністрування, «Про систему» (темна тема)', async ({ browser }) => {
  const creds = credentials();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    locale: 'uk-UA',
    timezoneId: 'Europe/Kyiv',
  });
  const page = await ctx.newPage();
  await theme(page, 'dark');
  await login(page, creds.admin);
  await page.goto('/stats');
  await page.getByRole('button', { name: '30 днів' }).click();
  await expect(
    page.getByRole('region', { name: 'Надходження за днями і ризиком' }).locator('svg.recharts-surface'),
  ).toBeVisible();
  await page.waitForTimeout(500);
  await shot(page, 'phase4_stats.png');
  await page.goto('/admin');
  await expect(page.getByTestId('model-card')).toBeVisible();
  await expect(page.getByTestId('audit-row').first()).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, 'phase4_admin.png', true);
  await page.goto('/about');
  await expect(page.getByTestId('about-model')).toContainText('convnext_small');
  await shot(page, 'phase4_about.png', true);
  await ctx.close();
});

test('світла тема: робочий список, картка, статистика', async ({ browser }) => {
  const creds = credentials();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    locale: 'uk-UA',
    timezoneId: 'Europe/Kyiv',
  });
  const page = await ctx.newPage();
  await theme(page, 'light');
  await login(page, creds.doctor);
  await expect(page.locator('tbody tr').first()).toBeVisible();
  await page.mouse.move(0, 0);
  await shot(page, 'phase4_light_worklist.png');
  await page
    .locator('tbody tr')
    .filter({ has: page.locator('[data-status="done"]') })
    .first()
    .click();
  await expect(page.getByRole('region', { name: 'Стани' })).toBeVisible();
  await page.waitForTimeout(1500);
  await shot(page, 'phase4_light_study.png');
  // закрити картку всередині застосунку (звільнити «В роботі»)
  await page
    .getByRole('link', { name: /Робочий список/ })
    .first()
    .click();
  await page.goto('/stats');
  await page.getByRole('button', { name: '30 днів' }).click();
  await expect(
    page.getByRole('region', { name: 'Надходження за днями і ризиком' }).locator('svg.recharts-surface'),
  ).toBeVisible();
  await page.waitForTimeout(500);
  await shot(page, 'phase4_light_stats.png');
  await ctx.close();
});
