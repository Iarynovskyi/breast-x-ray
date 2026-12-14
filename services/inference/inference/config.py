from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

_parents = Path(__file__).resolve().parents
DEFAULT_BUNDLE_DIR = (_parents[3] if len(_parents) > 3 else Path("/")) / "model-bundle"

THRESHOLD_METHODS = ("f1", "youden", "spec90")
TRIAGE_TARGETS = {"0.95": "sens_95", "0.98": "sens_98"}
BACKENDS = ("onnx", "torchscript")
DICOM_HISTEQ_MODES = ("auto", "always", "never")
DICOM_VOI_MODES = ("none", "apply")


@dataclass(frozen=True)
class Settings:
    bundle_dir: Path
    device: str
    threshold_method: str
    triage_target: str
    classifier_backend: str
    max_upload_mb: int
    dicom_histeq: str = "auto"
    dicom_voi: str = "none"

    @property
    def triage_key(self) -> str:
        return TRIAGE_TARGETS[self.triage_target]

    @classmethod
    def from_env(cls) -> Settings:
        s = cls(
            bundle_dir=Path(os.environ.get("BUNDLE_DIR") or DEFAULT_BUNDLE_DIR),
            device=os.environ.get("DEVICE", "cpu").strip().lower(),
            threshold_method=os.environ.get("THRESHOLD_METHOD", "f1").strip().lower(),
            triage_target=os.environ.get("TRIAGE_TARGET", "0.98").strip(),
            classifier_backend=os.environ.get("CLASSIFIER_BACKEND", "onnx").strip().lower(),
            max_upload_mb=int(os.environ.get("MAX_UPLOAD_MB", "20")),
            dicom_histeq=os.environ.get("DICOM_HISTEQ", "auto").strip().lower(),
            dicom_voi=os.environ.get("DICOM_VOI", "none").strip().lower(),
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
        if self.dicom_histeq not in DICOM_HISTEQ_MODES:
            raise ValueError(f"DICOM_HISTEQ має бути одним з {DICOM_HISTEQ_MODES}, отримано {self.dicom_histeq!r}")
        if self.dicom_voi not in DICOM_VOI_MODES:
            raise ValueError(f"DICOM_VOI має бути одним з {DICOM_VOI_MODES}, отримано {self.dicom_voi!r}")
