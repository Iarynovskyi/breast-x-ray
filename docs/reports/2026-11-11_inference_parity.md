# Етап B, крок 1: сервіс інференсу і паритет з еталонами (11.11.2026)

Таск — `docs/tasks/2026-11-11_app_repo_skeleton.md`, крок 1. Нічого не закомічено. Ваги, пакет і знімки — поза git.

**Коротко.**
- **Паритет — 12 з 12 еталонів** етапу A з обома бекендами класифікатора (ONNX і TorchScript). Усі допуски таску
  виконано із запасом, жоден не послаблено.
- Препроцесинг побітовий (Δ = 0). Рішення, рівні, текст звіту, вирізані речення, попередження й `unreliable`
  збігаються точно.
- `ruff check` і `ruff format --check` — чисто. 29 тестів зелені за 48 с на CPU.
- Сервіс стартує командою з `services/inference/README.md`. Моделі завантажуються за ~20 с.
- `mediscan` у середовищі сервісу не встановлено, і це перевіряє тест.

## 1. Що зроблено (`services/inference/`)

| Файл | Що всередині |
|---|---|
| `inference/runtime.py` | копія `model-bundle/bundle_runtime.py` (md5 `4de01c12…`). Змінено лише вибір пристрою, арифметика та сама |
| `inference/service.py` | `analyze` / `heatmap_png` / `triage` / `health` поверх `Bundle`; помилки входу → 400 |
| `inference/main.py` | FastAPI: `POST /v1/analyze`, `POST /v1/heatmap` (PNG), `GET /v1/health` |
| `inference/schemas.py` | DTO як у дослідницькому API + `TriageDTO` |
| `inference/config.py` | env: `BUNDLE_DIR`, `DEVICE`, `THRESHOLD_METHOD`, `TRIAGE_TARGET` (+ `CLASSIFIER_BACKEND`, `MAX_UPLOAD_MB`) |
| `tests/test_parity.py` | паритет з еталонами (`GOLDEN_DIR`; не задано — skip), таблиця розбіжностей у підсумку pytest |
| `tests/test_api.py` | контракт ендпоінтів: 400 на не-зображення / порожній / завеликий файл / поганий `disease_id`, health без шляхів, triage |
| `Dockerfile`, `.dockerignore` | python:3.12-slim, CPU-torch, пакет монтується томом у `/models`, не root |
| `requirements*.txt`, `pyproject.toml` | точні версії (див. розд. 3), налаштування ruff — як у дослідницькому репо |

Зміни в `runtime.py` проти `bundle_runtime.py`:
- `Bundle(device=...)`: TorchScript-моделі й тензори на `device`; onnxruntime бере CUDA-провайдер, якщо він є;
- параметри TorchScript-класифікатора заморожено (`requires_grad = False`). Градієнт Grad-CAM рахується за картою
  ознак, тож результат той самий, але градієнти не накопичуються в спільних вагах між запитами.

Під час старту сервіс порівнює md5 `bundle_runtime.py` у пакеті з тим, з якого зроблено копію. Результат видно в
`/v1/health` як `runtime_in_sync`. Якщо пакет перезібрати зі зміненим runtime, це буде видно одразу.

## 2. Паритет

`GOLDEN_DIR = D:\diploma\breast-x-ray-analysis\BE\export\golden` (12 входів: 10 strict_val + 2 синтетичні), CPU.

Як перевіряється кожен еталон:
- тензор, logits і ймовірності — прямо через кроки сервісу;
- уся решта — через HTTP (`TestClient`): `/v1/analyze` і `/v1/heatmap` для обох класів CAM з `manifest.json`.

**ONNX (за замовчуванням):**

| вхід | Δ препроц | Δ logits | Δ probs | Δ ood | corr CAM | Δ CAM | corr PNG | рішення | звіт | попер. |
|---|---|---|---|---|---|---|---|---|---|---|
| val_00 | 0 | 1.3e-6 | 3.0e-7 | 1.9e-10 | 1.000000 | 2.4e-7 | 0.99957 | ✓ | ✓ | ✓ |
| val_01 | 0 | 4.8e-7 | 1.5e-7 | 1.8e-10 | 1.000000 | 1.8e-7 | 0.99956 | ✓ | ✓ | ✓ |
| val_02 | 0 | 7.7e-7 | 1.5e-7 | 4.5e-11 | 1.000000 | 3.0e-7 | 0.99964 | ✓ | ✓ | ✓ |
| val_03 | 0 | 2.6e-6 | 5.4e-7 | 3.3e-9 | 1.000000 | 2.4e-7 | 0.99952 | ✓ | ✓ | ✓ |
| val_04 | 0 | 1.2e-6 | 2.2e-7 | 3.1e-9 | 1.000000 | 4.2e-7 | 0.99955 | ✓ | ✓ | ✓ |
| val_05 | 0 | 1.1e-6 | 2.4e-7 | 2.8e-11 | 1.000000 | 3.0e-7 | 0.99975 | ✓ | ✓ | ✓ |
| val_06 | 0 | 2.9e-6 | 2.7e-7 | 4.6e-10 | 1.000000 | 3.6e-7 | 0.99958 | ✓ | ✓ | ✓ |
| val_07 | 0 | 1.3e-6 | 4.8e-7 | 1.4e-11 | 1.000000 | 2.0e-7 | 0.99952 | ✓ | ✓ | ✓ |
| val_08 | 0 | 9.5e-7 | 3.0e-7 | 3.2e-9 | 1.000000 | 6.0e-7 | 0.99938 | ✓ | ✓ | ✓ |
| val_09 | 0 | 1.1e-6 | 3.3e-7 | 6.4e-8 | 1.000000 | 1.8e-7 | 0.99945 | ✓ | ✓ | ✓ |
| synthetic_gray | 0 | 5.7e-7 | 1.3e-7 | 1.1e-6 | 1.000000 | 1.0e-6 | 0.99979 | ✓ | ✓ | ✓ |
| synthetic_rot_noise | 0 | 4.6e-7 | 1.8e-7 | 9.1e-9 | 1.000000 | 3.1e-7 | 0.99940 | ✓ | ✓ | ✓ |
| **максимум / мінімум** | **0** | **2.9e-6** | **5.4e-7** | **1.1e-6** | **1.000000** | **1.0e-6** | **0.99938** | 12/12 | 12/12 | 12/12 |

