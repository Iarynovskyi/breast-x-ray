# MediScan — ШІ-асистент для рентгенограм грудної клітки

Локальна (on-premise) система для лікарні: знімки з апарата (DICOM), завантажені вручну або сфотографовані телефоном,
автоматично аналізуються моделлю. Лікар бачить робочий список, відсортований за ризиком, і картку дослідження з
тепловою картою. По кожному стану він ставить «згоден / не згоден», редагує й підтверджує висновок, експортує PDF.
Результат повертається в PACS / OHIF. Є статистика, адміністрування і журнал усіх дій.

**Не є медичним виробом. Рішення приймає лікар.**

Специфікація — [docs/product/2026-11-11_product_spec.md](docs/product/2026-11-11_product_spec.md); звіти фаз —
[docs/reports/](docs/reports/). Документація для диплома — [docs/thesis/](docs/thesis/):
[архітектура](docs/thesis/architecture.md), [розгортання](docs/thesis/deployment.md),
[інструкція користувача](docs/thesis/user_guide.md), [тести](docs/thesis/testing.md).

## Демо однією командою

```bash
pnpm demo            # підняти стек, користувачі doctor / lab / admin, 20 знімків NIH симулятором (~1 хв аналізу)
pnpm demo --reset    # те саме з чистими даними (видаляє ВСІ дані стеку: БД, знімки Orthanc)
pnpm demo:check      # рівні моделі проти міток NIH по кожному дослідженню: влучання / пропуски / хибні тривоги
pnpm demo:pack --out D:/mediscan-demo   # ~200 знімків NIH (з повторними) + CSV — для перенесення на інший комп'ютер
```

Потрібні Docker, Node.js 22+ і пакет моделі в `model-bundle/`. Якщо `.env` / `.env.demo` немає, скрипт створить їх із
шаблонів з випадковими секретами. У `.env.demo` вкажіть `DEMO_NIH_DIR` (тека NIH ChestX-ray14); паролі демо-користувачів
— там само. Бекап і відновлення: `pnpm backup`, `pnpm backup verify <тека>`, `pnpm backup restore <тека>`
([docs/thesis/deployment.md](docs/thesis/deployment.md), розд. 5). Панель «Мітки NIH (демо)» у картці лікаря —
`DEMO_SHOW_TRUTH=true` у `.env` (за замовчуванням вимкнено; файл відповідності `demo-truth/` пише симулятор, у git не
потрапляє). macOS (Apple Silicon) — [docs/thesis/deployment.md](docs/thesis/deployment.md), розд. 7.

## Демо з телефона в одній Wi-Fi

Лаборант фотографує знімок телефоном (`/m`), лікар дивиться результат на ноутбуці. Телефону потрібен HTTPS із
сертифікатом, якому він довіряє (без HTTPS браузер не дасть увійти й відкрити камеру). Повністю — `infra/tls/README.md`.

```bash
pnpm lan              # IP + сертифікат mkcert + 4 змінні в .env + перезапуск web viewer api
pnpm lan -- --dry-run # лише показати, що буде змінено
pnpm lan -- --ip 192.168.1.20   # якщо визначилась не та адреса (VPN, кілька мереж)
```

`pnpm lan` (`scripts/lan-setup.mjs`) робить лише ці кроки; брандмауер, `mkcert -install` і телефон — вручну:

| Крок | macOS | Windows |
|---|---|---|
| 1. mkcert і локальний центр сертифікації (один раз) | `brew install mkcert`, `mkcert -install` | `winget install FiloSottile.mkcert`, `mkcert -install` |
| 2. IP у Wi-Fi | `ipconfig getifaddr en0` | `ipconfig` -> «IPv4-адреса» адаптера Wi-Fi |
| 3. Сертифікат | `mkcert -cert-file infra/tls/server.crt -key-file infra/tls/server.key <IP> localhost 127.0.0.1` | те саме |
| 4. `.env` | `WEB_BIND=0.0.0.0`, `VIEWER_BIND=0.0.0.0`, `PUBLIC_URL=https://<IP>:8080`, `OHIF_PUBLIC_URL=https://<IP>:8043/ohif/viewer` | те саме |
| 5. Перезапуск | `docker compose up -d web viewer api` | те саме |
| 6. Брандмауер | Системні параметри -> Мережа -> Брандмауер: дозволити Docker | правило на 8080, 8043 лише для підмережі (`infra/tls/README.md`, розд. 2) |
| 7. Сертифікат на телефон | лише `rootCA.pem` з `mkcert -CAROOT` (**не** `rootCA-key.pem`): `infra/tls/README.md`, розд. 6 | те саме |

