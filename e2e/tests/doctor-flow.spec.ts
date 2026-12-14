import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { credentials } from '../stack';
import { login, openFirstNewStudy, waitIdle, waitSaved } from './helpers';

test('вхід -> список -> картка -> оцінки -> підтвердження -> PDF', async ({ page, browser }, testInfo) => {
  const creds = credentials();
  await login(page, creds.doctor);
  await expect(page.getByRole('heading', { name: 'Робочий список' })).toBeVisible();
  await expect(page.getByText('Медіана до перегляду (першочергові)')).toBeVisible();
  await expect(page.getByText('Не є медичним виробом. Рішення приймає лікар.')).toBeVisible();

  const id = await openFirstNewStudy(page);

  const ctx2 = await browser.newContext({ baseURL: testInfo.project.use.baseURL, locale: 'uk-UA' });
  const page2 = await ctx2.newPage();
  await login(page2, creds.doctor2);
  await expect(page2.getByText(`В роботі · ${creds.doctor.login}`).first()).toBeVisible();
  await page2.goto(`/studies/${id}`);
  await expect(page2.getByTestId('lock-banner')).toContainText(`В роботі · ${creds.doctor.login}`);
  await expect(page2.getByRole('button', { name: 'Підтвердити висновок' })).toBeDisabled();
  await ctx2.close();

  await page.getByRole('button', { name: 'Показати всі 14 станів' }).click();
  const agree = page.getByRole('button', { name: /^Згоден:/ }).first();
  const disagree = page.getByRole('button', { name: /^Не згоден:/ }).nth(1);
  for (const b of [agree, disagree]) {
    if ((await b.getAttribute('aria-pressed')) === 'true') {
      await b.click();
      await expect(b).toHaveAttribute('aria-pressed', 'false');
    }
  }
  await waitIdle(page);
  const saving = page.waitForRequest(
    (r) => r.method() === 'PUT' && r.url().endsWith(`/api/studies/${id}/review`),
  );
  await agree.click();
  await saving;
  await disagree.click();
  await expect(agree).toHaveAttribute('aria-pressed', 'true');
  await expect(disagree).toHaveAttribute('aria-pressed', 'true');
  const comment = page.getByLabel(/^Коментар:/).first();
  await comment.fill(`e2e: не підтверджую, перевірено візуально (${Date.now().toString(36)})`);
  await waitSaved(page);

  const conclusion = page.getByLabel('Висновок лікаря');
  await expect(conclusion).not.toHaveValue('');
  const stamp = `E2E: висновок перевірено лікарем (${Date.now().toString(36)}).`;
  const base = (await conclusion.inputValue()).replace(/(\nE2E: висновок перевірено лікарем[^\n]*)+$/, '');
  await conclusion.fill(`${base}\n${stamp}`);
  await waitSaved(page);

  await page.reload();
  await expect(page.getByRole('button', { name: /^Згоден:/ }).first()).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByLabel('Висновок лікаря')).toHaveValue(new RegExp(stamp.replace(/[().]/g, '\\$&')));

  await page.getByRole('button', { name: 'Експорт PDF' }).click();
  await expect(page.getByTestId('system-pdf-label')).toBeVisible();
  await expect(page.getByTestId('pdf-uk')).toHaveCount(0);
  const [systemPdf] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('system-pdf-uk').click(),
  ]);
  expect(systemPdf.suggestedFilename()).toMatch(/^mediscan-\d{4}-system-[0-9a-f]{8}\.pdf$/);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Підтвердити висновок' }).click();
  await expect(
    page.getByText(new RegExp(`Підтверджено лікарем ${creds.doctor.login} о \\d{2}:\\d{2}`)),
  ).toBeVisible();
  await expect(page.getByLabel('Висновок лікаря')).toHaveAttribute('readonly', '');

  await page.getByRole('button', { name: 'Експорт PDF' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('pdf-uk').click()]);
  expect(download.suggestedFilename()).toMatch(/^mediscan-\d{4}-[0-9a-f]{8}\.pdf$/);
  const file = testInfo.outputPath('report.pdf');
  await download.saveAs(file);
  const pdf = readFileSync(file);
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.length).toBeGreaterThan(20_000);

  const { numberLabel } = (await (await page.request.get(`/api/studies/${id}`)).json()) as {
    numberLabel: string;
  };
  await page.goto('/');
  await page.getByLabel('Сховати переглянуті').uncheck();
  await page.getByRole('textbox', { name: 'Пошук' }).fill(numberLabel);
  const row = page.locator('tbody tr', { has: page.locator('[data-status="reviewed"]') }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText(numberLabel);

  await page.goto(`/studies/${id}`);
  await page.getByRole('button', { name: 'Скасувати підтвердження' }).click();
  await page.getByLabel('Причина').fill('e2e: повернути дослідження для наступного прогону');
  await page.getByRole('dialog').getByRole('button', { name: 'Скасувати підтвердження' }).click();
  await expect(page.getByRole('button', { name: 'Підтвердити висновок' })).toBeEnabled();
  await page
    .getByRole('link', { name: /Робочий список/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'Робочий список' })).toBeVisible();
  await expect
    .poll(
      async () =>
        ((await (await page.request.get(`/api/studies/${id}/review`)).json()) as { lock: unknown }).lock,
      {
        timeout: 10_000,
      },
    )
    .toBeNull();
});
