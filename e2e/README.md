# Браузерні e2e (`e2e/`, Playwright)

Сценарії в справжньому Chromium на запущеному `docker compose` (web, api, viewer, Orthanc, модель):

| Файл | Що перевіряє |
|---|---|
| `tests/doctor-flow.spec.ts` | вхід -> робочий список -> картка -> ✓ / ✗ з коментарем -> висновок (автозбереження, перезавантаження сторінки) -> підтвердження -> PDF; другий лікар бачить «В роботі»; наприкінці підтвердження скасовується з причиною |
| `tests/roles-security.spec.ts` | без входу недоступні сторінки, API, SSE і OHIF; однакова помилка входу; лаборант не бачить результатів (UI і API); OHIF — через сесію лікаря, після виходу закритий |
| `tests/timeout.spec.ts` | попередження перед тайм-аутом і вихід на сторінку входу (потрібна скорочена сесія) |
| `tests/phase3.spec.ts` | фаза 3: лаборант завантажує JPEG з EXIF -> стан і якість, свій знімок, в Orthanc — Secondary Capture без EXIF, картка закрита; лікар бачить дослідження «Вручну»; мобільна емуляція `/m` (вхід -> фото з файлу -> поворот -> обрізання -> відправка, пропорції на сервері); лікар підтверджує -> серія MediScan AI (SR + SC) в Orthanc, статус не змінюється |
| `tests/shots.spec.ts` | скріншоти звіту фази 2 (`docs/reports/img/phase2_*.png`), проєкт `shots` |
| `tests/phase3-shots.spec.ts` | скріншоти звіту фази 3 (`phase3_*.png`): завантаження з QR, перегляд знімка лаборантом, `/m`, OHIF з MediScan AI, позначка нових знімків |

`global-setup.ts` створює тестових користувачів (`e2e-doctor`, `e2e-doctor2`, `e2e-technician`) через CLI в контейнері
`api` з **випадковими паролями на кожен прогін** (зберігаються лише в `test-results/`, не в git). Якщо в робочому
списку менше двох непереглянутих досліджень, надсилає 3 знімки NIH симулятором. Після прогону облікові записи
вимикаються (`E2E_KEEP_ACCOUNTS=1` — лишити).

## Запуск

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = "D:\tools\cache\ms-playwright"   # куди ставити браузер (на C: мало місця)
pnpm --filter @mediscan/e2e browser:install                      # один раз: Chromium
docker compose up -d
pnpm --filter @mediscan/e2e test
```

`pnpm --filter @mediscan/e2e test` запускає лише проєкт `e2e` (скріншоти звітів не перезаписуються). Скріншоти:
`pnpm --filter @mediscan/e2e shots` (усі) або `shots:phase3`. Для сторінки завантаження з QR api запускався з
`PUBLIC_URL=https://192.168.1.20:8080` (як у мережі лікарні); `E2E_SHOTS_STUDY=<id>` — перезняти лише картку / OHIF.

Тест тайм-ауту з типовими 30 хв пропускається. Щоб його виконати, перезапустіть `api` зі скороченою сесією (1 хв,
попередження за 20 с), а після тестів поверніть звичайну:

```powershell
docker compose --env-file .env --env-file e2e/session-short.env up -d api
pnpm --filter @mediscan/e2e test
docker compose up -d api
```

По HTTPS (сертифікат у `infra/tls/`, якому Chromium не довіряє):
`$env:E2E_BASE_URL="https://localhost:8080"; $env:E2E_OHIF_URL="https://localhost:8043"; $env:E2E_IGNORE_HTTPS_ERRORS="1"`.

Інші змінні: `E2E_NIH_DIR` — тека NIH для симулятора.