Кроки 2–5 і робить `pnpm lan`. Після цього `pnpm demo` працює як звичайно: скрипт ходить на `https://localhost:8080` і
довіряє саме `infra/tls/server.crt` і кореню mkcert (перевірку сертифікатів не вимкнено), а наприкінці друкує адресу з
`PUBLIC_URL` і нагадування про сертифікат на телефоні. Користувачі створюються зсередини контейнера `api`, тож навіть
`pnpm demo --reset` без доступу до web не лишить систему без входу. Сертифікат випущено mkcert на іншому
комп'ютері — `NODE_EXTRA_CA_CERTS=<шлях до його rootCA.pem> pnpm demo`.

```
Апарат / PACS / симулятор ──DICOM C-STORE :4242──▶ Orthanc ──/changes──▶ api (NestJS) ──черга──▶ inference (модель)
                                                       │                    │      ▲
                                    OHIF ◀── viewer ───┘                PostgreSQL  Redis
```

| Тека | Що це |
|---|---|
| `apps/api/` | NestJS: прийом з Orthanc, черга аналізу, вхід і ролі, рецензія, PDF, журнал дій, REST + SSE ([README](apps/api/README.md)) |
| `apps/web/` | React + Vite + Mantine: вхід, робочий список, картка, завантаження, телефон, статистика, адміністрування ([README](apps/web/README.md)) |
| `scripts/` | `demo.mjs` (`pnpm demo`), `demo-check.mjs` (`pnpm demo:check`), `demo-pack.mjs` (`pnpm demo:pack`), `lan-setup.mjs` (`pnpm lan`), `backup.mjs` (`pnpm backup`) |
| `tools/eval/` | `level_ppv.py` — PPV рівня «ймовірно» до / після зміни правила рівнів (на готових прогнозах, без знімків) |
| `docs/thesis/` | документація для диплома: архітектура, розгортання, інструкція, тести |
| `e2e/` | браузерні e2e (Playwright) на запущеному compose ([README](e2e/README.md)) |
| `services/inference/` | Python-сервіс моделі: JPEG / PNG / DICOM -> 14 станів, triage, Grad-CAM ([README](services/inference/README.md)) |
| `tools/simulator/` | симулятор рентгенівського апарата: PNG / JPEG -> DICOM -> C-STORE ([README](tools/simulator/README.md)) |
| `infra/orthanc/` | конфіг Orthanc і проксі OHIF з перевіркою входу ([README](infra/orthanc/README.md)) |
| `infra/tls/` | сертифікат HTTPS — **не в git**; як створити й довірити ([README](infra/tls/README.md)) |
| `model-bundle/` | пакет моделі (ваги) — **не в git**, кладеться вручну |

## Вимоги

- Docker Desktop (Windows / macOS) або Docker Engine + Compose v2 (Linux). Під образи й томи — ~8 ГБ вільного місця
  на диску, де Docker зберігає дані.
- Для режиму розробки: Node.js 26 LTS + pnpm 12 (`npm i -g pnpm@12.17.0`), Python 3.12.
- Інтернет потрібен лише для першого завантаження образів і пакетів. Далі система працює без мережі.

## 1. Пакет моделі

Пакет моделі (`classifier.onnx`, `classifier_cam.pt`, `nlp/`, `*.json`) — результат етапу A дослідницького репозиторію.
Через ліцензії MIMIC-CXR / CheXpert він **ніколи не потрапляє в git**: передається приватно і кладеться в корінь
репозиторію:

```
breast-x-ray/
  model-bundle/
    model_card.json
    classifier.onnx
    classifier_cam.pt
    ...
```

Сервіс `inference` монтує цю теку лише для читання (`./model-bundle:/models:ro`).

## 2. Налаштування (.env)

```powershell
Copy-Item .env.example .env      # Linux / macOS: cp .env.example .env
```

У `.env` обов'язково задайте `ORTHANC_PASSWORD`, `POSTGRES_PASSWORD`, `POSTGRES_OWNER_PASSWORD`,
`POSTGRES_APP_PASSWORD` і `PATIENT_ID_SECRET`: довгі випадкові рядки (паролі ролей БД — лише літери, цифри, `-`, `_`).
Згенерувати можна так: `python -c "import secrets; print(secrets.token_urlsafe(32))"`.

