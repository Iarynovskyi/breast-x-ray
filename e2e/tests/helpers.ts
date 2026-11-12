import { expect, type Locator, type Page } from '@playwright/test';

import type { Account } from '../stack';

export const OHIF_BASE = process.env.E2E_OHIF_URL ?? 'http://localhost:8043';

/** Вхід через сторінку входу (як лікар за робочою станцією). */
export async function login(page: Page, who: Account): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Логін').fill(who.login);
  await page.getByLabel('Пароль').fill(who.password);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(who.login);
}

/** Перший рядок робочого списку зі статусом «Новий» (проаналізовано, не переглянуто, не «В роботі»). */
export function firstNewRow(page: Page): Locator {
  return page
    .locator('tbody tr')
    .filter({ has: page.locator('[data-status="done"]') })
    .first();
}

export async function openFirstNewStudy(page: Page): Promise<string> {
  await page.goto('/');
  const row = firstNewRow(page);
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(/\/studies\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('region', { name: 'Стани' })).toBeVisible();
  return page.url().split('/').pop()!;
}

export async function waitSaved(page: Page): Promise<void> {
  await expect(page.getByTestId('save-state')).toHaveText(/Чернетку збережено о \d{2}:\d{2}/);
}

/** Немає незбережених змін: автозбереження завершилось (або нічого не змінювали). */
export async function waitIdle(page: Page): Promise<void> {
  await expect(page.getByTestId('save-state')).not.toHaveText(/Зберігаю|Є незбережені|Збереження/i);
  await page.waitForTimeout(100);
}
