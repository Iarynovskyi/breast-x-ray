# Сервіс інференсу (`services/inference`)

Внутрішній FastAPI-сервіс: класифікація 14 станів, текстовий звіт, Grad-CAM і режим сортування черги.
Назовні не публікується — до нього звертається лише `apps/api` (NestJS).
Застосунок не є медичним виробом; остаточне рішення приймає лікар.

Код інференсу — копія `model-bundle/bundle_runtime.py` (етап A) у `inference/runtime.py` з доданим вибором пристрою.
Пакет `mediscan` не потрібен і не встановлюється.

## Ендпоінти

| Метод | Шлях | Вхід | Вихід |
|---|---|---|---|
| POST | `/v1/analyze` | multipart `file` (JPEG / PNG, ≤ 20 МБ) | JSON як `AnalysisResponseDTO` дослідницького API + `triage` |
| POST | `/v1/analyze-dicom` | multipart `file` (DICOM) | те саме + `image {width, height}` + `dicom` (як перетворено) |
| POST | `/v1/render` | multipart `file` (JPEG / PNG / DICOM) | `image/png`: 8-бітне зображення, яке бачить модель, до resize і pad |
| POST | `/v1/heatmap` | multipart `file`, `disease_id` (0..13), `format` | `image/png`: `overlay` (за замовч., 256×256) або `mask` |
| POST | `/v1/heatmap-dicom` | multipart `file` (DICOM), `disease_id`, `format` | `image/png`: `mask` (за замовч.) або `overlay` |
| POST | `/v1/dicom-meta` | multipart `file` (DICOM) | JSON: UID, Modality, ViewPosition, PatientID (лише для псевдоніма в api) + перевірка, що пікселі декодуються |
| POST | `/v1/wrap-image` | multipart `file` (JPEG / PNG), `meta` (JSON: UID, PatientID, проєкція, дата / час / пояс) | `application/dicom`: Secondary Capture, MONOCHROME2 8 біт, Modality DX; EXIF / GPS / ICC не переносяться (пікселі декодуються й записуються заново, орієнтацію з EXIF застосовано) |
| POST | `/v1/dicom-sr` | multipart `file` (DICOM-оригінал), `payload` (JSON) | `application/dicom`: Comprehensive SR (highdicom), серія «MediScan AI» |
| POST | `/v1/dicom-sc` | multipart `file` (DICOM-оригінал), `payload` (JSON з `disease_id`) | `application/dicom`: Secondary Capture (RGB) — знімок + теплова карта + текст |
| GET | `/v1/health` | — | `model_card.json` (без шляхів), device, версія, `input_guard_version`, `dicom`, `runtime_in_sync` |

SR і SC (`inference/dicom_out.py`) копіюють пацієнта й дослідження з оригіналу (highdicom) — нічого понад оригінал;
серія позначена `SeriesDescription` «MediScan AI», `Manufacturer` «MediScan», `ManufacturerModelName`,
`SoftwareVersions` = версія моделі. Текст на зображенні — шрифт Inter (OFL, `inference/fonts/`).

SR — машиночитаний документ для систем (PACS, звітні системи), а не для читання в OHIF: корінь «Diagnostic imaging
report» (LOINC 18748-4) з пунктами Algorithm Name / Version і Comment («Результат ШІ…»), далі розділи-підконтейнери
локальної схеми `99MEDISCAN`: `MS-TRIAGE` «Сортування», `MS-FINDINGS` «Стани» (14 пунктів Finding) і, для
підтвердженого, `MS-CONCLUSION` «Висновок лікаря». Людині — Secondary Capture і PDF.

`mask` — сіра 8-бітна PNG (0..255 = CAM 0..1), без pad, у розмірі `render`: фронт накладає її поверх знімка з
власною палітрою й прозорістю. `overlay` — готове накладання з кроку 1, лишено для сумісності.

`triage = {score, threshold, decision, target_sensitivity}`:
- `score = 1 − P(No Finding)` (відкалібровано);
- `decision = "deferrable"`, якщо `score < threshold` і результат надійний (`unreliable = false`), інакше `"review"`.

Помилки: 400 — не зображення / не DICOM, DICOM не рентгенограма (Modality не CR / DX), порожній файл, файл понад
ліміт, `disease_id` поза межами; 500 — внутрішня помилка.

## DICOM -> зображення (`inference/dicom.py`)

Перетворення повторює опис MIMIC-CXR-JPG (Johnson et al., arXiv:1901.07042; сторінка датасету PhysioNet):
1. пікселі — pydicom (стиснення JPEG, JPEG-LS, JPEG 2000, RLE — через pylibjpeg / pyjpegls); Modality LUT;
2. 12–16 біт: min-max до 0..255 з відкиданням дробової частини;
3. MONOCHROME1 -> інверсія;
4. 12–16 біт: вирівнювання гістограми `cv2.equalizeHist`, як у MIMIC-CXR-JPG (`DICOM_HISTEQ=auto`).

