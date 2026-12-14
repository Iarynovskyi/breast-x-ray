# Браузерні тести (Playwright)

Працюють на запущеному `docker compose`.

| Файл | Що перевіряє |
|---|---|
| `doctor-flow.spec.ts` | шлях лікаря: список, оцінки, автозбереження, підтвердження, PDF |
| `pdf-confirm.spec.ts` | PDF-звіт системи, звичайний PDF, збереження перед підтвердженням |
| `roles-security.spec.ts` | доступ за ролями, захист сторінок, API і OHIF |
| `timeout.spec.ts` | тайм-аут сесії |
| `uploads.spec.ts` | завантаження, `/m`, серія MediScan AI в Orthanc |
| `retake.spec.ts`, `mobile-layout.spec.ts` | повторний знімок, верстка на телефоні |
| `stats-admin.spec.ts` | статистика, адміністрування, «Про систему» |
| `i18n.spec.ts` | англійська й українська |
| `model-down.spec.ts` | робота без сервісу моделі |
| `demo.spec.ts` | сценарій демо |
| `*-shots.spec.ts` | скріншоти в `screenshots/`, окремий проєкт `shots` |

`global-setup.ts` створює тестових користувачів з випадковими паролями, після прогону вони вимикаються
(`E2E_KEEP_ACCOUNTS=1` лишає їх).

## Запуск

```bash
pnpm --filter @mediscan/e2e browser:install
docker compose up -d
pnpm --filter @mediscan/e2e test
pnpm --filter @mediscan/e2e shots
```

Для тесту тайм-ауту потрібна коротка сесія:

```bash
docker compose --env-file .env --env-file e2e/session-short.env up -d api
pnpm --filter @mediscan/e2e test timeout
docker compose up -d api
```

| Змінна | Для чого |
|---|---|
| `E2E_BASE_URL`, `E2E_OHIF_URL` | адреси стеку, наприклад `https://localhost:8080` |
| `E2E_IGNORE_HTTPS_ERRORS=1` | сертифікат, якому браузер не довіряє |
| `E2E_BROWSER_CHANNEL` | встановлений браузер замість Chromium |
| `E2E_NIH_DIR` | тека NIH для симулятора |
| `E2E_SHOTS_STUDY` | дослідження для скріншотів |
