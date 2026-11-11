import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { credentials, ROOT } from '../stack';
import { login, openFirstNewStudy, waitSaved } from './helpers';

/**
 * Скріншоти для звіту фази 2 (docs/reports/img/phase2_*.png) на даних NIH із симулятора:
 * вхід, картка з оцінками, підтверджена картка, PDF (зберігається поруч; сторінку рендерить окремий скрипт),
 * робочий список зі статусами, вигляд лаборанта. Запуск: pnpm --filter @mediscan/e2e shots
 */
const IMG = join(ROOT, 'docs', 'reports', 'img');

test('скріншоти звіту фази 2', async ({ page, browser }, testInfo) => {
  test.setTimeout(240_000);
  mkdirSync(IMG, { recursive: true });
  const creds = credentials();
  const shot = (name: string) => page.screenshot({ path: join(IMG, `phase2_${name}.png`) });

  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Увійти' })).toBeVisible();
  await page.getByLabel('Логін').fill(creds.doctor.login);
  await shot('login');

  await login(page, creds.doctor);
  const id = await openFirstNewStudy(page);
  const agree = page.getByRole('button', { name: /^Згоден:/ });
  const disagree = page.getByRole('button', { name: /^Не згоден:/ });
  await agree.nth(0).click();
  await disagree.nth(1).click();
  await agree.nth(2).click();
  await agree.nth(3).click();
  await page
    .getByLabel(/^Коментар:/)
    .first()
    .fill('Не підтверджую: на знімку складка шкіри, не патологія');
  const conclusion = page.getByLabel('Висновок лікаря');
  await conclusion.fill(`${await conclusion.inputValue()}\nКонтрольний знімок через 24 год.`);
  await waitSaved(page);
  // права панель — з початку: сортування, динаміка, стани з оцінками й коментарем
  await page.getByRole('complementary', { name: 'Результати' }).evaluate((el) => el.scrollTo(0, 0));
  await shot('study_review');

  await page.getByRole('button', { name: 'Підтвердити висновок' }).click();
  await expect(page.getByText(/Підтверджено лікарем/)).toBeVisible();
  await page
    .getByRole('complementary', { name: 'Результати' })
    .evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await shot('study_confirmed');
  await page.getByRole('button', { name: 'Експорт PDF' }).click();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /З тепловою картою/ }).click(),
  ]);
  await download.saveAs(testInfo.outputPath('phase2_report.pdf'));
  await download.saveAs(join(ROOT, 'e2e', 'test-results', 'phase2_report.pdf'));

  // другий лікар відкрив інше дослідження -> у списку «В роботі · e2e-doctor2»; підтверджене — «Переглянуто»
  const ctx2 = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    locale: 'uk-UA',
    colorScheme: 'dark',
  });
  const page2 = await ctx2.newPage();
  await login(page2, creds.doctor2);
  const id2 = await openFirstNewStudy(page2);
  expect(id2).not.toBe(id);
  await page.goto('/');
  await expect(page.getByText(`В роботі · ${creds.doctor2.login}`)).toBeVisible();
  await expect(page.locator('[data-status="reviewed"]').first()).toBeAttached();
  await page.screenshot({ path: join(IMG, 'phase2_worklist.png'), fullPage: true });
  await ctx2.close();

  const ctx3 = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    locale: 'uk-UA',
    colorScheme: 'dark',
  });
  const page3 = await ctx3.newPage();
  await login(page3, creds.technician);
  await expect(page3.locator('tbody tr').first()).toBeVisible();
  await page3.screenshot({ path: join(IMG, 'phase2_worklist_technician.png') });
  await ctx3.close();
});
