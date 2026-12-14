# MediScan: ШІ-асистент для рентгенограм грудної клітки

Локальна система для лікарні. Знімки приходять з апарата (DICOM), завантажуються вручну або фотографуються телефоном, і
модель автоматично їх аналізує. Лікар бачить робочий список, відсортований за ризиком, і картку дослідження з тепловою
картою. По кожному стану він ставить «згоден / не згоден», редагує і підтверджує висновок, експортує PDF. Результат
повертається в PACS / OHIF. Є статистика, адміністрування і журнал дій.

**Не є медичним виробом. Рішення приймає лікар.**

Документація: [архітектура](docs/thesis/architecture.md), [розгортання](docs/thesis/deployment.md),
[інструкція користувача](docs/thesis/user_guide.md), [тести](docs/thesis/testing.md).

## Структура

| Тека | Що це |
|---|---|
| `apps/api/` | NestJS: прийом з Orthanc, черга аналізу, вхід і ролі, рецензія, PDF, журнал ([README](apps/api/README.md)) |
| `apps/web/` | React + Vite + Mantine: інтерфейс ([README](apps/web/README.md)) |
| `services/inference/` | Python-сервіс моделі: 14 станів, сортування, Grad-CAM ([README](services/inference/README.md)) |
| `infra/orthanc/` | конфіг Orthanc і проксі OHIF ([README](infra/orthanc/README.md)) |
| `infra/tls/` | сюди кладеться сертифікат HTTPS, у git лише інструкція ([README](infra/tls/README.md)) |
| `tools/simulator/` | симулятор апарата: PNG / JPEG -> DICOM -> C-STORE ([README](tools/simulator/README.md)) |
| `tools/eval/` | скрипти оцінки порогів і ризику на готових прогнозах |
| `scripts/` | команди `pnpm demo`, `demo:check`, `demo:pack`, `lan`, `backup` |
| `e2e/` | браузерні тести Playwright ([README](e2e/README.md)) |
| `model-bundle/` | пакет моделі, не в git, кладеться вручну |

```
апарат / PACS -> Orthanc -> api -> черга Redis -> inference
                    |        |
      OHIF <- viewer         PostgreSQL
```

## Вимоги

- Docker Desktop або Docker Engine з Compose v2, близько 8 ГБ місця під образи.
- Node.js 22+ для `pnpm demo`; для розробки Node.js 26, pnpm 12 і Python 3.12.
- Інтернет потрібен лише для першого збирання.

## Демо

```bash
pnpm demo            # стек, користувачі doctor / lab / admin, 20 знімків NIH
pnpm demo --reset    # те саме з чистими даними: видаляє БД і всі знімки
pnpm demo:check      # рівні моделі проти міток NIH
pnpm demo:pack --out D:/mediscan-demo   # компактна тека знімків для іншого комп'ютера
```

Потрібен пакет моделі в `model-bundle/`. Якщо `.env` і `.env.demo` немає, скрипт створить їх з випадковими секретами. У
`.env.demo` вкажіть `DEMO_NIH_DIR` (тека NIH ChestX-ray14), там само лежать паролі демо-користувачів.

### Телефон в одній Wi-Fi

Телефону потрібен HTTPS із сертифікатом, якому він довіряє.

```bash
mkcert -install                 # один раз
pnpm lan                        # сертифікат на IP комп'ютера, адреси в .env, перезапуск
pnpm lan -- --dry-run           # лише показати зміни
pnpm lan -- --ip 192.168.1.20   # якщо адреса визначилась неправильно
```

Після цього дозвольте порти 8080 і 8043 у брандмауері та встановіть на телефон `rootCA.pem`
([infra/tls/README.md](infra/tls/README.md), розд. 2 і 6). Файл `rootCA-key.pem` на телефон не копіюйте.

## Встановлення

### 1. Пакет моделі

Покладіть пакет (`model_card.json`, `classifier.onnx`, `classifier_cam.pt`, `nlp/` та інші файли) в `model-bundle/`. Через
ліцензії MIMIC-CXR і CheXpert він не потрапляє в git.

### 2. Налаштування

```bash
cp .env.example .env
```

Обов'язково задайте `ORTHANC_PASSWORD`, `POSTGRES_PASSWORD`, `POSTGRES_OWNER_PASSWORD`, `POSTGRES_APP_PASSWORD` і
`PATIENT_ID_SECRET`. Секрет можна згенерувати так: `python -c "import secrets; print(secrets.token_urlsafe(32))"`.

`PATIENT_ID_SECRET` після першого запуску не змінюйте: інакше ті самі пацієнти отримають нові номери.

