# Тестування MediScan

## 1. Набори

| Набір | Що перевіряє |
|---|---|
| api, unit (jest) | правила рівнів і ризику, ієрархія станів, шаблон висновку, динаміка, суперечливі речення, псевдонім пацієнта, пошук, статистика, PACS |
| api, e2e (jest, PostgreSQL і Redis, моки Orthanc і моделі) | конвеєр аналізу, вхід і сесії, CSRF, таблиця «роль × маршрут», журнал дій, рецензія, PDF, завантаження, результати в PACS, адміністрування |
| web (vitest, Testing Library) | сторінки й компоненти, автозбереження разом із подіями SSE, завантаження, телефон, статистика, адміністрування |
| сервіс моделі (pytest) | паритет з еталонами, DICOM -> зображення, захист входу, HTTP-контракт, DICOM SR і Secondary Capture |
| симулятор (pytest) | збирання DICOM з PNG, вибір пацієнтів, C-STORE |
| Playwright | повні сценарії в браузері на запущеному стеку |

## 2. Запуск

```bash
pnpm --filter @mediscan/api test
docker compose up -d postgres redis
pnpm --filter @mediscan/api test:e2e
pnpm --filter @mediscan/web test
pnpm lint
pnpm format:check
docker compose up -d
pnpm --filter @mediscan/e2e test
```

```bash
cd services/inference && python -m pytest && ruff check .
cd tools/simulator && python -m pytest
```

api e2e створюють окрему БД `mediscan_test` і не чіпають робочих даних. Без `GOLDEN_DIR` тести паритету пропускаються, бо
еталони MIMIC не поширюються.

## 3. Що не покрито автоматично

- Справжній телефон: є лише емуляція в Chromium.
- Справжній зовнішній PACS.
- Доступ по HTTPS з іншої машини в мережі лікарні.
- Якість моделі (AUROC): вона оцінюється в дослідницькому репозиторії.
