"""Інференс за пакетом моделі: analyze / heatmap / triage / health поверх runtime.Bundle.

Кроки analyze — ті самі, що Bundle.analyze (і `POST /api/analyze` дослідницького API), лише зображення
декодується один раз, а помилки входу відділено від внутрішніх (BadInput -> HTTP 400).
"""

from __future__ import annotations

import hashlib
import logging
import re
import threading
from typing import Any

import cv2
import numpy as np

from . import __version__
from .config import Settings
from .runtime import (
    SOURCE_MD5,
    Bundle,
    calibrate,
    decide,
    decode_image,
    denormalize,
    guard_verdict,
    preprocess,
    quality_warnings,
    show_cam_on_image,
)

log = logging.getLogger(__name__)

_ABS_PATH = re.compile(r"^([A-Za-z]:[\\/]|/|\\\\|~)")


class BadInput(ValueError):
    """Помилка у вхідних даних клієнта (HTTP 400)."""


def resolve_device(device: str) -> str:
    import torch

    if device == "auto":
        return "cuda" if torch.cuda.is_available() else "cpu"
    if device.startswith("cuda") and not torch.cuda.is_available():
        raise RuntimeError(f"DEVICE={device}, але CUDA недоступна (встановлено CPU-збірку torch або немає GPU)")
    return device


def strip_paths(obj: Any) -> Any:
    """Прибирає з model_card ключі *_path / *_dir і рядки, схожі на абсолютні шляхи."""
    if isinstance(obj, dict):
        return {
            k: strip_paths(v)
            for k, v in obj.items()
            if not (k.endswith(("_path", "_dir")) or (isinstance(v, str) and _ABS_PATH.match(v)))
        }
    if isinstance(obj, list):
        return [strip_paths(v) for v in obj if not (isinstance(v, str) and _ABS_PATH.match(v))]
    return obj


class InferenceService:
    def __init__(self, settings: Settings):
        self.settings = settings
        root = settings.bundle_dir
        if not (root / "model_card.json").exists():
            raise FileNotFoundError(f"Пакет моделі не знайдено: {root} (немає model_card.json). Задайте BUNDLE_DIR.")
        self.device = resolve_device(settings.device)
        self.bundle = Bundle(root, backend=settings.classifier_backend, device=self.device)
        b = self.bundle
        if settings.threshold_method not in b.thr["sets"]:
            raise ValueError(f"У thresholds.json немає набору {settings.threshold_method!r}: {list(b.thr['sets'])}")
        b.thr["active"] = settings.threshold_method
        self.triage_key: str | None = None
        if b.triage is not None:
            if settings.triage_key not in b.triage["thresholds"]:
                raise ValueError(f"У triage.json немає порогу {settings.triage_key!r}: {list(b.triage['thresholds'])}")
            self.triage_key = settings.triage_key
        else:
            log.warning("У пакеті немає triage.json — поле triage буде null")
        runtime_file = root / "bundle_runtime.py"
        self.runtime_in_sync = (
            runtime_file.exists() and hashlib.md5(runtime_file.read_bytes()).hexdigest() == SOURCE_MD5
        )
        if not self.runtime_in_sync:
            log.warning(
                "bundle_runtime.py у пакеті відрізняється від копії в сервісі (inference/runtime.py) — "
                "перенесіть зміни й перезапустіть тест паритету"
            )
        self.max_bytes = settings.max_upload_mb * 1024 * 1024
        # Інференс серіалізовано: це CPU-bound робота, а паралельність обмежує API (черга 1–2 запити).
        self._lock = threading.Lock()

    # ------------------------------------------------------------------ завантаження
    def warmup(self) -> None:
        """Завантажує всі моделі одразу, щоб перший запит не чекав лінивого завантаження."""
        b = self.bundle
        if b.backend == "onnx":
            _ = b.ort_session
        _ = b.torchscript  # Grad-CAM потрібен завжди
        if b.nlp is not None:
            _ = b.decoder

    # ------------------------------------------------------------------ вхід
    def decode(self, data: bytes) -> np.ndarray:
        if not data:
            raise BadInput("Порожній файл")
        if len(data) > self.max_bytes:
            raise BadInput(f"Файл більший за {self.settings.max_upload_mb} MB")
        try:
            return decode_image(data)
        except ValueError as e:
            raise BadInput(str(e)) from e

    # ------------------------------------------------------------------ операції
    def analyze(self, data: bytes, debug: bool = False) -> dict[str, Any]:
        rgb = self.decode(data)
        b = self.bundle
        with self._lock:
            x = preprocess(rgb, b.spec)
            out = b.classify(x)
            probs = calibrate(out["logits"], b.calib, b.names)[0]
            rows = decide(probs, b.thr, b.labels)
            levels = {r["name_en"]: r["level"] for r in rows}
            text, removed, raw = b.report(out, levels)
        warnings = quality_warnings(rgb, b.guard) if b.guard.get("enabled", True) else []
        ood = b.view_detector.scores(out["pooled"][0]) if b.view_detector is not None else None
        res: dict[str, Any] = {
            "status": "success",
            "global_report": text,
            "predictions": rows,
            "removed_sentences": removed,
        }
        res.update(guard_verdict(warnings, ood, b.guard))
        res["triage"] = self.triage(probs, unreliable=res["unreliable"])
        if debug:
            res["_debug"] = {"x": x, "logits": out["logits"][0], "probs": probs, "raw_report": raw, "ood": ood}
        return res

    def triage(self, probs: np.ndarray, unreliable: bool) -> dict[str, Any] | None:
        if self.triage_key is None:
            return None
        t = self.bundle.triage_decision(probs, self.triage_key)
        # Ненадійний вхід (поганий знімок / не фронтальна рентгенограма) ніколи не відкладаємо.
        deferrable = t["deferrable"] and not unreliable
        return {
            "score": t["score"],
            "threshold": t["threshold"],
            "decision": "deferrable" if deferrable else "review",
            "target_sensitivity": float(self.settings.triage_target),
        }

    def cam(self, data: bytes, disease_id: int) -> tuple[np.ndarray, np.ndarray]:
        """-> (вхідний тензор [1, 3, S, S], CAM [S, S] у [0, 1])."""
        n = len(self.bundle.names)
        if not 0 <= int(disease_id) < n:
            raise BadInput(f"disease_id має бути в межах 0..{n - 1}")
        rgb = self.decode(data)
        with self._lock:
            x = preprocess(rgb, self.bundle.spec)
            return x, self.bundle.gradcam(x, int(disease_id))

    def heatmap_png(self, data: bytes, disease_id: int) -> bytes:
        x, cam = self.cam(data, disease_id)
        vis = show_cam_on_image(denormalize(x, self.bundle.spec), cam)
        ok, buf = cv2.imencode(".png", cv2.cvtColor(vis, cv2.COLOR_RGB2BGR))
        if not ok:
            raise RuntimeError("Не вдалося закодувати PNG")
        return buf.tobytes()

    def health(self) -> dict[str, Any]:
        b = self.bundle
        return {
            "status": "ok",
            "version": __version__,
            "device": self.device,
            "classifier_backend": b.backend,
            "threshold_method": b.thr["active"],
            "triage_target": float(self.settings.triage_target) if self.triage_key else None,
            "nlp_loaded": b.nlp is not None,
            "runtime_in_sync": self.runtime_in_sync,
            "model_card": strip_paths(b.card),
        }
