# MediScan API (`apps/api`, NestJS)

Отримує нові дослідження з Orthanc, ставить їх на аналіз у сервіс моделі, зберігає результати й віддає робочий
список і картки дослідження (REST + SSE). Swagger — `/api/docs`.

## Потік

1. `orthanc/orthanc.poller.ts` — кожні 2 с читає `/changes` Orthanc. Курсор (останній Seq) зберігається в БД
   (`orthanc_cursor`), тож після рестарту нічого не губиться й не задвоюється.
2. `NewStudy` -> `studies/ingest.service.ts`:
   - пацієнт (псевдонім: `П-0001` + HMAC від PatientID);
   - дослідження (`№0001`, статус `received`);
   - зв'язок з попереднім дослідженням пацієнта;
   - SSE `study.received`.
3. `StableStudy` -> черга BullMQ `analysis` (jobId = id дослідження).
4. `analysis/analysis.processor.ts`:
   - 1 воркер, 3 спроби з експоненційною паузою;
   - перша фронтальна інстанція -> `POST /v1/analyze-dicom`;
   - збереження `Analysis`, ризик, статус `done` / `unreliable` / `failed`;
   - SSE `study.analyzed` / `study.failed`.
   Відмова моделі через вхід (HTTP 4xx) і дослідження без рентгену не повторюються.

## Модулі й правила

