import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { credentials } from '../stack';
import { login } from './helpers';

/**
 * Фаза 4 у справжньому браузері: статистика (числа = API за той самий період, графік, CSV), адміністрування
 * (модель, пороги з поясненнями, підключення, користувачі з тимчасовим паролем, журнал з фільтром і CSV),
 * «Про систему», доступ за ролями.
 */
test.describe.configure({ mode: 'serial' });

test('статистика: числа з БД за період, графік, згода по станах; CSV — лише адміністратору', async ({
  page,
  browser,
}, info) => {
  const creds = credentials();
  await login(page, creds.doctor);
  await page.getByRole('link', { name: 'Статистика' }).click();
  await expect(page.getByRole('heading', { name: 'Статистика' })).toBeVisible();
  await page.getByRole('button', { name: '30 днів' }).click();
  // той самий період, що на сторінці (дні в поясі лікарні; контекст браузера — Europe/Kyiv)
  const to = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
  const f = new Date(`${to}T12:00:00Z`);
  f.setUTCDate(f.getUTCDate() - 29);
  const from = f.toISOString().slice(0, 10);
  const s = (await (await page.request.get(`/api/stats?from=${from}&to=${to}`)).json()) as {
    studies: { total: number; dicom: number; manual: number };
    agreement: { total: number };
    byClass: unknown[];
  };
  await expect(page.getByTestId('kpi-Досліджень')).toHaveText(
    new Intl.NumberFormat('uk-UA').format(s.studies.total),
  );
  await expect(
    page.getByText(`з них з апарата ${s.studies.dicom}, вручну ${s.studies.manual}`),
  ).toBeVisible();
  // графік надходжень (recharts) і згода по станах
  await expect(
    page.getByRole('region', { name: 'Надходження за днями і ризиком' }).locator('svg.recharts-surface'),
  ).toBeVisible();
  await expect(page.getByTestId('agree-row')).toHaveCount(s.byClass.length);
  await expect(page.getByRole('link', { name: 'Експорт CSV оцінок' })).toHaveCount(0);
  // лаборант статистики не бачить
  const tctx = await browser.newContext({ baseURL: info.project.use.baseURL, locale: 'uk-UA' });
  const tp = await tctx.newPage();
  await login(tp, creds.technician);
  await expect(tp.getByRole('link', { name: 'Статистика' })).toHaveCount(0);
  await tp.goto('/stats');
  await expect(tp.getByText('Недостатньо прав')).toBeVisible();
  await tctx.close();

  // адміністратор: CSV оцінок без PatientID / імен / текстів коментарів
  const actx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    locale: 'uk-UA',
    acceptDownloads: true,
  });
  const ap = await actx.newPage();
  await login(ap, creds.admin);
  await ap.goto('/stats');
  await ap.getByRole('button', { name: '30 днів' }).click();
  const [dl] = await Promise.all([
    ap.waitForEvent('download'),
    ap.getByRole('link', { name: 'Експорт CSV оцінок' }).click(),
  ]);
  const file = info.outputPath('verdicts.csv');
  await dl.saveAs(file);
  const csv = readFileSync(file, 'utf8').replace(/^﻿/, '');
  expect(csv.split('\r\n')[0]).toMatch(/^study_number,class,class_uk,model_level,probability/);
  expect(csv).not.toMatch(/П-\d{4}|PatientID|e2e: не підтверджую/);
  await actx.close();
});

test('адміністрування: модель і пороги, підключення, користувачі (пароль один раз), журнал з фільтром і CSV', async ({
  page,
}, info) => {
  const creds = credentials();
  await login(page, creds.admin);
  await page.getByRole('link', { name: 'Адміністрування' }).click();
  await expect(page.getByRole('heading', { name: 'Адміністрування' })).toBeVisible();
  await expect(page.getByTestId('model-card')).toContainText('convnext_small');
  await expect(page.getByTestId('model-card')).toContainText('md5');
  await expect(page.getByTestId('target-0.98')).toContainText(/відкладає ~\d/);
  await expect(page.getByText(/AE MEDISCAN · порт 4242/)).toBeVisible();
  await expect(page.getByTestId('pacs-note')).toContainText('після перезапуску api');

  // зміна порогу -> журнал; повертаємо як було
  const before =
    (await page.getByTestId('method-spec90').getAttribute('aria-pressed')) === 'true' ? 'spec90' : 'f1';
  const other = before === 'spec90' ? 'f1' : 'spec90';
  await page.getByTestId(`method-${other}`).click();
  await expect(page.getByTestId('settings-saved')).toContainText('Діє на нові дослідження');
  await expect(page.getByTestId(`method-${other}`)).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId(`method-${before}`).click();
  await expect(page.getByTestId(`method-${before}`)).toHaveAttribute('aria-pressed', 'true');

  // новий користувач: тимчасовий пароль показується один раз
  const login2 = `e2e-tmp-${Date.now().toString(36)}`;
  await page.getByRole('button', { name: 'Додати' }).click();
  await page.getByLabel(/^Логін/).fill(login2);
  await page.getByRole('button', { name: 'Створити' }).click();
  await expect(page.getByTestId('temp-password')).toHaveText(/.{10,}/);
  await page.getByRole('button', { name: 'Готово' }).click();
  await expect(page.getByTestId('temp-password')).toHaveCount(0);
  const row = page.getByTestId('user-row').filter({ hasText: login2 });
  await expect(row).toContainText('зміна пароля');
  await row.getByRole('button', { name: `Дії: ${login2}` }).click();
  await page.getByText('Вимкнути', { exact: true }).click();
  await expect(row).toContainText('вимкнено');

  // журнал: фільтр за дією, CSV
  const audit = page.getByRole('region', { name: 'Журнал дій' });
  await audit.getByLabel('Дія').click();
  await page.getByRole('option', { name: 'змінено налаштування' }).click();
  await audit.getByRole('button', { name: 'Застосувати' }).click();
  await expect(audit.getByTestId('audit-row').first()).toContainText('змінено налаштування');
  await expect(audit.getByTestId('audit-row').first()).toContainText(creds.admin.login);
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    audit.getByRole('link', { name: 'Експорт CSV' }).click(),
  ]);
  const file = info.outputPath('audit.csv');
  await dl.saveAs(file);
  const csv = readFileSync(file, 'utf8').replace(/^﻿/, '').trim().split('\r\n');
  expect(csv[0]).toBe('id,at,login,action,object_type,object_id,details,ip');
  expect(csv.slice(1).every((l) => l.includes(',settings_changed,'))).toBe(true);
});

test('«Про систему» — з меню для будь-якої ролі; адміністрування — лише адміністратору', async ({ page }) => {
  const creds = credentials();
  await login(page, creds.technician);
  await page.getByRole('link', { name: 'Про систему' }).click();
  await expect(page.getByRole('heading', { name: 'Про систему' })).toBeVisible();
  await expect(page.getByTestId('about-model')).toContainText('convnext_small');
  await expect(page.getByText('MIMIC-CXR-JPG v2.1.0 (PhysioNet)')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Адміністрування' })).toHaveCount(0);
  await page.goto('/admin');
  await expect(page.getByText('Недостатньо прав')).toBeVisible();
});
