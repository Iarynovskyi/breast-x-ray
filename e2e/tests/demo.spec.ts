import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { ROOT } from '../stack';
import { login } from './helpers';

/**
 * Сценарій демо (після `pnpm demo`) від входу до PDF на демо-користувачах з .env.demo: лікар — список, картка,
 * оцінки, висновок, підтвердження, PDF; лаборант — сторінка завантаження; адміністратор — статистика й адмінка.
 * Без .env.demo пропускається. Наприкінці підтвердження скасовується, щоб сценарій можна було повторити.
 */
function demoUsers() {
  const file = process.env.E2E_DEMO_ENV ?? join(ROOT, '.env.demo');
  if (!existsSync(file)) return null;
  const env = Object.fromEntries(
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
  );
  return {
    doctor: { login: env.DEMO_DOCTOR_LOGIN || 'doctor', password: env.DEMO_DOCTOR_PASSWORD },
    lab: { login: env.DEMO_LAB_LOGIN || 'lab', password: env.DEMO_LAB_PASSWORD },
    admin: { login: env.DEMO_ADMIN_LOGIN || 'admin', password: env.DEMO_ADMIN_PASSWORD },
  };
}

test('демо: лікар від входу до PDF; лаборант і адміністратор бачать свої сторінки', async ({
  browser,
}, info) => {
  const u = demoUsers();
  test.skip(!u, 'немає .env.demo — спершу pnpm demo');
  const ctx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    locale: 'uk-UA',
    acceptDownloads: true,
  });
  const page = await ctx.newPage();
  await login(page, u!.doctor);
  await expect(page.getByRole('heading', { name: 'Робочий список' })).toBeVisible();
  // демо: 20 знімків NIH від симулятора
  await expect(page.locator('tbody tr')).not.toHaveCount(0);
  const row = page
    .locator('tbody tr')
    .filter({ has: page.locator('[data-status="done"]') })
    .first();
  await row.click();
  await expect(page.getByRole('region', { name: 'Стани' })).toBeVisible();
  const id = page.url().split('/').pop()!;
  const agree = page.getByRole('button', { name: /^Згоден:/ }).first();
  if ((await agree.getAttribute('aria-pressed')) !== 'true') await agree.click();
  await expect(agree).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Підтвердити висновок' }).click();
  await expect(page.getByText(new RegExp(`Підтверджено лікарем ${u!.doctor.login}`))).toBeVisible();
  await page.getByRole('button', { name: 'Експорт PDF' }).click();
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /Без теплової карти/ }).click(),
  ]);
  const file = info.outputPath('demo.pdf');
  await dl.saveAs(file);
  expect(readFileSync(file).subarray(0, 5).toString()).toBe('%PDF-');
  // повернути для наступного показу
  await page.getByRole('button', { name: 'Скасувати підтвердження' }).click();
  await page.getByLabel('Причина').fill('демо: повторний показ');
  await page.getByRole('dialog').getByRole('button', { name: 'Скасувати підтвердження' }).click();
  await expect(page.getByRole('button', { name: 'Підтвердити висновок' })).toBeEnabled();
  await page
    .getByRole('link', { name: /Робочий список/ })
    .first()
    .click();
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  await ctx.close();

  const lab = await (
    await browser.newContext({ baseURL: info.project.use.baseURL, locale: 'uk-UA' })
  ).newPage();
  await login(lab, u!.lab);
  await lab.getByRole('link', { name: 'Завантаження' }).click();
  await expect(lab.getByRole('heading', { name: 'Завантаження знімків' })).toBeVisible();
  await expect(lab.getByTestId('qr-code').locator('svg')).toBeVisible();

  const adm = await (
    await browser.newContext({ baseURL: info.project.use.baseURL, locale: 'uk-UA' })
  ).newPage();
  await login(adm, u!.admin);
  await adm.getByRole('link', { name: 'Статистика' }).click();
  await expect(adm.getByTestId('kpi-Досліджень')).not.toHaveText('0');
  await adm.getByRole('link', { name: 'Адміністрування' }).click();
  await expect(adm.getByTestId('model-card')).toBeVisible();
});
