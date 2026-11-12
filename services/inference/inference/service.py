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

from . import __version__, dicom, dicom_out, guard
from .config import THRESHOLD_METHODS, TRIAGE_TARGETS, Settings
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
    def _check_size(self, data: bytes) -> None:
        if not data:
            raise BadInput("Порожній файл")
        if len(data) > self.max_bytes:
            raise BadInput(f"Файл більший за {self.settings.max_upload_mb} MB")

    def decode(self, data: bytes) -> np.ndarray:
        """JPEG / PNG -> RGB uint8."""
        self._check_size(data)
        try:
            return decode_image(data)
        except ValueError as e:
            raise BadInput(str(e)) from e

    def decode_dicom(self, data: bytes) -> dicom.DicomImage:
        """DICOM -> RGB uint8 + опис перетворення (inference/dicom.py)."""
        self._check_size(data)
        try:
            return dicom.dicom_to_image(data, histeq=self.settings.dicom_histeq, voi=self.settings.dicom_voi)
        except dicom.DicomError as e:
            raise BadInput(str(e)) from e

    def load(self, data: bytes, kind: str = "auto") -> np.ndarray:
        """kind=auto: JPEG / PNG або DICOM (за сигнатурою Part 10 'DICM'); kind=dicom: лише DICOM. -> RGB uint8."""
        self._check_size(data)
        if kind == "dicom" or dicom.is_dicom(data):
            return self.decode_dicom(data).rgb
        return self.decode(data)

    # ------------------------------------------------------------------ операції
    def options(self, threshold_method: str | None, triage_target: str | None) -> tuple[str, str]:
        """Налаштування одного запиту (фаза 4: адміністратор змінює їх без перезапуску сервісу); None — з env."""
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
        """Те саме, що analyze, плюс розміри зображення (як у render) і опис перетворення DICOM."""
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
        # копія налаштувань порогів з іншим активним набором (bundle_runtime не змінюємо: паритет з еталонами)
        thr = {**b.thr, "active": method}
        warnings = quality_warnings(rgb, b.guard) if b.guard.get("enabled", True) else []
        warnings = guard.apply(warnings, rgb)
        with self._lock:
            x = preprocess(rgb, b.spec)
            out = b.classify(x)
            probs = calibrate(out["logits"], b.calib, b.names)[0]
            rows = decide(probs, thr, b.labels)
            ood = b.view_detector.scores(out["pooled"][0]) if b.view_detector is not None else None
            verdict = guard_verdict(warnings, ood, b.guard)
            # Ненадійний вхід: звіт не генеруємо (декодер на такому вході пише впевнений, але вигаданий текст).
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
            res["_debug"] = {"x": x, "logits": out["logits"][0], "probs": probs, "raw_report": raw, "ood": ood}
        return res

    def triage(self, probs: np.ndarray, unreliable: bool, target: str | None = None) -> dict[str, Any] | None:
        if self.triage_key is None:
            return None
        target = target or self.settings.triage_target
        t = self.bundle.triage_decision(probs, TRIAGE_TARGETS[target])
        # Ненадійний вхід (поганий знімок / не фронтальна рентгенограма) ніколи не відкладаємо.
        deferrable = t["deferrable"] and not unreliable
        return {
            "score": t["score"],
            "threshold": t["threshold"],
            "decision": "deferrable" if deferrable else "review",
            "target_sensitivity": float(target),
        }

    def cam(self, data: bytes, disease_id: int, kind: str = "auto") -> tuple[np.ndarray, np.ndarray]:
        """-> (вхідний тензор [1, 3, S, S], CAM [S, S] у [0, 1]). Вхід — JPEG / PNG або DICOM."""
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
        """Готове накладання CAM на знімок 256×256 (формат кроку 1, для сумісності)."""
        x, cam = self.cam(data, disease_id, kind)
        vis = show_cam_on_image(denormalize(x, self.bundle.spec), cam)
        return _png(cv2.cvtColor(vis, cv2.COLOR_RGB2BGR))

    def heatmap_mask_png(self, data: bytes, disease_id: int, kind: str = "auto") -> bytes:
        """Маска CAM: сіра 8-бітна PNG (0..255 = CAM 0..1), без pad і в розмірі render (H×W оригіналу).
        Фронт накладає її поверх render з власною палітрою й прозорістю."""
        _, cam, (h, w) = self._cam(data, disease_id, kind)
        return _png(cam_to_mask(cam, h, w, int(self.bundle.spec["img_size"])))

    def render_png(self, data: bytes) -> bytes:
        """8-бітне зображення, яке бачить модель, до resize і pad (сіре, якщо R = G = B)."""
        rgb = self.load(data)
        if (rgb[..., 0] == rgb[..., 1]).all() and (rgb[..., 1] == rgb[..., 2]).all():
            return _png(rgb[..., 0])
        return _png(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))

    # ------------------------------------------------------------------ DICOM для api (фаза 3)
    def dicom_meta(self, data: bytes) -> dict[str, Any]:
        """Заголовок завантаженого DICOM + перевірка пікселів (битий файл -> BadInput)."""
        self._check_size(data)
        try:
            return dicom_out.dicom_meta(data)
        except dicom.DicomError as e:
            raise BadInput(str(e)) from e

    def wrap_image(self, data: bytes, meta: dict[str, Any]) -> bytes:
        """JPEG / PNG -> DICOM Secondary Capture без метаданих файлу (EXIF / GPS)."""
        self._check_size(data)
        try:
            return dicom_out.wrap_image(data, meta)
        except (dicom.DicomError, ValueError) as e:
            raise BadInput(str(e)) from e

    def results_sr(self, data: bytes, payload: dict[str, Any]) -> bytes:
        """DICOM SR з результатами в дослідженні оригінальної інстанції."""
        self._check_size(data)
        try:
            return dicom_out.build_sr(data, payload)
        except (dicom.DicomError, KeyError, ValueError) as e:
            raise BadInput(f"SR: {e}") from e

    def results_sc(self, data: bytes, payload: dict[str, Any]) -> bytes:
        """Secondary Capture: знімок + теплова карта стану payload['disease_id'] + текст."""
        self._check_size(data)
        _, cam, (h, w) = self._cam(data, int(payload["disease_id"]), "dicom")
        mask = cam_to_mask(cam, h, w, int(self.bundle.spec["img_size"]))
        rgb = self.load(data, "dicom")
        gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY) if not (rgb[..., 0] == rgb[..., 1]).all() else rgb[..., 0]
        try:
            return dicom_out.build_sc(data, np.ascontiguousarray(gray), mask, payload)
        except (dicom.DicomError, KeyError, ValueError) as e:
            raise BadInput(f"SC: {e}") from e

    def triage_points(self) -> dict[str, Any]:
        """Цілі сортування з метриками на val (для пояснень в адмініструванні): чутливість, специфічність, частка
        відкладених знімків."""
        t = self.bundle.triage
        if t is None:
            return {}
        pts = (t.get("metrics", {}).get("val", {}) or {}).get("points", {})
        out: dict[str, Any] = {}
        for target, key in TRIAGE_TARGETS.items():
            p = pts.get(key, {})
            out[target] = {
                "sensitivity": p.get("sensitivity"),
                "specificity": p.get("specificity"),
                "deferred_share": p.get("deferred_share_all"),
            }
        return out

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
            "nlp_loaded": b.nlp is not None,
            "input_guard_version": guard.GUARD_VERSION,
            "dicom": {"histeq": self.settings.dicom_histeq, "voi": self.settings.dicom_voi},
            "runtime_in_sync": self.runtime_in_sync,
            "model_card": strip_paths(b.card),
        }


def resized_box(h: int, w: int, size: int) -> tuple[int, int, int, int]:
    """Геометрія preprocess: (top, left, new_h, new_w) зображення всередині квадрата size×size."""
    scale = size / max(h, w)
    nh, nw = max(1, round(h * scale)), max(1, round(w * scale))
    top = int((size - nh) / 2.0) if nh < size else 0
    left = int((size - nw) / 2.0) if nw < size else 0
    return top, left, nh, nw


def cam_to_mask(cam: np.ndarray, h: int, w: int, size: int) -> np.ndarray:
    """CAM [S, S] на квадраті з pad -> uint8 [h, w]: обрізати pad, масштабувати до оригіналу."""
    top, left, nh, nw = resized_box(h, w, size)
    crop = cam[top : top + nh, left : left + nw].astype(np.float32)
    up = cv2.resize(crop, (w, h), interpolation=cv2.INTER_LINEAR)
    return np.clip(np.rint(up * 255.0), 0, 255).astype(np.uint8)


def _png(img: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".png", img)
    if not ok:
        raise RuntimeError("Не вдалося закодувати PNG")
    return buf.tobytes()
