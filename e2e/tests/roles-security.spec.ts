import { expect, test } from '@playwright/test';

import { credentials } from '../stack';
import { login, OHIF_BASE } from './helpers';

test.describe('без входу', () => {
  test('сторінки, API і OHIF недоступні', async ({ page, request }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
    expect((await request.get('/api/studies')).status()).toBe(401);
    expect((await request.get('/api/events')).status()).toBe(401);
    expect(await (await request.get('/api/health')).json()).toEqual({ status: 'ok' });
    // OHIF і DICOMweb — переадресація на вхід (auth_request до api)
    const ohif = await request.get(`${OHIF_BASE}/ohif/`, { maxRedirects: 0 });
    expect(ohif.status()).toBe(302);
    expect(ohif.headers().location).toMatch(/\/login$/);
    expect((await request.get(`${OHIF_BASE}/dicom-web/studies`, { maxRedirects: 0 })).status()).toBe(302);
  });

  test('однакова помилка для невідомого логіна і неправильного пароля', async ({ page }) => {
    const creds = credentials();
    for (const [loginName, password] of [
      // щоразу інший невідомий логін: невдалі спроби рахуються на логін (5 за добу -> блокування на 15 хв)
      [`nobody-e2e-${Date.now().toString(36)}`, 'whatever-password'],
      [creds.doctor.login, 'wrong-password-123'],
    ]) {
      await page.goto('/login');
      await page.getByLabel('Логін').fill(loginName);
      await page.getByLabel('Пароль').fill(password);
      await page.getByRole('button', { name: 'Увійти' }).click();
      await expect(page.getByRole('alert')).toHaveText('Неправильний логін або пароль');
    }
  });
});

test('лаборант бачить статуси, але не результати моделі й висновки', async ({ page }) => {
  const creds = credentials();
  await login(page, creds.technician);
  // домашня сторінка лаборанта — завантаження (ручне тестування, п. 2); робочий список — лише статуси
  await expect(page).toHaveURL(/\/upload$/);
  await page.goto('/');
  await expect(page.getByText('лаборант')).toBeVisible();
  await expect(page.locator('tbody tr').first()).toBeVisible();
  await expect(page.locator('[data-status="done"]').first()).toContainText('Проаналізовано');
  await expect(page.getByRole('columnheader', { name: 'Ризик' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Основні знахідки моделі' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Першочергово/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Відкрити' })).toHaveCount(0);
  await expect(page.getByText('Результати моделі й висновки бачать лише лікарі.')).toBeVisible();
  await expect(page.getByRole('navigation').getByText('Статистика')).toHaveCount(0);

  const list = (await (await page.request.get('/api/studies')).json()) as {
    items: { id: string; risk: unknown; findings: unknown[]; triage: unknown }[];
  };
  expect(list.items.every((s) => s.risk === null && s.findings.length === 0 && s.triage === null)).toBe(true);
  const id = list.items[0].id;
  expect((await page.request.get(`/api/studies/${id}`)).status()).toBe(403);
  expect((await page.request.get(`/api/studies/${id}/image`)).status()).toBe(403);
  expect((await page.request.get(`${OHIF_BASE}/dicom-web/studies`, { maxRedirects: 0 })).status()).toBe(403);
  await page.goto(`/studies/${id}`);
  await expect(page.getByText('Недостатньо прав')).toBeVisible();
});

test('лікар відкриває OHIF через свою сесію; вихід закриває доступ', async ({ page }) => {
  const creds = credentials();
  await login(page, creds.doctor);
  expect(
    (await page.request.get(`${OHIF_BASE}/dicom-web/studies?limit=1`, { maxRedirects: 0 })).status(),
  ).toBe(200);
  await page.getByRole('button', { name: 'Вийти' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get('/api/studies')).status()).toBe(401);
  expect(
    (await page.request.get(`${OHIF_BASE}/dicom-web/studies?limit=1`, { maxRedirects: 0 })).status(),
  ).toBe(302);
});
