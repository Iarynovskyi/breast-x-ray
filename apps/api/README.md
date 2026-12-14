# MediScan API

NestJS. Забирає дослідження з Orthanc, ставить їх на аналіз, зберігає результати й віддає робочий список, картку, PDF і
журнал. Swagger: `/api/docs`.

## Потік

1. `orthanc/orthanc.poller.ts` кожні 2 с читає `/changes` Orthanc. Курсор зберігається в БД.
2. `studies/ingest.service.ts` створює пацієнта (псевдонім) і дослідження, надсилає SSE `study.received`.
3. Після `StableStudy` дослідження йде в чергу BullMQ `analysis`.
4. `analysis/analysis.processor.ts` вибирає фронтальну проєкцію, викликає `POST /v1/analyze-dicom`, зберігає `Analysis` і ризик.
   Збої повторюються до 3 разів, відмова через вхідний файл не повторюється.
5. Ручне завантаження (`uploads/`): JPEG / PNG загортається в DICOM без EXIF, потрапляє в Orthanc і проходить той самий шлях.
6. Якщо до проаналізованого дослідження надходить краща проєкція, аналіз повторюється. Після підтвердження лікарем у картці
   з'являється лише позначка.
7. Результати (`results/`) повертаються в Orthanc / PACS новою серією «MediScan AI»: DICOM SR для систем і Secondary Capture з
   тепловою картою для людини. Прийом ці серії пропускає.

## Модулі

| Шлях | Що робить |
|---|---|
| `config/` | змінні середовища й валідація (zod) |
| `common/levels.ts` | правило рівнів: «ймовірно» від 0.5, «можливо» від порогу стану |
| `common/hierarchy.ts` | загальні ознаки, які пояснює конкретна причина |
| `common/model-quality.ts` | позначка «низька точність моделі» |
| `analysis/risk.ts` | ризик і порядок сортування |
| `summary/` | шаблон висновку, тексти в JSON |
| `dynamics/` | порівняння з попереднім знімком |
| `report/` | PDF і речення моделі, що суперечать класифікації |
| `orthanc/frontal.ts` | вибір серії для аналізу |
| `auth/`, `users/`, `audit/` | сесії, ролі, користувачі, журнал дій |
| `reviews/` | рецензія лікаря і блокування «В роботі» |
| `uploads/`, `results/` | завантаження і результати в PACS |
| `demo/` | порівняння з мітками NIH |
| `i18n/messages.ts` | тексти для PDF, SR і CSV |
| `cli/` | користувачі й налаштування БД |

Якщо змінюється правило рівнів, збільште `LEVEL_RULE_VERSION` в `analysis/levels.backfill.ts`: api перерахує збережений ризик
при старті.

## REST

| Метод | Шлях | Що повертає |
|---|---|---|
| POST | `/api/auth/login` · `logout` · `heartbeat` · `password` | вхід, вихід, активність, зміна пароля |
| GET | `/api/auth/me` · `/api/auth/check?role=` | профіль і CSRF-токен · перевірка для nginx |
| GET | `/api/studies` · `/api/studies/summary` | робочий список · лічильники |
| GET | `/api/studies/:id` | картка дослідження |
| GET | `/api/studies/:id/image` · `heatmap?class=` | PNG знімка · маска Grad-CAM |
| GET | `/api/studies/:id/ohif-url` | посилання на OHIF |
| POST · DELETE | `/api/studies/:id/lock` | «В роботі» |
| GET · PUT | `/api/studies/:id/review` | стан рецензії · автозбереження |
| POST | `/api/studies/:id/review/confirm` · `unconfirm` | підтвердити · скасувати з причиною |
| GET | `/api/studies/:id/report.pdf` | PDF підтвердженого дослідження |
| GET | `/api/studies/:id/system-report.pdf` | PDF-звіт системи до підтвердження |
| POST · GET | `/api/uploads` | завантажити файли · свої завантаження |
| GET | `/api/patients?search=` | автодоповнення номера пацієнта |
| GET | `/api/stats` · `/api/stats/verdicts.csv` | статистика · CSV оцінок |
| GET · POST | `/api/users` | користувачі |
| GET | `/api/audit` | журнал дій |
| GET | `/api/events` | SSE |
| GET | `/api/health` · `/api/health/details` | стан без входу · деталі після входу |

Доступ ролей до кожного маршруту описано в `test/route-table.ts`.

## Ролі БД

api працює під `mediscan_app`: без прав власника, на `audit_log` лише `SELECT` і `INSERT`. Власник `mediscan_owner` виконує
міграції. Обидві ролі створює одноразовий сервіс `migrate` (`node dist/cli/db.js setup`) до старту api.

## Команди

```bash
pnpm --filter @mediscan/api dev
pnpm --filter @mediscan/api build
pnpm --filter @mediscan/api lint
pnpm --filter @mediscan/api test
pnpm --filter @mediscan/api test:e2e     # потрібні postgres і redis з compose
pnpm --filter @mediscan/api exec prisma migrate dev --name <назва>
pnpm --filter @mediscan/api user:create --login admin --role admin
```

Локально api читає кореневий `.env`, адреси сервісів за замовчуванням вказують на `localhost`.
