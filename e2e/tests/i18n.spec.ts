import { readFileSync } from 'node:fs';

import { expect, type Page, test } from '@playwright/test';

import { type Account, credentials } from '../stack';

test.use({ storageState: { cookies: [], origins: [] } });

const TEXT = {
  en: {
    login: 'Login',
    submit: 'Sign in',
    worklist: 'Worklist',
    disclaimer: 'Not a medical device. The physician makes the final decision.',
    conditions: 'Conditions',
    agree: /^Agree:/,
    conclusion: 'Physician’s conclusion',
    confirm: 'Confirm conclusion',
    exportPdf: 'Export PDF',
    unconfirm: 'Revoke confirmation',
    reason: 'Reason',
  },
  uk: {
    login: 'Логін',
    submit: 'Увійти',
    worklist: 'Робочий список',
    disclaimer: 'Не є медичним виробом. Рішення приймає лікар.',
    conditions: 'Стани',
    agree: /^Згоден:/,
    conclusion: 'Висновок лікаря',
    confirm: 'Підтвердити висновок',
    exportPdf: 'Експорт PDF',
    unconfirm: 'Скасувати підтвердження',
    reason: 'Причина',
  },
} as const;

async function signIn(page: Page, who: Account, lang: 'en' | 'uk') {
  await page.goto('/login');
  await page.getByTestId('language-switch').getByText('UK', { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  if (lang === 'en') {
    await page.getByTestId('language-switch').getByText('EN', { exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  }
  const x = TEXT[lang];
  await page.getByLabel(x.login, { exact: false }).fill(who.login);
  await page.locator('input[type="password"]').fill(who.password);
  await page.getByRole('button', { name: x.submit }).click();
  await expect(page.getByTestId('current-user')).toHaveText(who.login);
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
}

test('за замовчуванням англійська; перемикач на вході, без перезавантаження', async ({ page }) => {
  await page.goto('/login');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __same: boolean }).__same = true;
  });
  await page.getByTestId('language-switch').getByText('UK', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Увійти' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  expect(await page.evaluate(() => (window as unknown as { __same?: boolean }).__same)).toBe(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Увійти' })).toBeVisible();
});

for (const lang of ['en', 'uk'] as const) {
  test(`сценарій лікаря (${lang}): вхід -> список -> картка -> підтвердження -> PDF`, async ({
    page,
  }, testInfo) => {
    const x = TEXT[lang];
    const { doctor } = credentials();
    await signIn(page, doctor, lang);
    await expect(page.getByRole('heading', { name: x.worklist })).toBeVisible();
    await expect(page.getByText(x.disclaimer)).toBeVisible();
    const row = page
      .locator('tbody tr')
      .filter({ has: page.locator('[data-status="done"]') })
      .first();
    const patientCode = lang === 'en' ? /P-\d{4}/ : /П-\d{4}/;
    await expect(row).toContainText(patientCode);
    await row.click();
    await expect(page).toHaveURL(/\/studies\/[0-9a-f-]{36}$/);
    const id = page.url().split('/').pop()!;
    await expect(page.getByRole('heading', { level: 1 })).toContainText(patientCode);
    await expect(page.getByRole('region', { name: x.conditions })).toBeVisible();
    const agree = page.getByRole('button', { name: x.agree }).first();
    if ((await agree.getAttribute('aria-pressed')) !== 'true') await agree.click();
    await expect(page.getByLabel(x.conclusion)).not.toHaveValue('');
    await page.getByRole('button', { name: x.exportPdf }).click();
    await expect(page.getByTestId(`system-pdf-${lang}`)).toBeVisible();
    await expect(page.getByTestId(`pdf-${lang}`)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: x.confirm }).click();
    await expect(page.getByRole('button', { name: x.exportPdf })).toBeEnabled();

    await page.getByRole('button', { name: x.exportPdf }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId(`pdf-${lang}`).click(),
    ]);
    expect(new URL(download.url()).searchParams.get('lang')).toBe(lang);
    const file = testInfo.outputPath(`report-${lang}.pdf`);
    await download.saveAs(file);
    expect(readFileSync(file).subarray(0, 5).toString()).toBe('%PDF-');

    await page.getByRole('button', { name: x.unconfirm }).click();
    await page.getByLabel(x.reason).fill('e2e: i18n scenario cleanup');
    await page.getByRole('dialog').getByRole('button', { name: x.unconfirm }).click();
    await expect(page.getByRole('button', { name: x.confirm })).toBeEnabled();
    await page
      .getByRole('link', { name: new RegExp(x.worklist) })
      .first()
      .click();
    await expect
      .poll(
        async () =>
          ((await (await page.request.get(`/api/studies/${id}/review`)).json()) as { lock: unknown }).lock,
      )
      .toBeNull();
  });
}

test('перемикач у меню: без перезавантаження, зберігається в профіль', async ({ page }) => {
  const { doctor2 } = credentials();
  await signIn(page, doctor2, 'en');
  await expect(page.getByRole('heading', { name: 'Worklist' })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __same: boolean }).__same = true;
  });
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().endsWith('/api/auth/me') && r.ok(),
  );
  await page.getByTestId('user-menu-button').click();
  await page.getByTestId('user-menu').getByTestId('language-switch').getByText('UK', { exact: true }).click();
  await saved;
  await expect(page.getByRole('heading', { name: 'Робочий список' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __same?: boolean }).__same)).toBe(true);
  const me = (await (await page.request.get('/api/auth/me')).json()) as { user: { locale: string } };
  expect(me.user.locale).toBe('uk');
});

test.describe('/m англійською', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('без горизонтальної прокрутки; кнопки не обрізані; «Sign out» доступний', async ({ page }) => {
    const { technician } = credentials();
    await page.goto('/login?next=%2Fm');
    await page.getByLabel('Login', { exact: false }).fill(technician.login);
    await page.locator('input[type="password"]').fill(technician.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/m$/);
    await expect(page.locator('html')).toHaveAttribute('lang', /en|uk/);
    if ((await page.locator('html').getAttribute('lang')) === 'uk') {
      await page.getByTestId('language-switch').getByText('EN', { exact: true }).click();
    }
    const out = page.getByRole('button', { name: 'Sign out' });
    await expect(out).toBeVisible();
    const m = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      clipped: [...document.querySelectorAll('button')].filter((b) => {
        const label = b.querySelector<HTMLElement>('.mantine-Button-label') ?? b;
        return label.scrollWidth > label.clientWidth + 1;
      }).length,
    }));
    expect(m.sw).toBeLessThanOrEqual(m.cw);
    expect(m.clipped).toBe(0);
    const [a, b] = await Promise.all([out.boundingBox(), page.getByTestId('language-switch').boundingBox()]);
    expect(a!.x >= b!.x + b!.width || b!.x >= a!.x + a!.width || a!.y >= b!.y + b!.height).toBe(true);
    await page.getByTestId('language-switch').getByText('UK', { exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  });
});
