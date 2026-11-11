# Симулятор рентгенівського апарата (`tools/simulator/`)

Бере PNG / JPEG і надсилає їх на DICOM-вузол (Orthanc `MEDISCAN:4242`), як справжній апарат:
- кожен знімок — окреме дослідження Digital X-Ray (Modality DX, MONOCHROME2);
- з'єднання — стандартний C-STORE (pynetdicom), окрема асоціація на дослідження;
- перед надсиланням — C-ECHO.

## Встановлення

```powershell
cd tools/simulator
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
```

## Команди

```powershell
# 5 знімків NIH: 3 пацієнти, двоє з повторними знімками (A1, B1, C1, A2, B2) — порівняння з попереднім
.venv\Scripts\python -m simulator send --source D:\diploma\breast-x-ray-analysis\BE\data\raw\nih-cxr14 --count 5 --followups --rate 3s

# потік «як з апарата»: знімок кожні 10 с, доки не зупините (Ctrl+C)
.venv\Scripts\python -m simulator send --source <тека NIH> --count 0 --rate 10s

# 16-бітні DICOM (значення × 257) — повний шлях конвертації 12–16 біт у сервісі моделі
.venv\Scripts\python -m simulator send --source <тека NIH> --count 3 --bits 16

# без мережі: зібрати DICOM і зберегти в теку поза репозиторієм
.venv\Scripts\python -m simulator send --source <тека> --count 2 --dry-run --save-dir D:\tmp\sim-dicom
```

| Параметр | За замовчуванням | Що робить |
|---|---|---|
| `--source` | — | тека з PNG / JPEG (рекурсивно; для NIH — корінь з `images_*/images/`) |
| `--csv` | шукається біля `--source` | `Data_Entry_2017.csv` NIH: проєкція, піксельний крок, пацієнт, Follow-up # |
| `--count` | 5 | скільки знімків; `0` — без кінця |
| `--followups` | вимк. | лише пацієнти з ≥ `--per-patient` знімками, по черзі |
| `--per-patient` | 2 | знімків на пацієнта в режимі `--followups` |
| `--backdate-followups` / `--no-backdate-followups` | увімк. з `--followups` | попередні знімки пацієнта датуються на 1 добу раніше за кожен наступний (StudyDate / StudyTime), щоб у картці було «порівняно з 10.11» |
| `--rate` | `10s` | інтервал: `10s`, `500ms`, `2m` |
| `--bits` | 8 | `16` — значення × 257, BitsStored 16 |
| `--seed` | 2026 | вибір знімків детермінований |
| `--host` / `--port` | `localhost` / 4242 | адреса вузла |
| `--aet` / `--called-aet` | `SIMULATOR` / `MEDISCAN` | AE Title симулятора і вузла |

## Дані

- Для демо — **лише NIH ChestX-ray14**: вільна ліцензія, знімки вже анонімізовані. MIMIC-CXR і CheXpert
  не використовуються: їхні DUA не дозволяють демонстрацію.
- У DICOM немає справжніх ідентифікаторів:
  - PatientID `SIM-xxxxx` — номер пацієнта NIH; він стабільний між запусками, тож повторні знімки зв'язуються;
  - PatientName `ANON^SIM`;
  - дата й час — поточні, усі UID — нові.
- Теки зі знімками не комітяться. Шлях передається параметром.

## Тести

```powershell
.venv\Scripts\python -m pytest     # синтетика: вибір знімків, DICOM, C-STORE на тестовий приймач
.venv\Scripts\ruff check .
```
