# Розгортання MediScan у лікарні

## 1. Вимоги

| Що | Мінімум | Рекомендовано |
|---|---|---|
| Процесор | 4 ядра x86-64 (AVX2) | 8+ ядер |
| Пам'ять | 8 ГБ | 16 ГБ |
| Диск | 50 ГБ SSD (система ~15 ГБ образів + знімки) | 200+ ГБ SSD; знімок DX — 5–30 МБ |
| GPU | не потрібен (аналіз на CPU ~1–3 с на знімок) | — |
| ОС | Linux (Ubuntu 22.04+) або Windows 11 з Docker Desktop (WSL 2) | Linux-сервер |
| ПЗ | Docker Engine 24+ з Compose v2, Node.js 22+ (лише для `pnpm demo` / бекапу) | — |
| Мережа | статична IP-адреса сервера в мережі лікарні; доступ апаратів до порту 4242 | окремий VLAN для медичних пристроїв |

Інтернет для роботи не потрібен; лише для першого збирання образів (npm / PyPI / Docker Hub) або заздалегідь
перенесені образи.

## 2. Встановлення

1. **Код і пакет моделі:**
   - `git clone` у теку сервера;
   - пакет моделі покласти в `model-bundle/` (у git його немає: ваги похідні від MIMIC-CXR і CheXpert, поширювати
     не можна).
2. **Налаштування:** `cp .env.example .env` і задати довгі випадкові значення:
   - `ORTHANC_PASSWORD`, `POSTGRES_PASSWORD`, `POSTGRES_OWNER_PASSWORD`, `POSTGRES_APP_PASSWORD`, `PATIENT_ID_SECRET`
     (`python -c "import secrets; print(secrets.token_urlsafe(32))"`);
   - `HOSPITAL_TZ`, `FACILITY_NAME`;
   - `.env` зберігати окремо від бекапу, а `PATIENT_ID_SECRET` не змінювати після запуску.
3. **HTTPS:** сертифікат у `infra/tls/` (`infra/tls/README.md`: mkcert або центр сертифікації лікарні). Далі в `.env`:
   - `WEB_BIND=0.0.0.0`, `VIEWER_BIND=0.0.0.0`;
   - `PUBLIC_URL=https://<сервер>:8080`, `OHIF_PUBLIC_URL=https://<сервер>:8043/ohif/viewer`.

   **IP клієнтів.** nginx передає api адресу з'єднання (`X-Forwarded-For` / `X-Real-IP`), а api довіряє цим заголовкам
   лише від контейнерів `web` і `viewer`. Якщо перед MediScan стоїть проксі чи балансувальник лікарні — його адреси в
   `TRUSTED_PROXIES` (`.env`), інакше в журналі буде його IP. На Docker Desktop (Windows / macOS) усі клієнти видні
   як шлюз мережі docker — обмеження входу за IP там спільне; на Linux-сервері — справжні адреси.

   Без сертифіката система доступна лише з самого сервера. Телефони лаборантів мають довіряти центру сертифікації
   (розд. 6 того самого README).
4. **Запуск:** `docker compose up -d --build`.
   - Перед api одноразово відпрацює `migrate`: ролі БД, міграції, права.
   - Перевірка: `docker compose ps` — усі `healthy`, `https://<сервер>:8080/api/health` — `{"status":"ok"}`.
5. **Перший адміністратор:**
   `docker compose exec api node dist/cli/users.js create --login admin --role admin --role doctor --generate`.
   Пароль покажеться один раз; при першому вході його треба змінити. Решту користувачів створює адміністратор у
   розділі «Адміністрування».

## 3. Підключення апарата і PACS

- **Апарат / PACS -> MediScan:**
  - на апараті додати DICOM-вузол: AE Title `MEDISCAN`, IP сервера, порт `4242` (`DICOM_PORT`);
  - перевірити «Echo / Verify»;
  - налаштувати автонадсилання рентгенограм грудної клітки (CR / DX). Деталі — `infra/orthanc/README.md`.
- **MediScan -> PACS (результати):**
  - `RESULTS_TO_PACS=confirmed` (після підтвердження лікарем) або `ai` (одразу);
  - `PACS_DESTINATION=AE@host:port`;
  - у PACS дозволити C-STORE від AE `MEDISCAN`;
  - зміна потребує `docker compose up -d api`.

  У PACS з'являється серія «MediScan AI»: SR (для систем) і Secondary Capture з тепловою картою (для людини).
- **Без мережевого апарата** — сторінка «Завантаження» (файли) або телефон (QR-код на тій самій сторінці).

## 4. Оновлення

```bash
git pull                                   # або розпакувати нову версію
docker compose up -d --build               # migrate застосує нові міграції до старту api
```

