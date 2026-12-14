# Сервіс інференсу

Внутрішній FastAPI-сервіс: класифікація 14 станів, текст звіту, Grad-CAM і сортування. До нього звертається лише `apps/api`.

`inference/runtime.py` відповідає `bundle_runtime.py` з пакета моделі, з доданим вибором пристрою.

## Ендпоінти

| Метод | Шлях | Вхід | Вихід |
|---|---|---|---|
| POST | `/v1/analyze` | JPEG / PNG | JSON: стани, звіт, попередження, сортування |
| POST | `/v1/analyze-dicom` | DICOM | те саме, розмір зображення і параметри перетворення |
| POST | `/v1/render` | JPEG / PNG / DICOM | PNG, яке бачить модель |
| POST | `/v1/heatmap` | JPEG / PNG, `disease_id`, `format` | PNG: `overlay` або `mask` |
| POST | `/v1/heatmap-dicom` | DICOM, `disease_id`, `format` | PNG: `mask` або `overlay` |
| POST | `/v1/dicom-meta` | DICOM | JSON з тегами, перевірка пікселів |
| POST | `/v1/wrap-image` | JPEG / PNG, `meta` | DICOM Secondary Capture без EXIF |
| POST | `/v1/dicom-sr` | DICOM, `payload` | DICOM SR «MediScan AI» |
| POST | `/v1/dicom-sc` | DICOM, `payload` | Secondary Capture з тепловою картою |
| GET | `/v1/health` | | картка моделі, пристрій, версії |

Сортування: `score = 1 - P(No Finding)`. Рішення `deferrable`, якщо `score < threshold` і знімок надійний, інакше `review`.

Помилки: 400 для непридатного файлу або параметра, 500 для внутрішньої помилки.

## DICOM -> зображення

Перетворення повторює MIMIC-CXR-JPG (Johnson et al., arXiv:1901.07042):

1. декодування пікселів і Modality LUT;
2. для 12-16 біт: min-max до 0..255;
3. інверсія MONOCHROME1;
4. для 12-16 біт: вирівнювання гістограми.

8-бітні DICOM лише інвертуються за потреби. У багатокадрових аналізується перший кадр.

## Захист входу

Крім перевірок із пакета моделі, `inference/guard.py` відсіює однотонні зображення (`uniform`) і зображення без анатомічної
структури (`no_structure`). Для ненадійного знімка звіт не генерується, а сортування завжди `review`.

## Налаштування

| Змінна | За замовчуванням | Значення |
|---|---|---|
| `BUNDLE_DIR` | `<корінь>/model-bundle` | тека пакета моделі |
| `DEVICE` | `cpu` | `cpu`, `cuda`, `cuda:N`, `auto` |
| `THRESHOLD_METHOD` | `f1` | `f1`, `youden`, `spec90` |
| `TRIAGE_TARGET` | `0.98` | `0.98`, `0.95` |
| `CLASSIFIER_BACKEND` | `onnx` | `onnx`, `torchscript` |
| `MAX_UPLOAD_MB` | `20` | ліміт файлу |
| `DICOM_HISTEQ` | `auto` | `auto`, `always`, `never` |
| `DICOM_VOI` | `none` | `none`, `apply` |

## Запуск

```bash
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m uvicorn inference.main:app --host 127.0.0.1 --port 8001
```

Для CUDA встановіть torch з https://download.pytorch.org/whl/cu128 і задайте `DEVICE=cuda`.

У Docker пакет моделі монтується томом і в образ не копіюється.

## Тести

```bash
GOLDEN_DIR=<тека еталонів> .venv/bin/python -m pytest
.venv/bin/ruff check .
```

Без `GOLDEN_DIR` тести паритету пропускаються. Очікувані відповіді `tests/golden_v2/` після свідомої зміни поведінки
перегенеровує `scripts/make_golden_v2.py`.
