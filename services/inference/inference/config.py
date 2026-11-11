"""Налаштування з env (без pydantic-settings: залежності сервісу навмисно мінімальні)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

# services/inference/inference/config.py -> корінь репозиторію / model-bundle
DEFAULT_BUNDLE_DIR = Path(__file__).resolve().parents[3] / "model-bundle"

THRESHOLD_METHODS = ("f1", "youden", "spec90")
TRIAGE_TARGETS = {"0.95": "sens_95", "0.98": "sens_98"}
BACKENDS = ("onnx", "torchscript")


@dataclass(frozen=True)
class Settings:
    bundle_dir: Path
    device: str  # cpu | cuda | cuda:N | auto
    threshold_method: str  # f1 | youden | spec90 (рівні level завжди з f1 + spec90)
    triage_target: str  # "0.95" | "0.98" — цільова чутливість режиму сортування
    classifier_backend: str  # onnx | torchscript
    max_upload_mb: int

    @property
    def triage_key(self) -> str:
        return TRIAGE_TARGETS[self.triage_target]

    @classmethod
    def from_env(cls) -> Settings:
        s = cls(
            bundle_dir=Path(os.environ.get("BUNDLE_DIR") or DEFAULT_BUNDLE_DIR),
            device=os.environ.get("DEVICE", "cpu").strip().lower(),
            threshold_method=os.environ.get("THRESHOLD_METHOD", "f1").strip().lower(),
            triage_target=os.environ.get("TRIAGE_TARGET", "0.95").strip(),
            classifier_backend=os.environ.get("CLASSIFIER_BACKEND", "onnx").strip().lower(),
            max_upload_mb=int(os.environ.get("MAX_UPLOAD_MB", "20")),
        )
        s.validate()
        return s

    def validate(self) -> None:
        if self.threshold_method not in THRESHOLD_METHODS:
            raise ValueError(
                f"THRESHOLD_METHOD має бути одним з {THRESHOLD_METHODS}, отримано {self.threshold_method!r}"
            )
        if self.triage_target not in TRIAGE_TARGETS:
            raise ValueError(f"TRIAGE_TARGET має бути одним з {tuple(TRIAGE_TARGETS)}, отримано {self.triage_target!r}")
        if self.classifier_backend not in BACKENDS:
            raise ValueError(f"CLASSIFIER_BACKEND має бути одним з {BACKENDS}, отримано {self.classifier_backend!r}")
        if not (self.device in ("cpu", "cuda", "auto") or self.device.startswith("cuda:")):
            raise ValueError(f"DEVICE має бути cpu | cuda | cuda:N | auto, отримано {self.device!r}")
        if self.max_upload_mb <= 0:
            raise ValueError("MAX_UPLOAD_MB має бути додатним")