8-бітні DICOM (Secondary Capture, загорнуті JPEG / PNG) уже підготовлені для показу: лише інверсія MONOCHROME1.
Так 8-бітний DICOM з JPEG дає побітово той самий результат, що й сам JPEG.

VOI LUT / вікно MIMIC не застосовував, тому за замовчуванням вони вимкнені (`DICOM_VOI=none`).
Багатокадровий DICOM — аналізується перший кадр. Обґрунтування й виміри — `docs/reports/2026-11-11_phase1_backend.md`.

## Захист входу (guard v2)

До евристик якості й детектора проєкцій із пакета (`input_guard.json`) сервіс додає дві severe-перевірки
(`inference/guard.py`):
- `uniform` — однотонне зображення (розмах яскравості p99 − p1 < 8);
- `no_structure` — шум або плавний градієнт без анатомії (структура не більша, ніж пояснює шум).

Якщо `unreliable = true`:
- звіт не генерується (`global_report = ""`, `removed_sentences = []`);
- `triage.decision = "review"`;
- `predictions` повертаються, як і раніше, разом із попередженнями.

Версію захисту видно в `/v1/health` (`input_guard_version`).

## Налаштування (env)

| Змінна | За замовчуванням | Значення |
|---|---|---|
| `BUNDLE_DIR` | `<корінь репо>/model-bundle` | тека пакета моделі |
| `DEVICE` | `cpu` | `cpu`, `cuda`, `cuda:N`, `auto` |
| `THRESHOLD_METHOD` | `f1` | `f1`, `youden`, `spec90` (набір порогів для `is_detected`) |
| `TRIAGE_TARGET` | `0.98` | `0.98` (за замовч.) або `0.95` — цільова чутливість сортування. Паритет з еталонами перевіряється з `0.95`, як вони записані |
| `CLASSIFIER_BACKEND` | `onnx` | `onnx` або `torchscript` |
| `MAX_UPLOAD_MB` | `20` | ліміт розміру файлу |
| `DICOM_HISTEQ` | `auto` | вирівнювання гістограми DICOM: `auto` (лише > 8 біт, як MIMIC), `always`, `never` |
| `DICOM_VOI` | `none` | VOI LUT / вікно DICOM: `none` (як MIMIC) або `apply` |

## Запуск локально (Windows, PowerShell)

Потрібен Python 3.12 і пакет моделі в `model-bundle/` у корені репо.

```powershell
cd services/inference
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m uvicorn inference.main:app --host 127.0.0.1 --port 8001
```

Перевірка: `Invoke-RestMethod http://127.0.0.1:8001/v1/health`. Swagger: http://127.0.0.1:8001/docs.

Для CUDA: встановіть torch з індексу CUDA (наприклад `--index-url https://download.pytorch.org/whl/cu128`)
і задайте `$env:DEVICE = "cuda"`. Паритет доведено лише на CPU.

## Docker (CPU)

```powershell
docker build -t mediscan-inference services/inference     # або: docker compose up -d inference
docker run --rm -p 127.0.0.1:8001:8001 -v ${PWD}/model-bundle:/models:ro mediscan-inference
```

Ваги в образ не копіюються: пакет монтується томом (DUA MIMIC-CXR / CheXpert).

## Тести

```powershell
cd services/inference
$env:GOLDEN_DIR = "D:\diploma\breast-x-ray-analysis\BE\export\golden"   # еталони етапу A
.venv\Scripts\python -X utf8 -m pytest
.venv\Scripts\ruff check .
```

- `tests/test_parity.py` — паритет з еталонами етапу A; без `GOLDEN_DIR` пропускається. Після прогону pytest
  друкує таблицю розбіжностей по кожному еталону.
- `tests/test_api.py` — контракт ендпоінтів і налаштувань; тести з моделлю пропускаються без пакета.
- `tests/test_guard_v2.py` — вироджені синтетичні входи (`tests/synthetic.py`, без даних пацієнтів) проти
  очікуваних відповідей `tests/golden_v2/*.json`. Перегенерувати лише після свідомої зміни поведінки й переглянути
  diff: `.venv\Scripts\python -X utf8 scripts/make_golden_v2.py`.
- `tests/test_dicom.py` — DICOM на синтетиці: 8 / 12 / 16 біт, MONOCHROME1, Modality / VOI LUT, стиснення без
  втрат (RLE, JPEG-LS, JPEG 2000), багатокадрові, помилки 400, ендпоінти render / heatmap mask.
- `tests/test_dicom_parity.py` — еталонні JPEG, загорнуті в DICOM у пам'яті (8 / 16 біт, MONOCHROME1, JPEG 2000),
  проти JPEG-шляху; без `GOLDEN_DIR` пропускається. Таблиця — після прогону pytest.
- `$env:CLASSIFIER_BACKEND = "torchscript"` — той самий паритет для TorchScript-класифікатора.