| Файл | Що робить |
|---|---|
| `config/config.ts` | змінні середовища + валідація (zod), повідомлення українською |
| `patients/pseudonym.ts` | `HMAC-SHA256(PatientID, PATIENT_ID_SECRET)`; PatientID і ім'я не зберігаються |
| `analysis/risk.ts` | ризик для UI: першочергово / переглянути / можна відкласти (deferrable з патологією «ймовірно» -> «переглянути»); порядок сортування |
| `summary/summary.ts` + `templates.uk.json` | український висновок за шаблоном (тексти — у JSON) |
| `dynamics/dynamics.ts` | порівняння з попереднім аналізом: нове / посилилось / зменшилось / без змін (±0.15 — евристика); різні проєкції (AP/PA) -> попередження, серце й середостіння «не порівнюється» |
| `report/contradictions.ts` | речення тексту моделі EN, що заперечують стан з рівнем «ймовірно» (не видаляються — `reportEn.flaggedSentences`) |
| `orthanc/frontal.ts` | вибір серії для аналізу: PA > AP > невідома > бічна |
| `studies/image-cache.ts` | LRU-кеш PNG у пам'яті (`IMAGE_CACHE_MB`), на диск не пише |
| `auth/` | вхід (argon2id, блокування логіна), серверні сесії в Redis (`session.store.ts`), глобальний guard (сесія, CSRF, Origin, ролі), `/api/auth/*` |
| `users/` | користувачі для адміністратора (`/api/users`) і журнал дій (`/api/audit`) |
| `audit/audit.service.ts` | журнал дій: лише `record` і `query`, без оновлення / видалення (у БД — тригер) |
| `reviews/` | рецензія: «В роботі» (10 хв), оцінки по станах, висновок, підтвердження / скасування |
| `report/report-pdf.service.ts` | PDF (pdfmake + Inter з `inter-ui`, woff2 -> TTF у пам'яті); `pdf-images.ts` — зменшення знімка і накладання карти (pngjs) |
| `cli/users.ts` | CLI: `create`, `reset-password`, `disable`, `enable`, `list` |

## REST

| Метод | Шлях | Що повертає |
|---|---|---|
| POST | `/api/auth/login` | вхід (JSON); cookie `ms_session` + `csrfToken`; 401 — однакова помилка, 429 — блокування |
| POST | `/api/auth/logout` · `/api/auth/heartbeat` · `/api/auth/password` | вихід · активність (продовжує сесію) · зміна пароля |
| GET | `/api/auth/me` | користувач, ролі, `csrfToken`, строки сесії (не продовжує сесію) |
| GET | `/api/auth/check?role=doctor` | 204 / 401 / 403 для nginx `auth_request` (OHIF) |
| GET | `/api/studies?queue=main\|unreliable&risk=high\|mid\|low&hideReviewed=&search=&page=&pageSize=` | робочий список (лаборант — без ризику й знахідок, за часом) |
| GET | `/api/studies/summary` | лічильники: черги, непереглянуті за ризиком, медіана до перегляду, за 24 год |
| GET | `/api/studies/:id` | аналіз (з ViewPosition), висновок UA, текст моделі EN по реченнях + позначені суперечливі, вирізані речення, попередній знімок, динаміка |
| GET | `/api/studies/:id/image` | PNG: 8-бітне зображення, яке бачить модель (кеш, ETag) |
| GET | `/api/studies/:id/heatmap?class=<0..13>` | сіра маска Grad-CAM у розмірі `image` (кеш, ETag) |
| GET | `/api/studies/:id/ohif-url` | посилання на OHIF (у журнал: `ohif_opened`) |
| POST · DELETE | `/api/studies/:id/lock` | «В роботі»: `{mode: open \| renew \| takeover}` · звільнити своє |
| GET · PUT | `/api/studies/:id/review` | стан рецензії · автозбереження (оцінки, висновок) |
| POST | `/api/studies/:id/review/confirm` · `/unconfirm` | підтвердити (повторно — 409) · скасувати з причиною (автор 24 год або адмін-лікар) |
| GET | `/api/studies/:id/report.pdf?heatmap=<0..13>` | PDF підтвердженого дослідження |
| GET | `/api/events` | SSE: `study.received`, `study.analyzed`, `study.failed`, `study.updated`, `ping` |
| GET | `/api/health` · `/api/health/details` | без входу — лише `ok` / `degraded`; деталі — після входу |
| GET · POST | `/api/users`, `/api/users/:id/reset-password \| disable \| enable` | адміністратор |
| GET | `/api/audit?action=&login=&objectType=&objectId=&from=&to=&page=&pageSize=` | журнал дій (адміністратор) |

Доступ ролей до кожного маршруту — `test/route-table.ts` (один тест перевіряє всю таблицю).

Сортування списку: нові / в обробці -> першочергово -> переглянути (і помилки) -> можна відкласти -> переглянуті;
далі за часом. `hideReviewed=true` ховає підтверджені.

## Змінні середовища

Повний перелік — `src/config/config.ts`. Основні: `DATABASE_URL`, `REDIS_URL`, `ORTHANC_URL`, `ORTHANC_USER`,
`ORTHANC_PASSWORD`, `INFERENCE_URL`, `PATIENT_ID_SECRET`, `OHIF_PUBLIC_URL`, `PUBLIC_URL`, `SESSION_IDLE_MIN`,
`SESSION_ABSOLUTE_HOURS`, `SESSION_WARN_SEC`, `LOGIN_MAX_ATTEMPTS`, `LOGIN_LOCK_MIN`, `COOKIE_SECURE` (`auto`),
`TRUST_PROXY`, `FACILITY_NAME`, `PDF_PATIENT_DETAILS`.

Локально (`pnpm dev`) `api` читає кореневий `.env`. `DATABASE_URL` збирається з `POSTGRES_PASSWORD`, решта адрес
за замовчуванням — `localhost`-порти compose.

## Команди

```powershell
pnpm --filter @mediscan/api dev            # з автоперезапуском
pnpm --filter @mediscan/api build
pnpm --filter @mediscan/api test           # unit
pnpm --filter @mediscan/api test:e2e       # e2e: моки Orthanc і моделі + postgres / redis з compose
pnpm --filter @mediscan/api lint
pnpm --filter @mediscan/api exec prisma migrate dev --name <зміна>   # нова міграція
pnpm --filter @mediscan/api user:create --login admin --role admin   # CLI користувачів (після build)
```

e2e щоразу створює БД `mediscan_test` заново (журнал дій не можна очистити навіть у тестах — тригер) і
використовують Redis db 15 з окремими префіксами. Робочі дані вони не чіпають.
