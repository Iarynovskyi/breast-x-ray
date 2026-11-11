"""Спільні фікстури. Пакет моделі — BUNDLE_DIR (за замовчуванням <repo>/model-bundle), еталони — GOLDEN_DIR.
Без пакета тести, яким потрібна модель, пропускаються."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from inference.config import DEFAULT_BUNDLE_DIR, Settings

# Рядки звіту про паритет: test_parity.py додає сюди виміри по кожному еталону.
PARITY_ROWS: list[dict] = []
# Рядки паритету DICOM: test_dicom_parity.py.
DICOM_ROWS: list[dict] = []


def bundle_dir() -> Path:
    return Path(os.environ.get("BUNDLE_DIR") or DEFAULT_BUNDLE_DIR)


@pytest.fixture(scope="session")
def settings() -> Settings:
    root = bundle_dir()
    if not (root / "model_card.json").exists():
        pytest.skip(f"Пакет моделі не знайдено: {root} (задайте BUNDLE_DIR)")
    # Паритет перевіряється з налаштуваннями еталонів: CPU, f1; решта — дефолти сервісу.
    s = Settings(
        bundle_dir=root,
        device="cpu",
        threshold_method="f1",
        triage_target="0.95",
        classifier_backend=os.environ.get("CLASSIFIER_BACKEND", "onnx"),
        max_upload_mb=20,
    )
    s.validate()
    return s


@pytest.fixture(scope="session")
def service(settings):
    from inference.service import InferenceService

    svc = InferenceService(settings)
    svc.warmup()
    return svc


@pytest.fixture(scope="session")
def client(service):
    from fastapi.testclient import TestClient

    from inference.main import create_app

    with TestClient(create_app(service=service)) as c:
        yield c


def pytest_terminal_summary(terminalreporter, exitstatus, config):
    _parity_table(terminalreporter)
    _dicom_table(terminalreporter)


def _dicom_table(tr) -> None:
    if not DICOM_ROWS:
        return
    tr.section("Паритет DICOM -> JPEG-шлях")
    tr.write_line(
        f"{'вхід / варіант':<34}{'Δ препроц':>10}{'Δ logits':>10}{'Δ probs':>10}{'Δ ood':>10}{'corr маски':>11}"
        f"  render рішення звіт попер =JPEG  Δprobs від JPEG  OK"
    )
    yn = lambda v: "так" if v else "НІ"  # noqa: E731
    for r in DICOM_ROWS:
        vs = "" if r["vs_jpeg"] is None else f"{r['vs_jpeg']:.1e}"
        tr.write_line(
            f"{r['id']:<34}{r['x']:>10.1e}{r['logits']:>10.1e}{r['probs']:>10.1e}{r['ood']:>10.1e}"
            f"{r['mask_corr']:>11.6f}  {yn(r['render']):<7}{yn(r['decisions']):<8}{yn(r['report']):<5}"
            f"{yn(r['warnings']):<6}{yn(r['as_jpeg']):<6}{vs:>15}  {'✓' if r['ok'] else '✗'}"
        )
    tr.write_line(f"Випадків: {len(DICOM_ROWS)}, зелених: {sum(r['ok'] for r in DICOM_ROWS)}")


def _parity_table(tr) -> None:
    if not PARITY_ROWS:
        return
    tr.section("Паритет з еталонами етапу A")
    head = (
        f"{'вхід':<26}{'Δ препроц':>11}{'Δ logits':>10}{'Δ probs':>10}{'Δ ood':>10}"
        f"{'corr CAM':>10}{'Δ CAM':>10}{'corr PNG':>10}  рішення звіт попер  OK"
    )
    tr.write_line(head)
    for r in PARITY_ROWS:
        tr.write_line(
            f"{r['id']:<26}{r['x']:>11.1e}{r['logits']:>10.1e}{r['probs']:>10.1e}{r['ood']:>10.1e}"
            f"{r['cam_corr']:>10.6f}{r['cam_maxdiff']:>10.1e}{r['png_corr']:>10.6f}  "
            f"{'так' if r['decisions'] else 'НІ':<8}{'так' if r['report'] else 'НІ':<5}"
            f"{'так' if r['warnings'] else 'НІ':<6}{'✓' if r['ok'] else '✗'}"
        )
    tr.write_line(f"Еталонів: {len(PARITY_ROWS)}, зелених: {sum(r['ok'] for r in PARITY_ROWS)}")
