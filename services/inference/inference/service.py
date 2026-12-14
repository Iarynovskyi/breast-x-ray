from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from . import __version__, dicom, dicom_out, guard
from .config import THRESHOLD_METHODS, TRIAGE_TARGETS, Settings
from .runtime import (
    COMPATIBLE_SOURCE_MD5,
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
    pass


def resolve_device(device: str) -> str:
    import torch

    if device == "auto":
        return "cuda" if torch.cuda.is_available() else "cpu"
    if device.startswith("cuda") and not torch.cuda.is_available():
        raise RuntimeError(f"DEVICE={device}, але CUDA недоступна (встановлено CPU-збірку torch або немає GPU)")
    return device


def strip_paths(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {
            k: strip_paths(v)
            for k, v in obj.items()
            if not (k.endswith(("_path", "_dir")) or (isinstance(v, str) and _ABS_PATH.match(v)))
        }
    if isinstance(obj, list):
        return [strip_paths(v) for v in obj if not (isinstance(v, str) and _ABS_PATH.match(v))]
    return obj


def load_class_stats(root: Path) -> dict[str, dict[str, Any]] | None:
    f = root / "class_stats.json"
    if not f.exists():
        return None
    try:
        data = json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        log.warning("class_stats.json не прочитано: %s", e)
        return None
    out: dict[str, dict[str, Any]] = {}
    for name, v in data.items() if isinstance(data, dict) else []:
        prev = v.get("prevalence") if isinstance(v, dict) else None
        if isinstance(prev, (int, float)) and 0 < float(prev) < 1:
            out[str(name)] = {"prevalence": float(prev), "source": str(v.get("source", ""))}
    return out or None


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
            log.warning("У пакеті немає triage.json, поле triage буде null")
        runtime_file = root / "bundle_runtime.py"
        self.runtime_in_sync = (
            runtime_file.exists() and hashlib.md5(runtime_file.read_bytes()).hexdigest() in COMPATIBLE_SOURCE_MD5
        )
        if not self.runtime_in_sync:
            log.warning(
                "bundle_runtime.py у пакеті відрізняється від копії в сервісі (inference/runtime.py): "
                "перенесіть зміни й перезапустіть тест паритету"
            )
        self.class_stats = load_class_stats(root)
        self.max_bytes = settings.max_upload_mb * 1024 * 1024
        self._lock = threading.Lock()

    def warmup(self) -> None:
        b = self.bundle
        if b.backend == "onnx":
            _ = b.ort_session
        _ = b.torchscript
        if b.nlp is not None:
            _ = b.decoder
        if b.xray_spec:
            b.p_not_xray(np.zeros((64, 64, 3), np.uint8))

    def _check_size(self, data: bytes) -> None:
        if not data:
            raise BadInput("Порожній файл")
        if len(data) > self.max_bytes:
            raise BadInput(f"Файл більший за {self.settings.max_upload_mb} MB")

    def decode(self, data: bytes) -> np.ndarray:
        self._check_size(data)
        try:
            return decode_image(data)
        except ValueError as e:
            raise BadInput(str(e)) from e

    def decode_dicom(self, data: bytes) -> dicom.DicomImage:
        self._check_size(data)
        try:
            return dicom.dicom_to_image(data, histeq=self.settings.dicom_histeq, voi=self.settings.dicom_voi)
        except dicom.DicomError as e:
            raise BadInput(str(e)) from e

    def load(self, data: bytes, kind: str = "auto") -> np.ndarray:
        self._check_size(data)
        if kind == "dicom" or dicom.is_dicom(data):
            return self.decode_dicom(data).rgb
        return self.decode(data)

    def options(self, threshold_method: str | None, triage_target: str | None) -> tuple[str, str]:
        method = (threshold_method or self.settings.threshold_method).strip().lower()
        target = (triage_target or self.settings.triage_target).strip()
        if method not in THRESHOLD_METHODS or method not in self.bundle.thr["sets"]:
            raise BadInput(f"threshold_method має бути одним з {THRESHOLD_METHODS}")
        if target not in TRIAGE_TARGETS:
            raise BadInput(f"triage_target має бути одним з {tuple(TRIAGE_TARGETS)}")
        return method, target

    def analyze(
        self, data: bytes, debug: bool = False, threshold_method: str | None = None, triage_target: str | None = None
    ) -> dict[str, Any]:
        return self.analyze_rgb(self.decode(data), debug, *self.options(threshold_method, triage_target))

    def analyze_dicom(
        self, data: bytes, debug: bool = False, threshold_method: str | None = None, triage_target: str | None = None
    ) -> dict[str, Any]:
        opts = self.options(threshold_method, triage_target)
        img = self.decode_dicom(data)
        res = self.analyze_rgb(img.rgb, debug, *opts)
        h, w = img.rgb.shape[:2]
        res["image"] = {"width": int(w), "height": int(h)}
        res["dicom"] = img.info
        return res

    def analyze_rgb(
        self,
        rgb: np.ndarray,
        debug: bool = False,
        threshold_method: str | None = None,
        triage_target: str | None = None,
    ) -> dict[str, Any]:
        b = self.bundle
        method, target = self.options(threshold_method, triage_target)
        thr = {**b.thr, "active": method}
        warnings = quality_warnings(rgb, b.guard) if b.guard.get("enabled", True) else []
        warnings = guard.apply(warnings, rgb)
        with self._lock:
            x = preprocess(rgb, b.spec)
            out = b.classify(x)
            probs = calibrate(out["logits"], b.calib, b.names)[0]
            rows = decide(probs, thr, b.labels)
            ood = b.view_detector.scores(out["pooled"][0]) if b.view_detector is not None else None
            xray = b.xray_check(rgb)
            verdict = guard_verdict(warnings, ood, b.guard, xray)
            text, removed, raw = "", [], ""
            if not verdict["unreliable"]:
                text, removed, raw = b.report(out, {r["name_en"]: r["level"] for r in rows})
        res: dict[str, Any] = {
            "status": "success",
            "global_report": text,
            "predictions": rows,
            "removed_sentences": removed,
        }
        res.update(verdict)
        res["threshold_method"] = method
        res["triage"] = self.triage(probs, unreliable=res["unreliable"], target=target)
        if debug:
            res["_debug"] = {
                "x": x,
                "logits": out["logits"][0],
                "probs": probs,
                "raw_report": raw,
                "ood": ood,
                "xray": xray,
            }
        return res

    def triage(self, probs: np.ndarray, unreliable: bool, target: str | None = None) -> dict[str, Any] | None:
        if self.triage_key is None:
            return None
        target = target or self.settings.triage_target
        t = self.bundle.triage_decision(probs, TRIAGE_TARGETS[target])
        deferrable = t["deferrable"] and not unreliable
        return {
            "score": t["score"],
            "threshold": t["threshold"],
            "decision": "deferrable" if deferrable else "review",
            "target_sensitivity": float(target),
        }

    def cam(self, data: bytes, disease_id: int, kind: str = "auto") -> tuple[np.ndarray, np.ndarray]:
        x, cam, _ = self._cam(data, disease_id, kind)
        return x, cam

    def _cam(self, data: bytes, disease_id: int, kind: str) -> tuple[np.ndarray, np.ndarray, tuple[int, int]]:
        n = len(self.bundle.names)
        if not 0 <= int(disease_id) < n:
            raise BadInput(f"disease_id має бути в межах 0..{n - 1}")
        rgb = self.load(data, kind)
        with self._lock:
            x = preprocess(rgb, self.bundle.spec)
            return x, self.bundle.gradcam(x, int(disease_id)), rgb.shape[:2]

    def heatmap_png(self, data: bytes, disease_id: int, kind: str = "auto") -> bytes:
        x, cam = self.cam(data, disease_id, kind)
        vis = show_cam_on_image(denormalize(x, self.bundle.spec), cam)
        return _png(cv2.cvtColor(vis, cv2.COLOR_RGB2BGR))

    def heatmap_mask_png(self, data: bytes, disease_id: int, kind: str = "auto") -> bytes:
        _, cam, (h, w) = self._cam(data, disease_id, kind)
        return _png(cam_to_mask(cam, h, w, int(self.bundle.spec["img_size"])))

    def render_png(self, data: bytes) -> bytes:
        rgb = self.load(data)
        if (rgb[..., 0] == rgb[..., 1]).all() and (rgb[..., 1] == rgb[..., 2]).all():
            return _png(rgb[..., 0])
        return _png(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))

    def dicom_meta(self, data: bytes) -> dict[str, Any]:
        self._check_size(data)
        try:
            return dicom_out.dicom_meta(data)
        except dicom.DicomError as e:
            raise BadInput(str(e)) from e

    def wrap_image(self, data: bytes, meta: dict[str, Any]) -> bytes:
        self._check_size(data)
        thresholds = (self.bundle.guard or {}).get("quality_thresholds", {})
        try:
            return dicom_out.wrap_image(data, meta, keep_color_at=thresholds.get("color_severe"))
        except (dicom.DicomError, ValueError) as e:
            raise BadInput(str(e)) from e

    def results_sr(self, data: bytes, payload: dict[str, Any]) -> bytes:
        self._check_size(data)
        try:
            return dicom_out.build_sr(data, payload)
        except (dicom.DicomError, KeyError, ValueError) as e:
            raise BadInput(f"SR: {e}") from e

    def results_sc(self, data: bytes, payload: dict[str, Any]) -> bytes:
        self._check_size(data)
        _, cam, (h, w) = self._cam(data, int(payload["disease_id"]), "dicom")
        mask = cam_to_mask(cam, h, w, int(self.bundle.spec["img_size"]))
        rgb = self.load(data, "dicom")
        gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY) if not (rgb[..., 0] == rgb[..., 1]).all() else rgb[..., 0]
        try:
            return dicom_out.build_sc(data, np.ascontiguousarray(gray), mask, payload)
        except (dicom.DicomError, KeyError, ValueError) as e:
            raise BadInput(f"SC: {e}") from e

    def triage_points(self, split: str = "val", label_set: str | None = None) -> dict[str, Any]:
        t = self.bundle.triage
        if t is None:
            return {}
        metrics = t.get("metrics", {}) if label_set is None else t.get("metrics_by_label_set", {}).get(label_set, {})
        pts = (metrics.get(split, {}) or {}).get("points", {})
        out: dict[str, Any] = {}
        for target, key in TRIAGE_TARGETS.items():
            p = pts.get(key, {})
            out[target] = {
                "sensitivity": p.get("sensitivity"),
                "specificity": p.get("specificity"),
                "deferred_share": p.get("deferred_share_all"),
                "missed_abnormal": p.get("missed_abnormal"),
            }
        return out

    def xray_gate_info(self) -> dict[str, Any] | None:
        spec = self.bundle.xray_spec
        if not spec:
            return None
        meta = spec.get("meta") or {}
        return {
            "threshold": float(spec["threshold"]),
            "soft_threshold": None if spec.get("soft_threshold") is None else float(spec["soft_threshold"]),
            "input_size": int(spec["input_size"]),
            "arch": meta.get("arch"),
        }

    def health(self) -> dict[str, Any]:
        b = self.bundle
        return {
            "status": "ok",
            "version": __version__,
            "device": self.device,
            "classifier_backend": b.backend,
            "threshold_method": b.thr["active"],
            "triage_target": float(self.settings.triage_target) if self.triage_key else None,
            "threshold_methods": [m for m in THRESHOLD_METHODS if m in b.thr["sets"]],
            "triage_points": self.triage_points(),
            "triage_points_test": self.triage_points("test"),
            "triage_points_test_by_labels": {
                name: self.triage_points("test", name) for name in ((b.triage or {}).get("metrics_by_label_set") or {})
            },
            "xray_gate": self.xray_gate_info(),
            "nlp_loaded": b.nlp is not None,
            "input_guard_version": guard.GUARD_VERSION,
            "dicom": {"histeq": self.settings.dicom_histeq, "voi": self.settings.dicom_voi},
            "runtime_in_sync": self.runtime_in_sync,
            "model_card": strip_paths(b.card),
            "thresholds": {name: {k: float(v) for k, v in b.thr["sets"][name].items()} for name in b.thr["sets"]},
            "class_stats": self.class_stats,
        }


def resized_box(h: int, w: int, size: int) -> tuple[int, int, int, int]:
    scale = size / max(h, w)
    nh, nw = max(1, round(h * scale)), max(1, round(w * scale))
    top = int((size - nh) / 2.0) if nh < size else 0
    left = int((size - nw) / 2.0) if nw < size else 0
    return top, left, nh, nw


def cam_to_mask(cam: np.ndarray, h: int, w: int, size: int) -> np.ndarray:
    top, left, nh, nw = resized_box(h, w, size)
    crop = cam[top : top + nh, left : left + nw].astype(np.float32)
    up = cv2.resize(crop, (w, h), interpolation=cv2.INTER_LINEAR)
    return np.clip(np.rint(up * 255.0), 0, 255).astype(np.uint8)


def _png(img: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".png", img)
    if not ok:
        raise RuntimeError("Не вдалося закодувати PNG")
    return buf.tobytes()
