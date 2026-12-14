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
    patient_key: str
    followup: int
    view: str
    spacing: tuple[float, float] | None
    labels: tuple[str, ...] = ()


def find_images(source: Path) -> dict[str, Path]:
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


def norm_patient(p: str | int) -> str:
    return str(int(str(p).strip())) if str(p).strip().isdigit() else str(p).strip()


def select(
    source: Path,
    count: int,
    followups: bool,
    per_patient: int,
    seed: int,
    csv_path: Path | None = None,
    include_patients: list[str] | None = None,
    exclude_patients: list[str] | None = None,
) -> list[Shot]:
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
    include = [norm_patient(p) for p in include_patients or []]
    include = [p for p in dict.fromkeys(include) if p in by_patient and len(by_patient[p]) >= per_patient]
    exclude = {norm_patient(p) for p in exclude_patients or []}
    rest = [p for p in multi if p not in exclude and p not in include]
    order = rest[: max(0, n_patients - len(include))] + include[:n_patients]
    chosen = [by_patient[p][:per_patient] for p in order]
    order = [shot(series[i]) for i in range(per_patient) for series in chosen if i < len(series)]
    return order[:count]
