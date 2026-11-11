# MediScan — ШІ-асистент для рентгенограм грудної клітки

Локальна (on-premise) система для лікарні: знімки з апарата (DICOM) автоматично аналізуються моделлю.
Лікар бачить робочий список, відсортований за ризиком, і картку дослідження з тепловою картою та висновком.

**Не є медичним виробом. Рішення приймає лікар.**

Специфікація — [docs/product/2026-11-11_product_spec.md](docs/product/2026-11-11_product_spec.md),
поточна фаза — [docs/tasks/2026-11-11_phase1_task.md](docs/tasks/2026-11-11_phase1_task.md).

```
Апарат / PACS / симулятор ──DICOM C-STORE :4242──▶ Orthanc ──/changes──▶ api (NestJS) ──черга──▶ inference (модель)
                                                       │                    │      ▲
                                    OHIF ◀── viewer ───┘                PostgreSQL  Redis
```

| Тека | Що це |
|---|---|
| `apps/api/` | NestJS: прийом досліджень з Orthanc, черга аналізу, БД, REST + SSE ([README](apps/api/README.md)) |
| `apps/web/` | React + Vite + Mantine: робочий список і картка дослідження ([README](apps/web/README.md)) |
| `services/inference/` | Python-сервіс моделі: JPEG / PNG / DICOM -> 14 станів, triage, Grad-CAM ([README](services/inference/README.md)) |
| `tools/simulator/` | симулятор рентгенівського апарата: PNG / JPEG -> DICOM -> C-STORE ([README](tools/simulator/README.md)) |
| `infra/orthanc/` | конфіг Orthanc і проксі OHIF ([README](infra/orthanc/README.md)) |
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

У `.env` обов'язково задайте `ORTHANC_PASSWORD`, `POSTGRES_PASSWORD` і `PATIENT_ID_SECRET`: довгі випадкові рядки.
Згенерувати можна так: `python -c "import secrets; print(secrets.token_urlsafe(32))"`.

`PATIENT_ID_SECRET` — ключ псевдонімізації пацієнтів. Після першого запуску його не змінюйте: інакше ті самі пацієнти
отримають нові внутрішні номери і втратиться зв'язок з попередніми знімками.

Інші важливі значення (типові — у `.env.example`):
- `TRIAGE_TARGET=0.98` — ціль сортування: поріг «можна відкласти» підібрано так, щоб модель пропускала не більше 2%
  знімків з патологією (на валідації). `0.95` — більше знімків «можна відкласти», але й більше пропусків.
- `HOSPITAL_TZ=Europe/Kyiv` — часовий пояс лікарні. Апарати записують дату й час дослідження місцевим часом без поясу,
  тож API тлумачить їх саме в цьому поясі.

## 3. Запуск

### Усе в Docker

```powershell
docker compose up -d --build
docker compose ps               # усі сервіси Up / healthy (inference стартує ~30 с)
```

| Адреса | Що там |
|---|---|
| **http://localhost:8080** | **робочий список лікаря** (web) |
| http://localhost:3000/api/docs | Swagger API |
| http://localhost:3000/api/health | стан БД, Redis, Orthanc і моделі |
| http://localhost:8043/ohif/ | OHIF (лише з цієї машини) |
| `<IP машини>:4242`, AE Title `MEDISCAN` | DICOM-вузол для апаратів / PACS |

Міграції БД застосовуються автоматично на старті `api`. Дані зберігаються в томах Docker: `orthanc-data` (знімки),
`postgres-data`, `redis-data`. Скинути все: `docker compose down -v`.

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

## 6. OHIF

Кнопка «Відкрити в OHIF» у картці (`GET /api/studies/:id/ohif-url`) веде на `http://localhost:8043/ohif/viewer?...`.
Цей порт відкритий лише на `127.0.0.1`. Проксі сам додає пароль Orthanc і пропускає лише читання. Чому так і як
відкрити OHIF для інших машин у фазі 2 — [infra/orthanc/README.md](infra/orthanc/README.md).

## 7. Тести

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
```

## Дані й безпека

- Ваги, `model-bundle/`, знімки MIMIC / CheXpert / NIH, `.env` — **ніколи в git** (див. `.gitignore`).
- Знімки зберігаються лише в Orthanc. У БД — посилання (Orthanc ID, StudyInstanceUID) і результати.
- PatientID і ім'я пацієнта не зберігаються і не логуються. Пацієнт має внутрішній номер (П-0001) і
  `HMAC-SHA256(PatientID, PATIENT_ID_SECRET)`, за яким зв'язуються його дослідження.
- Назовні (у мережу лікарні) відкритий лише DICOM-порт 4242. HTTP-порти, зокрема робочий список (8080), прив'язані до
  `127.0.0.1`: до входу в систему (фаза 2) інтерфейс доступний лише з цієї машини (`WEB_BIND` у `.env`).