`PATIENT_ID_SECRET` — ключ псевдонімізації пацієнтів. Після першого запуску його не змінюйте: інакше ті самі пацієнти
отримають нові внутрішні номери і втратиться зв'язок з попередніми знімками.

Інші важливі значення (типові — у `.env.example`):
- `TRIAGE_TARGET=0.98` — ціль сортування: поріг «можна відкласти» підібрано так, щоб модель пропускала не більше 2%
  знімків з патологією (на валідації). `0.95` — більше знімків «можна відкласти», але й більше пропусків.
- `HOSPITAL_TZ=Europe/Kyiv` — часовий пояс лікарні. Апарати записують дату й час дослідження місцевим часом без поясу,
  тож API тлумачить їх саме в цьому поясі.
- `SESSION_IDLE_MIN=30`, `SESSION_ABSOLUTE_HOURS=12`, `SESSION_WARN_SEC=120` — сесії (див. «Вхід і безпека»).
- `FACILITY_NAME` — назва закладу / відділення в шапці PDF; `PDF_PATIENT_DETAILS=false` — див. «PDF».
- `WEB_BIND`, `VIEWER_BIND`, `PUBLIC_URL`, `OHIF_PUBLIC_URL` — доступ з мережі (лише з HTTPS, [infra/tls/README.md](infra/tls/README.md)).
- `MAX_UPLOAD_MB=20` — ручне завантаження; `RESULTS_TO_PACS=confirmed` (`off` / `ai` / `confirmed`) і
  `PACS_DESTINATION=AE@host:port` — результати в Orthanc / PACS (див. `apps/api/README.md`).

## 3. Запуск

### Усе в Docker

```powershell
docker compose up -d --build
docker compose ps               # усі сервіси Up / healthy (inference стартує ~30 с)
```

| Адреса | Що там |
|---|---|
| **http://localhost:8080** | **MediScan** (web): вхід, робочий список, картка |
| http://localhost:3000/api/docs | Swagger API (опис; самі запити — лише після входу) |
| http://localhost:8080/api/health | загальний стан `ok` / `degraded` (без входу); деталі — `/api/health/details` після входу |
| http://localhost:8043/ohif/ | OHIF — лише лікарю, що увійшов |
| `<IP машини>:4242`, AE Title `MEDISCAN` | DICOM-вузол для апаратів / PACS |

Міграції БД застосовує одноразовий сервіс `migrate` перед стартом `api`: ролі `mediscan_owner` (власник, міграції) і
`mediscan_app` (api, без прав власника — не може змінити журнал дій чи зняти його тригер), деталі — `apps/api/README.md`. Дані зберігаються в томах Docker: `orthanc-data` (знімки),
`postgres-data`, `redis-data`. Скинути все: `docker compose down -v`.

### Перший адміністратор і користувачі

Паролів за замовчуванням немає: першого адміністратора створює CLI.

```powershell
docker compose exec api node dist/cli/users.js create --login admin --role admin --role doctor
# пароль вводиться двічі без відлуння; з --generate — генерується й друкується один раз (зміна при першому вході)
docker compose exec api node dist/cli/users.js create --login radiolog1 --role doctor --generate
docker compose exec api node dist/cli/users.js create --login lab1 --role technician --generate
docker compose exec api node dist/cli/users.js reset-password --login radiolog1   # тимчасовий пароль, зміна при вході
docker compose exec api node dist/cli/users.js disable --login radiolog1          # вхід неможливий, сесії закрито
docker compose exec api node dist/cli/users.js list
```

Те саме локально (режим розробки, після `pnpm --filter @mediscan/api build`):
`pnpm --filter @mediscan/api user:create --login admin --role admin`. Адміністратор може керувати користувачами й
через API (`/api/users`, Swagger). Сторінка адміністрування з'явиться у фазі 4.

### Режим розробки

У Docker — лише інфраструктура, `api` і `web` — локально з автоперезапуском:

```powershell
docker compose up -d orthanc viewer inference postgres redis   # або: pnpm infra:up
pnpm install
pnpm --filter @mediscan/api exec prisma migrate deploy
pnpm dev:api                                                   # http://localhost:3000/api
pnpm dev:web                                                   # http://localhost:5173 (проксі /api -> :3000)
```

`api` сам читає кореневий `.env` і підключається до `localhost`-портів сервісів (див. `.env.example`).

## 4. Симулятор апарата

Надсилає знімки NIH ChestX-ray14 як DICOM (C-STORE), як справжній апарат:

