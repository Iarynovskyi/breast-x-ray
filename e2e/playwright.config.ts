import { defineConfig, devices } from '@playwright/test';

/**
 * Браузерні e2e на запущеному docker compose (http://localhost:8080 без сертифіката або PUBLIC_URL з HTTPS).
 * Перед тестами global-setup створює тестових користувачів (випадкові паролі, лише на час прогону) і, якщо треба,
 * надсилає знімки NIH симулятором. Після тестів облікові записи вимикаються.
 *
 *   pnpm --filter @mediscan/e2e test                 # усі сценарії
 *   pnpm --filter @mediscan/e2e shots                # скріншоти для звіту (docs/reports/img/phase2_*.png)
 *
 * Тест тайм-ауту потребує скороченої сесії: docker compose --env-file .env --env-file e2e/session-short.env up -d api
 */
export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    locale: 'uk-UA',
    timezoneId: 'Europe/Kyiv',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1',
    // E2E_BROWSER_CHANNEL=chrome — встановлений Google Chrome замість завантаженого Playwright Chromium
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
  },
  projects: [
    {
      name: 'e2e',
      testIgnore: /shots\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'shots',
      testMatch: /shots\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, colorScheme: 'dark' },
    },
  ],
});