1. Перед оновленням — бекап (розд. 5).
2. Міграції лише додають. Відкат — відновлення бекапу і попередньої версії коду.
3. Новий пакет моделі: замінити `model-bundle/` і виконати `docker compose restart inference`. Старі аналізи
   лишаються з версією моделі, якою їх зроблено; вона видна в картці й у PDF.

## 5. Резервне копіювання

| Що | Як | Як часто |
|---|---|---|
| PostgreSQL (усі дані системи, журнал) | `pnpm backup` -> `pg_dump -Fc` | щодня |
| Знімки (том `orthanc-data`) | `pnpm backup` -> tar.gz тому (Orthanc зупиняється на хвилини; `--hot` — без зупинки) | щодня / щотижня, залежно від обсягу; якщо знімки є і в PACS лікарні — рідше |
| `.env`, сертифікати `infra/tls/` | вручну, окремо від бекапу (секрети) | після кожної зміни |
| Redis | не потрібно (сесії й черги) | — |

- **Перевірка:** `pnpm backup verify backups/<дата>` — контрольні суми, відновлення БД у тимчасову базу з підрахунком
  досліджень / записів журналу, цілісність архіву знімків. Перевіряти щомісяця і після оновлень.
- **Відновлення:** `pnpm backup restore backups/<дата>` — спершу verify, далі зупинка сервісів, `pg_restore --clean`,
  розпакування тому Orthanc, запуск. Перевірено на демо-даних: 24 дослідження, 197 інстанцій — 21 с.
- **Зберігання:** копії містять дані пацієнтів — шифрований носій, поза сервером, обмежений доступ. Тека
  `backups/` у git не потрапляє.

## 6. Експлуатація

- **Стан** — «Адміністрування -> Підключення»: Orthanc, модель, Redis, БД, останнє дослідження з апарата, PACS.
- **Журнал дій** — там само; експорт CSV.
- **Логи:** `docker compose logs api inference --since 1h`. Даних пацієнтів у логах немає.
- **Перезапуск:** `docker compose restart <сервіс>`. Черги й курсор Orthanc зберігаються, нічого не губиться.

## 7. macOS (демонстрація на ноутбуці)

Для демо (не для лікарні) MediScan запускається на Mac з Docker Desktop:
- **Apple Silicon (M1–M4).** Образи збираються й працюють нативно як `linux/arm64`, без емуляції.
- **Intel.** Як `linux/amd64`, так само, як на Windows.

### 7.1. Що потрібно

| Що | Як |
|---|---|
| Docker Desktop для Mac | Settings -> Resources: щонайменше 4 CPU і 8 ГБ пам'яті (модель на CPU) |
| Node.js 22+ | `brew install node` або nodejs.org; pnpm — `corepack enable` |
| Python 3.12+ (симулятор апарата) | `brew install python@3.12`; `pnpm demo` сам знайде `python3.12` / `python3` (або задайте `DEMO_PYTHON`) |
| Пакет моделі | скопіювати теку `model-bundle/` з робочого комп'ютера (у git його немає) |
| Знімки NIH | компактна тека з `pnpm demo:pack` (нижче), а не весь набір (45 ГБ) |

Репозиторій і демо-теку тримайте під `/Users/...`. Docker Desktop за замовчуванням дає контейнерам доступ лише туди
(Settings -> Resources -> File sharing).

### 7.2. Перенесення демо

**На робочому комп'ютері:**
```bash
pnpm demo:pack --out D:/mediscan-demo      # ~200 знімків NIH (100 пацієнтів по 2 знімки) + CSV, ~77 МБ
```
Скопіюйте `D:/mediscan-demo` і `model-bundle/` на Mac, наприклад флешкою.

**На Mac:**
```bash
git clone <репозиторій> mediscan && cd mediscan
cp -R /Volumes/USB/model-bundle ./model-bundle
DEMO_NIH_DIR=/Volumes/USB/mediscan-demo pnpm demo     # або DEMO_NIH_DIR=... у .env.demo
pnpm demo:check                                       # рівні моделі проти міток NIH
```

**Що робить перший `pnpm demo`:**
- створює `.env` і `.env.demo` з випадковими секретами;
- збирає образи під arm64 — вперше 10–20 хв: Node, Python, PyTorch, ONNX Runtime;
- піднімає стек, створює користувачів `doctor` / `lab` / `admin` і надсилає 20 знімків із теки.

Паролі — у `.env.demo`. Адреса — http://localhost:8080 (з HTTPS — `PUBLIC_URL`, розд. 7.2а).

### 7.2а. Демо з телефона в одній Wi-Fi

Коротко (докладно — `infra/tls/README.md`, розд. 1, 2, 6; таблиця кроків для macOS і Windows — README, «Демо з
телефона в одній Wi-Fi»):

1. Один раз: встановити mkcert і виконати `mkcert -install` (macOS: `brew install mkcert`; Windows:
   `winget install FiloSottile.mkcert`).
