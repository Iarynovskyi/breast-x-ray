"""Вибір знімків: тека з PNG / JPEG і (необов'язково) Data_Entry_2017.csv NIH ChestX-ray14.

Без CSV кожен файл — окремий пацієнт, проєкція невідома (PA за замовчуванням).
З CSV — ViewPosition, піксельний крок і пацієнт NIH; режим follow-ups бере пацієнтів з кількома знімками.
"""

from __future__ import annotations

import csv
import random
from dataclasses import dataclass
from pathlib import Path

IMAGE_EXT = {".png", ".jpg", ".jpeg"}
NIH_CSV = "Data_Entry_2017.csv"


@dataclass(frozen=True)
class Shot:
    path: Path
    patient_key: str  # ключ пацієнта в джерелі (номер NIH або ім'я файлу); у DICOM не йде
    followup: int  # порядковий номер знімка пацієнта (NIH Follow-up #), 0 — перший
    view: str  # PA / AP / LL ...
    spacing: tuple[float, float] | None  # мм на піксель (рядок, стовпчик)
    labels: tuple[str, ...] = ()  # «Finding Labels» NIH (для перевірки демо); без CSV — порожньо


def find_images(source: Path) -> dict[str, Path]:
    """Ім'я файлу -> шлях (рекурсивно; у NIH знімки лежать у images_XXX/images/)."""
    out: dict[str, Path] = {}
    for p in source.rglob("*"):
        if p.suffix.lower() in IMAGE_EXT and p.is_file():
            out.setdefault(p.name, p)
    return out


def find_csv(source: Path, explicit: Path | None) -> Path | None:
    if explicit is not None:
        return explicit
    for d in (source, *list(source.parents)[:2]):
        if (d / NIH_CSV).exists():
            return d / NIH_CSV
    return None


def read_nih_csv(path: Path) -> list[dict]:
    """Позиційно: у заголовку NIH «OriginalImage[Width,Height]» розбито комою на дві колонки."""
    rows = []
    with path.open(newline="", encoding="utf-8") as f:
        reader = csv.reader(f)
        next(reader)
        for r in reader:
            if len(r) < 11:
                continue
            rows.append(
                {
                    "name": r[0],
                    "labels": tuple(x.strip() for x in r[1].split("|") if x.strip()),
                    "followup": int(r[2]),
                    "patient": r[3],
                    "view": r[6].strip().upper() or "PA",
                    "spacing": (float(r[10]), float(r[9])),
                }
            )
    return rows


def select(
    source: Path,
    count: int,
    followups: bool,
    per_patient: int,
    seed: int,
    csv_path: Path | None = None,
) -> list[Shot]:
    """Детермінований вибір (seed). followups=True: пацієнти з ≥ per_patient знімками, по per_patient знімків
    кожного в порядку Follow-up #; пацієнти чергуються (A1, B1, A2, B2), як у реальному потоці."""
    images = find_images(source)
    if not images:
        raise SystemExit(f"У {source} немає PNG / JPEG")
    rng = random.Random(seed)
    csv_file = find_csv(source, csv_path)
    if csv_file is None:
        if followups:
            raise SystemExit(f"Режим --followups потребує {NIH_CSV} (не знайдено біля {source}; задайте --csv)")
        names = sorted(images)
        rng.shuffle(names)
        return [Shot(images[n], n, 0, "PA", None) for n in names[:count]]

    rows = [r for r in read_nih_csv(csv_file) if r["name"] in images]
    if not rows:
        raise SystemExit(f"Жоден рядок {csv_file.name} не відповідає файлам у {source}")
    by_patient: dict[str, list[dict]] = {}
    for r in rows:
        by_patient.setdefault(r["patient"], []).append(r)
    for v in by_patient.values():
        v.sort(key=lambda r: r["followup"])

    def shot(r: dict) -> Shot:
        return Shot(images[r["name"]], r["patient"], r["followup"], r["view"], r["spacing"], r["labels"])

    if not followups:
        singles = sorted(by_patient)
        rng.shuffle(singles)
        return [shot(by_patient[p][0]) for p in singles[:count]]

    multi = sorted(p for p, v in by_patient.items() if len(v) >= per_patient)
    if not multi:
        raise SystemExit(f"Немає пацієнтів з ≥ {per_patient} знімками в {source}")
    rng.shuffle(multi)
    n_patients = max(1, -(-count // per_patient))
    chosen = [by_patient[p][:per_patient] for p in multi[:n_patients]]
    order = [shot(series[i]) for i in range(per_patient) for series in chosen if i < len(series)]
    return order[:count]