**TorchScript** (`CLASSIFIER_BACKEND=torchscript`):
- Δ препроцесинг 0, Δ logits ≤ 2.4e-7, Δ probs ≤ 1.2e-7, Δ ood 0;
- CAM і PNG ті самі, що з ONNX (Grad-CAM в обох випадках іде через TorchScript);
- 12/12.

Допуски таску проти виміряного (найгірший випадок, ONNX):

| Перевірка | Допуск | Виміряно |
|---|---|---|
| тензор після препроцесингу | max\|Δ\| ≤ 1e-4 | 0 (побітово) |
| probs | max\|Δ\| ≤ 1e-4 | 5.4e-7 (і `probs.npy`, і `probability` у відповіді) |
| `is_detected`, `level` | точно | точно; також `threshold`, назви й порядок `predictions` |
| текст звіту, `removed_sentences` | точно | точно |
| heatmap | кореляція ≥ 0.99 | маска CAM 1.000000 (max\|Δ\| 1e-6); готовий PNG проти JPEG еталона 0.9994 |
| `input_warnings` | точно | точно; також `unreliable` |
| logits (додатково) | ≤ 1e-4 | 2.9e-6 |
| `ood_score` (додатково) | ≤ 1e-4 | 1.1e-6 |

Кореляція PNG трохи нижча за 1.0, бо еталон — JPEG зі стисненням із втратами. Тому числовим критерієм є маска CAM,
як і рекомендував звіт етапу A.

Числа збігаються зі звітом етапу A (ONNX у чистому venv: logits 2.9e-6, ймовірності 5.4e-7, CAM 1.0e-6). Шукати
причини розбіжностей (порядок каналів, інтерполяція, pad) не довелося.

## 3. Середовище

`services/inference/.venv` (у `.gitignore`):
- Python 3.12.10;
- numpy 2.5.4, opencv-python-headless 5.0.0.93, onnxruntime 1.31.1, torch 2.15.0+cpu;
- fastapi 0.162.4, uvicorn 0.54.0, pydantic 2.14.3, python-multipart 0.0.33;
- для розробки: pytest 9.2.0, httpx 0.28.1, ruff 0.17.4.

`python-multipart` — єдина залежність поза списком таску: без неї FastAPI не приймає `File` / `Form`.

## 4. Рішення, які варто підтвердити

1. **Triage для ненадійного входу.** Якщо `unreliable = true`, `decision` завжди `"review"`, навіть коли
   `score < threshold`. Поганий знімок або не фронтальну рентгенограму сортування не повинне «відпускати». Еталонів
   це не зачіпає: у них triage немає.
2. **Додаткові env** `CLASSIFIER_BACKEND` (onnx | torchscript) і `MAX_UPLOAD_MB` (20). Обидва мають дефолти.
3. **`/v1/health`** повертає `model_card` цілком, крім ключів `*_path` / `*_dir` і рядків, схожих на абсолютні шляхи.
   У поточній картці таких немає. Додатково health містить `device`, `version`, `classifier_backend`,
   `threshold_method`, `triage_target`, `nlp_loaded` і `runtime_in_sync`.
4. **Інференс серіалізовано** одним lock-ом: це CPU-bound робота, а паралельність обмежує API (1–2 запити).

## 5. Що не перевірено / відомі обмеження

- **Docker:** на цій машині Docker не встановлено, образ не збирався. Dockerfile написано, але не перевірено.
- **CUDA:** у venv CPU-збірка torch, тож гілка `DEVICE=cuda` не запускалась. Паритет доведено лише на CPU.
- **Вади захисту входу з етапу A відтворено як є** (так вимагає паритет):
  - однотонне сіре зображення: лише warning-и, `unreliable = false`, звіт генерується. Triage на ньому дає `review`
    (score 0.81);
  - шум на градієнті: жодного попередження.
  Виправляти окремим кроком, з новими еталонами.
- `torch.jit.load` у torch 2.15 позначено як deprecated (попередження під час старту). Поки працює.
- Звіт етапу A каже, що `BE/export/_smoke_venv/` видалено, але тека досі є в дослідницькому репо. Не чіпав.

## 6. Команди

```powershell
cd services/inference
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m uvicorn inference.main:app --host 127.0.0.1 --port 8001     # старт сервісу
$env:GOLDEN_DIR = "D:\diploma\breast-x-ray-analysis\BE\export\golden"
.venv\Scripts\python -X utf8 -m pytest                                               # 29 тестів, таблиця паритету
$env:CLASSIFIER_BACKEND = "torchscript"; .venv\Scripts\python -X utf8 -m pytest      # те саме для TorchScript
.venv\Scripts\ruff check . ; .venv\Scripts\ruff format --check .
```
