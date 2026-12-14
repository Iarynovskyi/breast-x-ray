# Симулятор рентгенівського апарата

Бере PNG / JPEG, збирає з кожного окреме DICOM-дослідження (DX) і надсилає його в Orthanc через C-STORE.

## Встановлення

```bash
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
```

## Команди

```bash
# 5 знімків, зокрема повторні для тих самих пацієнтів
.venv/bin/python -m simulator send --source <тека NIH> --count 5 --followups --rate 3s

# знімок кожні 10 с до зупинки
.venv/bin/python -m simulator send --source <тека NIH> --count 0 --rate 10s

# без мережі, лише зберегти DICOM
.venv/bin/python -m simulator send --source <тека> --count 2 --dry-run --save-dir <тека для DICOM>
```

| Параметр | За замовчуванням | Що робить |
|---|---|---|
| `--source` | | тека з PNG / JPEG |
| `--csv` | шукається біля `--source` | `Data_Entry_2017.csv` |
| `--count` | 5 | скільки знімків, `0` без кінця |
| `--followups` | вимкнено | лише пацієнти з кількома знімками |
| `--per-patient` | 2 | знімків на пацієнта |
| `--backdate-followups` | увімкнено з `--followups` | попередні знімки датуються раніше |
| `--rate` | `10s` | інтервал |
| `--bits` | 8 | 8 або 16 |
| `--seed` | 2026 | вибір знімків |
| `--host`, `--port` | `localhost`, 4242 | адреса вузла |
| `--aet`, `--called-aet` | `SIMULATOR`, `MEDISCAN` | AE Title |

## Дані

Для демо використовується лише NIH ChestX-ray14: ліцензії MIMIC-CXR і CheXpert не дозволяють демонстрацію. У DICOM немає
справжніх ідентифікаторів: PatientID має вигляд `SIM-xxxxx`, PatientName `ANON^SIM`.

## Тести

```bash
.venv/bin/python -m pytest
```
