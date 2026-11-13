"""python -m simulator send --source <тека з PNG/JPG> --rate 10s --host localhost --port 4242 [--followups] [--bits 16]

Приклади:
  # 5 знімків NIH, з них 2 повторні (follow-up) для 2 пацієнтів — порівняння з попереднім знімком;
  # попередні знімки датуються на добу раніше (--no-backdate-followups — усі сьогоднішньою датою)
  python -m simulator send --source D:/data/nih-cxr14 --count 5 --followups --rate 3s
  # потік «як з апарата»: знімок кожні 10 с, доки не зупините (Ctrl+C)
  python -m simulator send --source D:/data/nih-cxr14 --count 0 --rate 10s
  # 16-бітні DICOM (значення × 257) — повний шлях конвертації 12–16 біт
  python -m simulator send --source D:/data/nih-cxr14 --count 3 --bits 16
"""

from __future__ import annotations

import argparse
import logging
import re
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

from .build import build, load_gray, sim_patient_id, to_bytes
from .send import StoreError, echo, make_ae, store
from .source import select
from .truth import append_truth, default_truth_file

log = logging.getLogger("simulator")

_RATE = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*(ms|s|m)?\s*$")


def parse_rate(text: str) -> float:
    """'10s' / '500ms' / '2m' / '3' (секунди) -> секунди."""
    m = _RATE.match(text)
    if not m:
        raise argparse.ArgumentTypeError(f"інтервал: очікується 10s, 500ms, 2m або число секунд, отримано {text!r}")
    value, unit = float(m.group(1)), m.group(2) or "s"
    return value / 1000 if unit == "ms" else value * 60 if unit == "m" else value


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="simulator", description="Симулятор рентгенівського апарата (DICOM C-STORE)")
    sub = p.add_subparsers(dest="command", required=True)
    s = sub.add_parser("send", help="надіслати знімки на вузол DICOM")
    s.add_argument("--source", type=Path, required=True, help="тека з PNG / JPEG (рекурсивно), напр. NIH ChestX-ray14")
    s.add_argument(
        "--csv", type=Path, default=None, help="Data_Entry_2017.csv (за замовчуванням шукається біля --source)"
    )
    s.add_argument(
        "--rate", type=parse_rate, default=10.0, help="інтервал між знімками: 10s, 500ms, 2m (за замовч. 10s)"
    )
    s.add_argument("--count", type=int, default=5, help="скільки знімків надіслати; 0 — без кінця (за замовч. 5)")
    s.add_argument("--followups", action="store_true", help="лише пацієнти з кількома знімками, по черзі (A1, B1, A2…)")
    s.add_argument("--per-patient", type=int, default=2, help="знімків на пацієнта в режимі --followups (за замовч. 2)")
    s.add_argument(
        "--backdate-followups",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="попередні знімки пацієнта датуються на 1 добу раніше за кожен наступний "
        "(за замовч. увімкнено з --followups; --no-backdate-followups — вимкнути)",
    )
    s.add_argument("--bits", type=int, choices=(8, 16), default=8, help="8 (за замовч.) або 16 (значення × 257)")
    s.add_argument("--seed", type=int, default=2026, help="seed вибору знімків (детермінований)")
    s.add_argument("--host", default="localhost")
    s.add_argument("--port", type=int, default=4242)
    s.add_argument("--aet", default="SIMULATOR", help="AE Title симулятора (calling)")
    s.add_argument("--called-aet", default="MEDISCAN", help="AE Title вузла (called)")
    s.add_argument("--dry-run", action="store_true", help="лише зібрати DICOM і показати план, без мережі")
    s.add_argument("--save-dir", type=Path, default=None, help="зберегти згенеровані DICOM у теку (не в репозиторій)")
    s.add_argument(
        "--truth-file",
        type=Path,
        default=None,
        help="куди дописувати відповідність StudyInstanceUID -> знімок NIH і його мітки (для pnpm demo:check); "
        "за замовч. <репозиторій>/demo-truth/nih_truth.jsonl (поза git)",
    )
    s.add_argument("--no-truth", action="store_true", help="не писати файл відповідності")
    return p


def backdate_days(patient_keys: list[str]) -> list[int]:
    """Скільки діб відняти від дати кожного знімка: стільки, скільки в черзі ще наступних знімків того самого
    пацієнта. A1, B1, A2, B2 -> 1, 1, 0, 0: останній знімок пацієнта — сьогодні, попередній — учора і т. д.
    Так у демо картка показує «порівняно з 10.11», а не з сьогоднішнім часом."""
    return [patient_keys[i + 1 :].count(k) for i, k in enumerate(patient_keys)]


def run_send(args: argparse.Namespace) -> int:
    endless = args.count == 0
    batch = args.count if not endless else 1000
    shots = select(args.source, batch, args.followups, args.per_patient, args.seed, args.csv)
    backdate = args.followups if args.backdate_followups is None else args.backdate_followups
    days_back = backdate_days([s.patient_key for s in shots]) if backdate else [0] * len(shots)
    patients = {k: i + 1 for i, k in enumerate(dict.fromkeys(s.patient_key for s in shots))}
    log.info(
        "Знімків: %s, пацієнтів: %d, інтервал %.1f с, %d біт, вузол %s@%s:%d",
        "∞" if endless else len(shots),
        len(patients),
        args.rate,
        args.bits,
        args.called_aet,
        args.host,
        args.port,
    )
    ae = make_ae(args.aet)
    if not args.dry_run:
        try:
            echo(ae, args.host, args.port, args.called_aet)
        except StoreError as e:
            log.error("%s. Чи запущено Orthanc (docker compose up -d orthanc)?", e)
            return 2
    if args.save_dir:
        args.save_dir.mkdir(parents=True, exist_ok=True)
    truth_file = None if args.no_truth or args.dry_run else (args.truth_file or default_truth_file())
    sent = failed = 0
    i = 0
    try:
        while True:
            shot = shots[i % len(shots)]
            back = days_back[i % len(shots)]
            ds = build(
                load_gray(shot.path),
                patient_id=sim_patient_id(shot.patient_key),
                view=shot.view,
                spacing=shot.spacing,
                bits=args.bits,
                now=datetime.now() - timedelta(days=back),
            )
            label = f"[{i + 1}{'' if endless else '/' + str(len(shots))}] пацієнт {patients[shot.patient_key]}"
            label += f", знімок {shot.followup + 1 if args.followups else 1}, {shot.view}, {ds.Rows}×{ds.Columns}"
            if back:
                label += f", дата −{back} доб."
            if args.save_dir:
                (args.save_dir / f"{i + 1:04d}.dcm").write_bytes(to_bytes(ds))
            if args.dry_run:
                log.info("%s — dry-run", label)
            else:
                try:
                    store(ae, ds, args.host, args.port, args.called_aet)
                    sent += 1
                    if truth_file is not None:
                        append_truth(truth_file, str(ds.StudyInstanceUID), shot)
                    log.info("%s — надіслано", label)
                except StoreError as e:
                    failed += 1
                    log.error("%s — помилка: %s", label, e)
            i += 1
            if not endless and i >= len(shots):
                break
            time.sleep(args.rate)
    except KeyboardInterrupt:
        log.info("Зупинено")
    log.info("Готово: надіслано %d, помилок %d", sent, failed)
    if truth_file is not None and sent and any(s.labels for s in shots):
        log.info("Мітки NIH для перевірки демо: %s", truth_file)
    return 1 if failed else 0


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    logging.getLogger("pynetdicom").setLevel(logging.WARNING)
    args = parser().parse_args(argv)
    if args.command == "send":
        return run_send(args)
    return 2
