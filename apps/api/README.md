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

## REST

| Метод | Шлях | Що повертає |
|---|---|---|
| GET | `/api/studies?queue=main\|unreliable&risk=high\|mid\|low&hideReviewed=&search=&page=&pageSize=` | робочий список |
| GET | `/api/studies/summary` | лічильники: черги, ризики, в обробці, помилки, за 24 год |
| GET | `/api/studies/:id` | аналіз (з ViewPosition), висновок UA, текст моделі EN по реченнях + позначені суперечливі, вирізані речення, попередній знімок, динаміка |
| GET | `/api/studies/:id/image` | PNG: 8-бітне зображення, яке бачить модель (кеш, ETag) |
| GET | `/api/studies/:id/heatmap?class=<0..13>` | сіра маска Grad-CAM у розмірі `image` (кеш, ETag) |
| GET | `/api/studies/:id/ohif-url` | посилання на OHIF |
| GET | `/api/events` | SSE: `study.received`, `study.analyzed`, `study.failed`, `ping` |
| GET | `/api/health` | БД, Redis (черга), Orthanc, модель; 503, якщо щось недоступне |

Сортування списку: нові / в обробці -> першочергово -> переглянути (і помилки) -> можна відкласти; далі за часом.
`hideReviewed` приймається, але поки нічого не відсіює: рецензій до фази 2 немає.

## Змінні середовища

Повний перелік — `src/config/config.ts`. Основні: `DATABASE_URL`, `REDIS_URL`, `ORTHANC_URL`, `ORTHANC_USER`,
`ORTHANC_PASSWORD`, `INFERENCE_URL`, `PATIENT_ID_SECRET`, `OHIF_PUBLIC_URL`.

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
```

e2e створює окрему БД `mediscan_test` і використовує Redis db 15 з префіксом черги `mediscan-e2e`. Робочі дані
вони не чіпають.
