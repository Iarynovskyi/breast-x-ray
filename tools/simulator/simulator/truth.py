"""Файл відповідності для перевірки демо на мітках NIH: StudyInstanceUID -> знімок NIH і його «Finding Labels».

Пишеться локально (за замовчуванням <репозиторій>/demo-truth/nih_truth.jsonl, тека в .gitignore), по рядку JSON на
надісланий знімок. Даних пацієнта немає: лише ім'я файлу NIH, мітки, проєкція і номер повторного знімка.
Читає його api (`pnpm demo:check`, панель «Мітки NIH (демо)» з DEMO_SHOW_TRUTH=true).
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

from .source import Shot

TRUTH_NAME = "nih_truth.jsonl"


def default_truth_file() -> Path | None:
    """<репозиторій>/demo-truth/nih_truth.jsonl, якщо симулятор запущено з репозиторію MediScan."""
    root = Path(__file__).resolve().parents[3]
    return root / "demo-truth" / TRUTH_NAME if (root / "docker-compose.yml").exists() else None


def truth_record(study_instance_uid: str, shot: Shot) -> dict:
    return {
        "study_instance_uid": study_instance_uid,
        "file": shot.path.name,
        "labels": list(shot.labels),
        "view": shot.view,
        "followup": shot.followup,
        "sent_at": datetime.now(UTC).isoformat(timespec="seconds"),
    }


def append_truth(path: Path, study_instance_uid: str, shot: Shot) -> bool:
    """Дописує рядок; без міток NIH (немає CSV) — нічого не пише."""
    if not shot.labels:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(truth_record(study_instance_uid, shot), ensure_ascii=False) + "\n")
    return True
