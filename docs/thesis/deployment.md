# Розгортання MediScan у лікарні

## 1. Вимоги

| Що | Мінімум | Рекомендовано |
|---|---|---|
| Процесор | 4 ядра x86-64 (AVX2) | 8+ ядер |
| Пам'ять | 8 ГБ, з них 4 ГБ для Docker | 16 ГБ |
| Диск | 50 ГБ SSD | 200+ ГБ SSD, знімок DX займає 5-30 МБ |
| GPU | не потрібен | |
| ОС | Linux або Windows 11 з Docker Desktop (WSL 2) | Linux-сервер |
| ПЗ | Docker Engine 24+ з Compose v2, Node.js 22+ для `pnpm demo` і бекапу | |
| Мережа | статична IP-адреса, доступ апаратів до порту 4242 | окремий VLAN для медичних пристроїв |

Інтернет потрібен лише для першого збирання образів.

На піку система займає близько 2,1 ГБ пам'яті, з них 1,6 ГБ сервіс моделі. Його ліміт 3 ГБ задає `INFERENCE_MEM_LIMIT`. Якщо
модель перезапускається, список і картки працюють далі, а нові знімки чекають у черзі.

Порти хоста: 8080, 8043, 4242, 3000, 5432, 6379, 8001, 8042. Якщо порт зайнятий, змініть його в `.env`, наприклад
`POSTGRES_PORT=55432`.

## 2. Встановлення

1. Склонуйте репозиторій і покладіть пакет моделі в `model-bundle/`. Ваги похідні від MIMIC-CXR і CheXpert, поширювати їх не
   можна.
2. Виконайте `cp .env.example .env` і задайте `ORTHANC_PASSWORD`, `POSTGRES_PASSWORD`, `POSTGRES_OWNER_PASSWORD`,
   `POSTGRES_APP_PASSWORD`, `PATIENT_ID_SECRET`, `HOSPITAL_TZ` і `FACILITY_NAME`. Після запуску `PATIENT_ID_SECRET` не
   змінюйте.
3. Увімкніть HTTPS: сертифікат у `infra/tls/` і адреси в `.env` (`infra/tls/README.md`). Без сертифіката система доступна лише
   з самого сервера.
4. Запустіть `docker compose up -d --build`. Сервіс `migrate` створить ролі БД і застосує міграції до старту api. Перевірте, що
   `docker compose ps` показує `healthy`, а `/api/health` повертає `{"status":"ok"}`.
5. Створіть адміністратора:
   `docker compose exec api node dist/cli/users.js create --login admin --role admin --role doctor --generate`. Пароль
   покажеться один раз. Решту користувачів додають у розділі «Адміністрування».

Якщо перед MediScan стоїть проксі лікарні, додайте його адресу в `TRUSTED_PROXIES`, інакше в журналі буде його IP. На Docker
Desktop усі клієнти видні як шлюз мережі docker.

## 3. Підключення апарата і PACS

**Апарат -> MediScan.** Додайте вузол AE Title `MEDISCAN`, IP сервера, порт `4242`, перевірте Echo і ввімкніть автонадсилання.
Подробиці в `infra/orthanc/README.md`.

**MediScan -> PACS.** Задайте `RESULTS_TO_PACS=confirmed` (після підтвердження) або `ai` (одразу після аналізу) і
`PACS_DESTINATION=AE@host:port`. У PACS дозвольте C-STORE від `MEDISCAN`. Виконайте `docker compose up -d api`.

**Без мережевого апарата** користуйтеся сторінкою «Завантаження» або телефоном.

## 4. Оновлення

```bash
pnpm backup
git pull
docker compose up -d --build
```

Щоб відкотитися, відновіть бекап і попередню версію коду.

Щоб замінити модель, покладіть новий пакет у `model-bundle/` і виконайте `docker compose restart inference`. Старі аналізи
зберігають версію моделі, якою їх зроблено. Після заміни перегенеруйте очікувані відповіді тестів
(`services/inference/scripts/make_golden_v2.py`).

## 5. Резервне копіювання

| Що | Як | Як часто |
|---|---|---|
| PostgreSQL | `pnpm backup` | щодня |
| Знімки (том `orthanc-data`) | `pnpm backup`, Orthanc на кілька хвилин зупиняється; з `--hot` без зупинки | щодня або щотижня |
| `.env` і сертифікати | вручну, окремо від бекапу | після кожної зміни |

```bash
pnpm backup verify backups/<тека>      # контрольні суми і пробне відновлення БД
pnpm backup restore backups/<тека>
```

Копії містять дані пацієнтів, тому зберігайте їх на шифрованому носії поза сервером.

## 6. Експлуатація

- Стан сервісів: «Адміністрування -> Підключення». Журнал дій там само, з експортом у CSV.
- Логи: `docker compose logs api inference --since 1h`. Даних пацієнтів у них немає.
- Після `docker compose down` піднімайте весь стек командою `docker compose up -d`.
- Якщо модель недоступна, інтерфейс показує банер, а знімки й картки відкриваються. Перевірте
  `docker compose ps inference` і логи.

## 7. Демо на macOS

На Apple Silicon образи працюють нативно як `linux/arm64`, на Intel як `linux/amd64`.

| Що потрібно | Як |
|---|---|
| Docker Desktop | щонайменше 4 CPU і 4 ГБ пам'яті, рекомендовано 8 ГБ |
| Node.js 22+ і pnpm | `brew install node`, `corepack enable` |
| Python 3.12+ | `brew install python@3.12` |
| Пакет моделі | скопіювати `model-bundle/` |
| Знімки NIH | компактна тека з `pnpm demo:pack` |

Тримайте репозиторій і знімки під `/Users/...`: за замовчуванням Docker Desktop бачить лише цю теку.

```bash
pnpm demo:pack --out D:/mediscan-demo                  # на комп'ютері з набором NIH
DEMO_NIH_DIR=/Volumes/USB/mediscan-demo pnpm demo      # на Mac
pnpm demo:check
```

Перше збирання триває 10-20 хв. Паролі демо-користувачів лежать у `.env.demo`.

### Телефон

1. Виконайте `mkcert -install`, потім `pnpm lan`.
2. Дозвольте порти 8080 і 8043 у брандмауері.
3. Встановіть `rootCA.pem` на телефон (`infra/tls/README.md`, розд. 6).
4. Відкрийте `https://<IP>:8080/m`.

### Якщо образ не збирається

Увімкніть у Docker Desktop «Use Rosetta for x86_64/amd64 emulation» і створіть `docker-compose.override.yml`:

```yaml
services:
  api: { platform: linux/amd64 }
  migrate: { platform: linux/amd64 }
  web: { platform: linux/amd64 }
  inference: { platform: linux/amd64 }
```