```powershell
cd tools/simulator
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m simulator send --source D:\data\nih-cxr14 --count 5 --followups --rate 3s
```

`--followups` — пацієнти з кількома знімками: так у картці з'являється порівняння з попереднім знімком.
Деталі — [tools/simulator/README.md](tools/simulator/README.md). Для демо використовується лише NIH. MIMIC і CheXpert
не використовуються: їхні ліцензійні угоди (DUA) цього не дозволяють.

## 5. Підключення реального апарата / PACS

На апараті або в PACS додайте DICOM-вузол (destination / Storage SCP):

| Параметр | Значення |
|---|---|
| AE Title | `MEDISCAN` |
| Host | IP машини з MediScan у мережі лікарні |
| Port | `4242` (змінюється в `.env`: `DICOM_PORT`) |

Перевірте зв'язок кнопкою «Verify / Echo» на апараті. Потім налаштуйте автоматичне надсилання (auto-send / routing
rule) рентгенограм грудної клітки (CR / DX) на цей вузол. Покроково, з вимогами до мережі —
[infra/orthanc/README.md](infra/orthanc/README.md).

**Без мережевого апарата** (плівка, знімок з іншої лікарні, апарат без DICOM-вузла) — сторінка «Завантаження»
(`/upload`): файли DICOM / JPEG / PNG. Або фото екрана телефоном: QR-код на цій сторінці відкриває `/m` (потрібні
HTTPS і `PUBLIC_URL` з адресою сервера; як довірити сертифікат на Android / iOS — [infra/tls/README.md](infra/tls/README.md),
розд. 6). Завантажене йде тим самим конвеєром, що й знімок з апарата.

**Результати назад у PACS.** За `RESULTS_TO_PACS` (`confirmed` — після підтвердження лікарем, `ai` — одразу після
аналізу, `off`) MediScan додає в те саме дослідження серію «MediScan AI»: DICOM SR з текстом і Secondary Capture з
тепловою картою. Їх видно в OHIF; з `PACS_DESTINATION=AE@host:port` Orthanc пересилає їх і у ваш PACS — додайте там
вузол `MEDISCAN` як джерело, якому дозволено C-STORE.

## 6. OHIF

Кнопка «Відкрити в OHIF» у картці (`GET /api/studies/:id/ohif-url`, відкриття — у журнал дій) веде на
`OHIF_PUBLIC_URL`. Проксі `viewer` перевіряє сесію лікаря (`auth_request` до `/api/auth/check?role=doctor`), сам
додає пароль Orthanc і пропускає лише читання. Без входу — переадресація на сторінку входу, без ролі лікаря — 403.
Деталі — [infra/orthanc/README.md](infra/orthanc/README.md).

## 7. Вхід і безпека

| Роль | Що може |
|---|---|
| `doctor` (лікар) | робочий список з ризиком і знахідками, картка, оцінки ✓ / ✗, висновок, підтвердження, PDF, OHIF |
| `technician` (лаборант) | робочий список лише зі статусами (без ризику, знахідок, висновків); завантаження з комп'ютера й телефона, перегляд власних завантажених знімків (без результатів моделі) |
| `admin` (адміністратор) | користувачі (`/api/users`), журнал дій (`/api/audit`), статуси; підтверджувати висновки — лише з роллю `doctor` |

- **Паролі:** argon2id (19 МіБ, 2 проходи), щонайменше 10 символів. Після 5 невдалих спроб поспіль логін блокується
  на 15 хв. Окремо — м'яке обмеження за IP: понад 30 невдалих входів з однієї адреси за 15 хв -> 429 для неї на
  15 хв і запис `login_rate_limited` у журнал. Повідомлення однакове для невідомого логіна й неправильного пароля.
- **Сесії:** серверні, у Redis; у браузері — лише випадковий токен у cookie `ms_session` (`HttpOnly`,
  `SameSite=Strict`, `Secure` по HTTPS, без строку — зникає при закритті браузера). Тайм-аут неактивності — 30 хв:
  його продовжують лише дії користувача (рух миші, клавіатура, збереження), а не фонові оновлення списку. За 2 хв до
  виходу з'являється попередження. Абсолютний строк — 12 год. Прострочені сесії закриваються і записуються в журнал
  (`session_expired`), навіть якщо користувач не повернувся.