| Змінна | Що задає |
|---|---|
| `TRIAGE_TARGET` | чутливість сортування, `0.98` або `0.95` |
| `HOSPITAL_TZ` | часовий пояс лікарні для дат з DICOM |
| `SESSION_IDLE_MIN`, `SESSION_ABSOLUTE_HOURS`, `SESSION_WARN_SEC` | строки сесії |
| `FACILITY_NAME`, `PDF_PATIENT_DETAILS` | шапка PDF, ім'я та ID пацієнта в PDF |
| `WEB_BIND`, `VIEWER_BIND`, `PUBLIC_URL`, `OHIF_PUBLIC_URL` | доступ з мережі, лише з HTTPS |
| `MAX_UPLOAD_MB` | ліміт файлу при завантаженні |
| `RESULTS_TO_PACS`, `RESULTS_LANG`, `PACS_DESTINATION` | повернення результатів у PACS |

### 3. Запуск

```bash
docker compose up -d --build
docker compose exec api node dist/cli/users.js create --login admin --role admin --role doctor
```

| Адреса | Що там |
|---|---|
| http://localhost:8080 | MediScan |
| http://localhost:3000/api/docs | Swagger |
| http://localhost:8080/api/health | стан системи |
| http://localhost:8043/ohif/ | OHIF, лише для лікаря після входу |
| `<IP>:4242`, AE Title `MEDISCAN` | DICOM-вузол |

Інші команди CLI: `create --generate`, `reset-password`, `disable`, `enable`, `list`. Користувачів можна створювати й на
сторінці «Адміністрування».

### Режим розробки

```bash
pnpm infra:up
pnpm install
pnpm --filter @mediscan/api exec prisma migrate deploy
pnpm dev:api     # http://localhost:3000/api
pnpm dev:web     # http://localhost:5173
```

## Апарат і PACS

На апараті або в PACS додайте DICOM-вузол: AE Title `MEDISCAN`, IP машини, порт `4242`. Перевірте зв'язок («Verify / Echo») і
увімкніть автонадсилання рентгенограм грудної клітки. Покроково: [infra/orthanc/README.md](infra/orthanc/README.md).

Якщо апарат не в мережі, є сторінка «Завантаження» (DICOM / JPEG / PNG) і телефонна сторінка `/m`.

З `RESULTS_TO_PACS=confirmed` після підтвердження в дослідження додається серія «MediScan AI»: DICOM SR і знімок з тепловою
картою. З `PACS_DESTINATION=AE@host:port` Orthanc пересилає її в зовнішній PACS.

## Ролі

| Роль | Що може |
|---|---|
| `doctor` | робочий список з ризиком, картка, оцінки, висновок, підтвердження, PDF, OHIF, статистика |
| `technician` | список зі статусами, завантаження, перегляд власних знімків без результатів моделі |
| `admin` | користувачі, пороги, підключення, журнал дій, статистика |

## Безпека

- Паролі зберігаються як argon2id. Після 5 невдалих спроб логін блокується на 15 хв, є також обмеження за IP.
- Сесії серверні, у Redis: cookie `HttpOnly`, `SameSite=Strict`, `Secure` по HTTPS. Змінюючі запити захищені токеном CSRF і
  перевіркою `Origin`.
- Без сертифіката web і OHIF доступні лише з `127.0.0.1`. У мережу за замовчуванням відкрито тільки DICOM-порт 4242.
- Журнал дій лише для додавання: роль БД `mediscan_app` не має прав на зміну, це забороняє ще й тригер.
- PatientID та ім'я пацієнта не зберігаються і не логуються. У БД є лише внутрішній номер і HMAC від PatientID.
- Ваги, знімки, сертифікати й `.env` не потрапляють у git.

## PDF

`GET /api/studies/:id/report.pdf` віддає звіт підтвердженого дослідження. `GET /api/studies/:id/system-report.pdf` віддає
результат системи до підтвердження, з плашкою і водяним знаком «Результат системи, не підтверджено лікарем». Обидва доступні
лише лікарю, експорт пишеться в журнал.

Імені пацієнта в PDF немає, якщо не ввімкнено `PDF_PATIENT_DETAILS=true`.

## Тести

```bash
pnpm lint
pnpm format:check
pnpm --filter @mediscan/api test
pnpm --filter @mediscan/api test:e2e      # потрібні postgres і redis з compose
pnpm --filter @mediscan/web test
pnpm --filter @mediscan/e2e test          # на запущеному стеку
```

Тести сервісу моделі та симулятора описані в їхніх README.
