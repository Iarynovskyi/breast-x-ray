import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { credentials } from '../stack';
import { login, openFirstNewStudy, waitIdle, waitSaved } from './helpers';

/**
 * Основний сценарій лікаря: вхід -> робочий список -> картка -> оцінки ✓ / ✗ з коментарем -> висновок ->
 * підтвердження -> PDF. Другий лікар паралельно бачить «В роботі». Наприкінці підтвердження скасовується з причиною,
 * щоб тест можна було повторювати на тих самих даних.
 */
test('вхід -> список -> картка -> оцінки -> підтвердження -> PDF', async ({ page, browser }, testInfo) => {
  const creds = credentials();
  await login(page, creds.doctor);
  await expect(page.getByRole('heading', { name: 'Робочий список' })).toBeVisible();
  await expect(page.getByText('Медіана до перегляду (першочергові)')).toBeVisible();
  await expect(page.getByText('Не є медичним виробом. Рішення приймає лікар.')).toBeVisible();

  const id = await openFirstNewStudy(page);

  // другий лікар бачить «В роботі · e2e-doctor» у списку і в картці, редагування для нього закрите
  const ctx2 = await browser.newContext({ baseURL: testInfo.project.use.baseURL, locale: 'uk-UA' });
  const page2 = await ctx2.newPage();
  await login(page2, creds.doctor2);
  await expect(page2.getByText(`В роботі · ${creds.doctor.login}`).first()).toBeVisible();
  await page2.goto(`/studies/${id}`);
  await expect(page2.getByTestId('lock-banner')).toContainText(`В роботі · ${creds.doctor.login}`);
  await expect(page2.getByRole('button', { name: 'Підтвердити висновок' })).toBeDisabled();
  await ctx2.close();

  // оцінки: ✓ першому стану, ✗ другому з коментарем. Дослідження могло лишитися з чернеткою попереднього прогону —
  // спершу знімаємо наявні оцінки (кнопки — перемикачі), щоб сценарій щоразу був однаковий
  const agree = page.getByRole('button', { name: /^Згоден:/ }).first();
  const disagree = page.getByRole('button', { name: /^Не згоден:/ }).nth(1);
  for (const b of [agree, disagree]) {
    if ((await b.getAttribute('aria-pressed')) === 'true') {
      await b.click();
      await expect(b).toHaveAttribute('aria-pressed', 'false');
    }
  }
  await waitIdle(page);
  // гонка з фази 3: друга оцінка — саме тоді, коли автозбереження першої вже «в дорозі»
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
  // рядок з міткою прогону: текст точно зміниться (інакше автозбереження нічого не надсилає)
  const stamp = `E2E: висновок перевірено лікарем (${Date.now().toString(36)}).`;
  const base = (await conclusion.inputValue()).replace(/(\nE2E: висновок перевірено лікарем[^\n]*)+$/, '');
  await conclusion.fill(`${base}\n${stamp}`);
  await waitSaved(page);

  // чернетка збережена на сервері: після перезавантаження сторінки все на місці
  await page.reload();
  await expect(page.getByRole('button', { name: /^Згоден:/ }).first()).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByLabel('Висновок лікаря')).toHaveValue(new RegExp(stamp.replace(/[().]/g, '\\$&')));

  await expect(page.getByRole('button', { name: 'Експорт PDF' })).toBeDisabled();
  await page.getByRole('button', { name: 'Підтвердити висновок' }).click();
  await expect(
    page.getByText(new RegExp(`Підтверджено лікарем ${creds.doctor.login} о \\d{2}:\\d{2}`)),
  ).toBeVisible();
  await expect(page.getByLabel('Висновок лікаря')).toHaveAttribute('readonly', '');

  // PDF: лише після підтвердження
  await page.getByRole('button', { name: 'Експорт PDF' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page
      .getByRole('menuitem', { name: /З тепловою картою|Без теплової карти/ })
      .first()
      .click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^mediscan-\d{4}-[0-9a-f]{8}\.pdf$/);
  const file = testInfo.outputPath('report.pdf');
  await download.saveAs(file);
  const pdf = readFileSync(file);
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.length).toBeGreaterThan(20_000);

  // у списку — «Переглянуто»
  // переглянуті сортуються в кінець і при багатьох дослідженнях не на першій сторінці — шукаємо саме це за номером
  const { numberLabel } = (await (await page.request.get(`/api/studies/${id}`)).json()) as {
    numberLabel: string;
  };
  await page.goto('/');
  await page.getByLabel('Сховати переглянуті').uncheck();
  await page.getByRole('textbox', { name: 'Пошук' }).fill(numberLabel);
  const row = page.locator('tbody tr', { has: page.locator('[data-status="reviewed"]') }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText(numberLabel);

  // прибирання: скасувати підтвердження з причиною (запис у журналі)
  await page.goto(`/studies/${id}`);
  await page.getByRole('button', { name: 'Скасувати підтвердження' }).click();
  await page.getByLabel('Причина').fill('e2e: повернути дослідження для наступного прогону');
  await page.getByRole('dialog').getByRole('button', { name: 'Скасувати підтвердження' }).click();
  await expect(page.getByRole('button', { name: 'Підтвердити висновок' })).toBeEnabled();
  // звільнити «В роботі» (закриття картки всередині застосунку), щоб дослідження було вільне для наступного прогону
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
