import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { credentials, ROOT } from '../stack';
import { login, openFirstNewStudy, waitSaved } from './helpers';

const IMG = join(ROOT, 'screenshots');

test('скріншоти: вхід, список, картка, PDF', async ({ page, browser }, testInfo) => {
  test.setTimeout(240_000);
  mkdirSync(IMG, { recursive: true });
  const creds = credentials();
  const shot = (name: string) => page.screenshot({ path: join(IMG, `${name}.png`) });

  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Увійти' })).toBeVisible();
  await page.getByLabel('Логін').fill(creds.doctor.login);
  await shot('login');

  await login(page, creds.doctor);
  const id = await openFirstNewStudy(page);
  await page.getByTestId('toggle-all-conditions').click();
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
  await page.getByRole('complementary', { name: 'Результати' }).evaluate((el) => el.scrollTo(0, 0));
  await shot('study_review');

  await page.getByRole('button', { name: 'Підтвердити висновок' }).click();
  await expect(page.getByText(/Підтверджено лікарем/)).toBeVisible();
  await page
    .getByRole('complementary', { name: 'Результати' })
    .evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await shot('study_confirmed');
  await page.getByRole('button', { name: 'Експорт PDF' }).click();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('pdf-uk').click()]);
  await download.saveAs(testInfo.outputPath('report.pdf'));
  await download.saveAs(join(ROOT, 'e2e', 'test-results', 'report.pdf'));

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
  await expect(page.getByText(`В роботі · ${creds.doctor2.login}`).first()).toBeVisible();
  await expect(page.locator('[data-status="reviewed"]').first()).toBeAttached();
  await page.screenshot({ path: join(IMG, 'worklist.png'), fullPage: true });
  await ctx2.close();

  const ctx3 = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    locale: 'uk-UA',
    colorScheme: 'dark',
  });
  const page3 = await ctx3.newPage();
  await login(page3, creds.technician);
  await page3.goto('/');
  await expect(page3.locator('tbody tr').first()).toBeVisible();
  await page3.screenshot({ path: join(IMG, 'worklist_technician.png') });
  await ctx3.close();
});
