# Тестування MediScan

Стан на 14.11.2026 (фаза 4 + виправлення після ручної перевірки і ручного тестування на macOS). Усі набори зелені; лінтери (eslint, tsc, ruff, prettier) — без зауважень.

## 1. Підсумок

| Набір | Що перевіряє | Кількість | Результат |
|---|---|---|---|
| api, unit (jest) | **правило рівнів** і ризик, «низька точність», мітки NIH, **пошук за номером**, шаблон висновку, динаміка, суперечливі речення, псевдонім пацієнта, UID / дата / тип файлу, вибір серії й серії MediScan, PDF-зображення, PACS, статистика (межі періоду, CSV) | 164 | 164 / 164 |
| api, e2e (jest + справжні PostgreSQL і Redis, моки Orthanc і моделі) | конвеєр Orthanc -> аналіз -> список / SSE; вхід, сесії, CSRF, ролі (таблиця «роль × маршрут» на кожен маршрут), блокування, журнал і роль БД; рецензія, PDF; завантаження, PACS у трьох режимах, без петлі, повторний аналіз; статистика, адміністрування, журнал; рівні за правилом api і перерахунок старих аналізів, «низька точність», мітки NIH, пошук | 104 у 8 наборах | 104 / 104 |
| сервіс моделі (pytest) | паритет з еталонами (без `GOLDEN_DIR` пропускається), DICOM -> зображення, захист входу, HTTP-контракт, пороги й ціль на запит, обгортання JPEG / PNG без EXIF, SR (розділи, позначка ШІ, без зайвих даних пацієнта), SC з тепловою картою | 72 | 68 пройшли, 4 пропущено (еталони MIMIC — лише локально) |
| симулятор (pytest) | DICOM з PNG, вибір пацієнтів, C-STORE, файл міток NIH (без даних пацієнта) | 20 | 20 / 20 |
| web (vitest + Testing Library) | сторінки й компоненти: вхід, сесія, список, картка, рецензія і **гонка SSE з автозбереженням**, завантаження, телефон, перегляд знімка, статистика, адміністрування, «Про систему», клавіатура переглядача, позначка «низька точність», панель «Мітки NIH (демо)» | 80 | 80 / 80 |
| Playwright (Chromium на запущеному compose) | сценарій лікаря до PDF, ролі й безпека, тайм-аут сесії, завантаження і `/m`, серія MediScan AI в Orthanc, статистика, адміністрування, сценарій демо | 13 | 13 / 13 |

Окремо:
- **Тест рецензії** (`doctor-flow`) — **20 прогонів поспіль** (`--repeat-each=20`) без жодного падіння. Гонка
  «друга оцінка, поки зберігається перша» відтворюється в кожному прогоні.
- **Тест тайм-ауту** — з `e2e/session-short.env` (сесія 1 хв).
- **Сценарій демо** — на стеку, піднятому «з нуля» (`pnpm demo`).

## 2. Як запускати

```bash
pnpm --filter @mediscan/api test                      # api unit
docker compose up -d postgres redis
pnpm --filter @mediscan/api test:e2e                  # api e2e (БД mediscan_test щоразу заново, api — під mediscan_app)
pnpm --filter @mediscan/web test                      # web
pnpm -r lint                                          # eslint + tsc
pnpm format:check                                     # prettier
```

```powershell
cd services/inference; .venv\Scripts\python -X utf8 -m pytest; .venv\Scripts\ruff check .
cd tools/simulator;    .venv\Scripts\python -m pytest
```

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = "D:\tools\cache\ms-playwright"
docker compose up -d
pnpm --filter @mediscan/e2e test                       # браузерні сценарії (проєкт e2e)
pnpm --filter @mediscan/e2e exec playwright test doctor-flow --project=e2e --repeat-each=20   # стабільність рецензії
docker compose --env-file .env --env-file e2e/session-short.env up -d api; pnpm --filter @mediscan/e2e exec playwright test timeout --project=e2e; docker compose up -d api
pnpm --filter @mediscan/e2e shots:phase4              # скріншоти звіту (перезаписують docs/reports/img/phase4_*.png)
```

## 3. Що свідомо не покрито автоматичними тестами

- **Справжній телефон** (камера, HTTPS у мережі лікарні) — лише емуляція Pixel 7 у Chromium.
- **Справжній зовнішній PACS:** C-STORE перевірено вручну, з другим екземпляром Orthanc у ролі PACS.
- **Безпека мережі** (HTTPS з іншої машини) перевірена на localhost з тестовим сертифікатом; перевірка на місці
  запланована.
- **Якість моделі** (AUROC) міряється в дослідницькому репозиторії. Тут — паритет інференсу з еталонами і поведінка
  сервісу.