2. `pnpm lan` — визначає IP у Wi-Fi, випускає сертифікат на цю IP і `localhost`, прописує в `.env` `WEB_BIND`,
   `VIEWER_BIND`, `PUBLIC_URL`, `OHIF_PUBLIC_URL` і перезапускає `web viewer api`. Нічого іншого не робить
   (`--dry-run` — лише показати зміни).
3. Дозволити вхідні 8080 / 8043 у брандмауері для локальної мережі.
4. На телефон — лише `rootCA.pem` з `mkcert -CAROOT` (не `rootCA-key.pem`); на iOS — ще й повна довіра в «Параметри
   довіри сертифікатам».
5. На телефоні — `https://<IP>:8080/m`, на ноутбуці — `https://<IP>:8080` (або `https://localhost:8080`).

`pnpm demo` і `pnpm demo:check` з HTTPS ходять на `https://localhost:<WEB_PORT>` і довіряють лише
`infra/tls/server.crt` + кореню mkcert (`NODE_EXTRA_CA_CERTS` або `mkcert -CAROOT`). Готовність api і створення
користувачів — через `docker compose exec api`, без web.

### 7.3. Що перевірено (13.11.2026, без справжнього Mac)

Перевірка — на Windows через `docker buildx --platform linux/arm64` з емуляцією QEMU. На справжньому Mac не
запускалось.

- **Сторонні образи.** Orthanc `orthancteam/orthanc:26.9.1`, `nginx:1.30.6-alpine`, `postgres:18.6-alpine`,
  `redis:8.8.4-alpine`, `node:26.13.0-bookworm-slim`, `python:3.12.16-slim` мають варіант `linux/arm64`.
- **Образи MediScan збираються під `linux/arm64`:**
  - **inference.** Усі залежності мають готові колеса для aarch64 (PyTorch, ONNX Runtime, OpenCV, pylibjpeg,
    pyjpegls) — нічого не компілюється.
  - **web** — без змін.
  - **api** — після виправлення Dockerfile. `prisma generate` у postinstall падав під емуляцією на валідації
    схеми. Тепер компіляція TypeScript і `prisma generate` ідуть на платформі збірки (`--platform=$BUILDPLATFORM`),
    бо їхній результат не залежить від платформи. Production-залежності ставляться для цільової платформи без
    postinstall. Рушій міграцій Prisma для arm64 завантажує `prisma version`. Під amd64 образ працює як і раніше.
- **Повний стек з образами arm64 під емуляцією** (окремий проєкт, сторонні сервіси — amd64):
  - `migrate` застосував усі 6 міграцій рушієм arm64;
  - api стартував;
  - створено користувача (нативний argon2 під arm64), прийнято знімки з симулятора, модель завантажилась
    (`runtime_in_sync=True`).
- **Паритет з amd64.** Той самий знімок NIH дав ймовірності 14 станів з max |Δp| = 1,1·10⁻⁷, однакові рівні,
  рішення сортування й текст звіту. Дослідження пройшло весь конвеєр: прийом, аналіз, картка, знімок, теплова карта.
- **Обхід для емуляції (лише QEMU).** Оптимізуючий компілятор WebAssembly у V8 (TurboFan) під QEMU ламає
  WASM-рушій запитів Prisma: `panicked at dlmalloc ... assertion failed`. З `node --liftoff-only` (базовий компілятор
  WASM) усе працює.
  - **На Mac прапорець не потрібен:** там arm64 виконується нативно, а Prisma з Node на Apple Silicon — звичайна
    конфігурація.
  - **Якщо збирати arm64-образи на x86-машині й запускати під емуляцією,** у `docker-compose.override.yml`:
    ```yaml
    services:
      migrate: { command: ['node', '--liftoff-only', 'dist/cli/db.js', 'setup'] }
      api: { command: ['node', '--liftoff-only', 'dist/main.js'], environment: { INFERENCE_TIMEOUT_MS: '900000' } }
    ```
- **Швидкість під емуляцією** — кілька хвилин на знімок (QEMU). Це не показник для Mac: там модель працює нативно.
  Швидкість на справжньому M-процесорі не міряна.

### 7.4. Якщо на Mac щось не збирається

Запасний варіант — x86-образи через Rosetta: Docker Desktop -> Settings -> General -> «Use Rosetta for x86_64/amd64
emulation on Apple Silicon» і `docker-compose.override.yml` у корені репозиторію:

```yaml
services:
  api: { platform: linux/amd64 }
  migrate: { platform: linux/amd64 }
  web: { platform: linux/amd64 }
  inference: { platform: linux/amd64 }
```

Далі `pnpm demo` як завжди. Повільніше, ніж нативно, але без змін коду. Сторонні образи (Orthanc, PostgreSQL, Redis,
nginx) мають arm64-варіанти і цього не потребують.
