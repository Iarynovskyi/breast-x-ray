import { expect, test } from '@playwright/test';

import { credentials } from '../stack';
import { login } from './helpers';

/**
 * Вихід після тайм-ауту неактивності. Потребує скороченої сесії (e2e/session-short.env: 1 хв, попередження за 20 с):
 *   docker compose --env-file .env --env-file e2e/session-short.env up -d api
 * Зі звичайними 30 хв тест пропускається.
 */
test('попередження перед тайм-аутом і вихід на сторінку входу', async ({ page }) => {
  const creds = credentials();
  await login(page, creds.doctor);
  const me = (await (await page.request.get('/api/auth/me')).json()) as {
    session: { idleTimeoutSec: number; warnSec: number };
  };
  test.skip(
    me.session.idleTimeoutSec > 180,
    `тайм-аут ${me.session.idleTimeoutSec} с — запустіть api з e2e/session-short.env`,
  );
  const idleMs = me.session.idleTimeoutSec * 1000;
  test.setTimeout(idleMs + 90_000);

  // жодних дій користувача: фонові оновлення списку сесію не продовжують
  await expect(page.getByText('Сесія скоро завершиться')).toBeVisible({ timeout: idleMs });
  await expect(page.getByTestId('session-countdown')).toBeVisible();
  await expect(page).toHaveURL(/\/login/, { timeout: me.session.warnSec * 1000 + 30_000 });
  await expect(page.getByText('Сесію завершено')).toBeVisible();
  expect((await page.request.get('/api/studies')).status()).toBe(401);
});