- **CSRF:** токен синхронізації. Він зберігається в серверній сесії, фронт отримує його з `/api/auth/me` (або з відповіді
  входу) і надсилає в заголовку `X-CSRF-Token` у кожному `POST` / `PUT` / `PATCH` / `DELETE`. Без токена — 403.
  Додатково: cookie `SameSite=Strict`, перевірка `Origin` (чужий сайт — 403), вхід приймає лише `application/json`
  (форма з іншого сайту не може його надіслати).
- **Доступ:** глобальний guard — усе під `/api` лише з сесією, крім `POST /api/auth/login` і `GET /api/health`.
  SSE `/api/events` — теж із сесією (для ролей без «лікаря» — без ризику), після виходу чи тайм-ауту потік закривається.
- **HTTPS і мережа:** без сертифіката web і OHIF працюють лише на `127.0.0.1` по HTTP; з сертифікатом у `infra/tls/` —
  по HTTPS і їх можна відкрити з мережі ([infra/tls/README.md](infra/tls/README.md)). Вхід із паролем по HTTP у мережу
  не відкривається.
- **Журнал дій** (`audit_log`): лише додавання. API не має оновлення чи видалення; роль БД `mediscan_app`, під якою
  працює api, має на журнал лише `SELECT` / `INSERT`, а `UPDATE` / `DELETE` / `TRUNCATE` забороняє ще й тригер. Дії: вхід / вихід / невдалий вхід / тайм-аут, зміна й скидання пароля, створення й
  вимкнення користувачів, відкриття дослідження, перехоплення, збереження (агреговано), підтвердження і скасування,
  експорт PDF, відкриття OHIF. Даних пацієнта в журналі немає.

## 8. PDF

`GET /api/studies/:id/report.pdf` — лише для підтвердженого дослідження і лише лікарю, кожен експорт — у журнал.
Генерується на сервері (pdfmake, вбудований шрифт Inter з кирилицею, без інтернету). У звіті: заклад
(`FACILITY_NAME`), внутрішні номери пацієнта й дослідження, дата знімка і проєкція, зменшений знімок і за вибором
лікаря теплова карта одного стану, 14 станів (рівень моделі + оцінка лікаря), висновок лікаря, ризик сортування, хто
й коли підтвердив, версія моделі, унікальний ID звіту, дисклеймер.

**Імені пацієнта й PatientID у PDF за замовчуванням немає.** Для реального розгортання є `PDF_PATIENT_DETAILS=true`:
тоді ім'я та ID читаються з Orthanc у момент генерації PDF, потрапляють лише у файл, що завантажує лікар, і ніде не
зберігаються (ні в БД, ні в журналі, ні в логах).

## 9. Тести

```powershell
# сервіс моделі (паритет з еталонами — лише локально, GOLDEN_DIR не в git)
cd services/inference; $env:GOLDEN_DIR = "D:\...\golden"; .venv\Scripts\python -X utf8 -m pytest; cd ../..
# симулятор
cd tools/simulator; .venv\Scripts\python -m pytest; cd ../..
# api: unit + e2e (e2e потрібні postgres і redis з compose)
pnpm --filter @mediscan/api test
pnpm --filter @mediscan/api test:e2e
pnpm --filter @mediscan/web test
pnpm lint; pnpm format:check
# браузерні e2e на запущеному compose (Playwright; браузер — у PLAYWRIGHT_BROWSERS_PATH)
pnpm --filter @mediscan/e2e test
```

Деталі браузерних тестів (скорочена сесія для тесту тайм-ауту, скріншоти) — [e2e/README.md](e2e/README.md).

## Дані й безпека

- Ваги, `model-bundle/`, знімки MIMIC / CheXpert / NIH, `.env` — **ніколи в git** (див. `.gitignore`).
- Знімки зберігаються лише в Orthanc. У БД — посилання (Orthanc ID, StudyInstanceUID) і результати.
- PatientID і ім'я пацієнта не зберігаються і не логуються. Пацієнт має внутрішній номер (П-0001) і
  `HMAC-SHA256(PatientID, PATIENT_ID_SECRET)`, за яким зв'язуються його дослідження.
- Назовні (у мережу лікарні) за замовчуванням відкритий лише DICOM-порт 4242. Web (8080) і OHIF (8043) — на
  `127.0.0.1`, поки не ввімкнено HTTPS (`WEB_BIND` / `VIEWER_BIND` у `.env`, [infra/tls/README.md](infra/tls/README.md)).
- У логах nginx немає рядка запиту (OHIF шукає дослідження за PatientID у параметрах URL).
