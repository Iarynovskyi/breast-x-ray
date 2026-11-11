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
| POST | `/v1/heatmap` | multipart `file`, `disease_id` (0..13) | `image/png`, 256×256 |
| GET | `/v1/health` | — | `model_card.json` (без шляхів), device, версія, `runtime_in_sync` |

`triage = {score, threshold, decision, target_sensitivity}`:
- `score = 1 − P(No Finding)` (відкалібровано);
- `decision = "deferrable"`, якщо `score < threshold` і результат надійний (`unreliable = false`), інакше `"review"`.

Помилки: 400 — не зображення, порожній файл, файл понад ліміт, `disease_id` поза межами; 500 — внутрішня помилка.

## Налаштування (env)

| Змінна | За замовчуванням | Значення |
|---|---|---|
| `BUNDLE_DIR` | `<корінь репо>/model-bundle` | тека пакета моделі |
| `DEVICE` | `cpu` | `cpu`, `cuda`, `cuda:N`, `auto` |
| `THRESHOLD_METHOD` | `f1` | `f1`, `youden`, `spec90` (набір порогів для `is_detected`) |
| `TRIAGE_TARGET` | `0.95` | `0.95` або `0.98` — цільова чутливість сортування |
| `CLASSIFIER_BACKEND` | `onnx` | `onnx` або `torchscript` |
| `MAX_UPLOAD_MB` | `20` | ліміт розміру файлу |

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
docker build -t mediscan-inference services/inference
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
- `$env:CLASSIFIER_BACKEND = "torchscript"` — той самий паритет для TorchScript-класифікатора.
