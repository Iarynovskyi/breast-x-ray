import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { ROOT } from '../stack';
import { login } from './helpers';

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
  test.skip(!u, 'немає .env.demo, спершу pnpm demo');
  const ctx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    locale: 'uk-UA',
    acceptDownloads: true,
  });
  const page = await ctx.newPage();
  await login(page, u!.doctor);
  const me = (await (await page.request.get('/api/auth/me')).json()) as {
    csrfToken: string;
    user: { locale: string };
  };
  const setLocale = (locale: string) =>
    page.request.patch('/api/auth/me', { headers: { 'X-CSRF-Token': me.csrfToken }, data: { locale } });
  if (me.user.locale !== 'en') {
    await setLocale('en');
    await page.evaluate(() => localStorage.setItem('ms-lang', 'en'));
    await page.reload();
  }
  try {
    await doctorScenario();
  } finally {
    if (me.user.locale !== 'en') await setLocale(me.user.locale);
    await ctx.close();
  }

  async function doctorScenario() {
    await expect(page.getByRole('heading', { name: 'Worklist' })).toBeVisible();
    await expect(page.locator('tbody tr')).not.toHaveCount(0);
    const row = page
      .locator('tbody tr')
      .filter({ has: page.locator('[data-status="done"]') })
      .first();
    await row.click();
    await expect(page.getByRole('region', { name: 'Conditions' })).toBeVisible();
    const id = page.url().split('/').pop()!;
    const agree = page.getByRole('button', { name: /^Agree:/ }).first();
    if ((await agree.getAttribute('aria-pressed')) !== 'true') await agree.click();
    await expect(agree).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Confirm conclusion' }).click();
    await expect(page.getByText(new RegExp(`Confirmed by physician ${u!.doctor.login}`))).toBeVisible();
    await page.getByRole('button', { name: 'Export PDF' }).click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('pdf-en').click()]);
    const file = info.outputPath('demo.pdf');
    await dl.saveAs(file);
    expect(readFileSync(file).subarray(0, 5).toString()).toBe('%PDF-');
    await page.getByRole('button', { name: 'Revoke confirmation' }).click();
    await page.getByLabel('Reason').fill('демо: повторний показ');
    await page.getByRole('dialog').getByRole('button', { name: 'Revoke confirmation' }).click();
    await expect(page.getByRole('button', { name: 'Confirm conclusion' })).toBeEnabled();
    await page
      .getByRole('link', { name: /Worklist/ })
      .first()
      .click();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  }

  const lab = await (
    await browser.newContext({ baseURL: info.project.use.baseURL, locale: 'uk-UA' })
  ).newPage();
  await login(lab, u!.lab);
  await lab.getByRole('link', { name: 'Upload' }).click();
  await expect(lab.getByRole('heading', { name: 'Image upload' })).toBeVisible();
  await expect(lab.getByTestId('qr-code').locator('svg')).toBeVisible();

  const adm = await (
    await browser.newContext({ baseURL: info.project.use.baseURL, locale: 'uk-UA' })
  ).newPage();
  await login(adm, u!.admin);
  await adm.getByRole('link', { name: 'Statistics' }).click();
  await expect(adm.getByTestId('kpi-studies')).not.toHaveText('0');
  await adm.getByRole('link', { name: 'Administration' }).click();
  await expect(adm.getByTestId('model-card')).toBeVisible();
});
