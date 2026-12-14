from __future__ import annotations

import cv2
import numpy as np

GUARD_VERSION = 2

UNIFORM_RANGE = 8.0
STRUCTURE_ABS = 2.0
STRUCTURE_NOISE_RATIO = 0.12
STRUCTURE_SIGMA = 4.0
_IMMERKAER = np.array([[1, -2, 1], [-2, 4, -2], [1, -2, 1]], np.float64)

MESSAGES = {
    "uniform": "Зображення однотонне (розмах яскравості {range:.0f} з 255): на ньому немає знімка.",
    "no_structure": (
        "На зображенні немає анатомічної структури (шум або плавний градієнт): схоже, це не рентгенограма."
    ),
}


def gray256(rgb: np.ndarray) -> np.ndarray:
    h, w = rgb.shape[:2]
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    scale = 256.0 / max(h, w)
    return cv2.resize(gray, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA)


def structure_std(g: np.ndarray, sigma: float = STRUCTURE_SIGMA) -> float:
    h, w = g.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    yy, xx = yy / h, xx / w
    basis = np.stack([np.ones_like(xx), xx, yy, xx * xx, yy * yy, xx * yy]).reshape(6, -1).T
    z = g.astype(np.float64).ravel()
    coef, *_ = np.linalg.lstsq(basis, z, rcond=None)
    resid = (z - basis @ coef).reshape(h, w)
    return float(cv2.GaussianBlur(resid, (0, 0), sigma).std())


def noise_sigma(g: np.ndarray) -> float:
    h, w = g.shape
    if min(h, w) < 3:
        return 0.0
    conv = cv2.filter2D(g.astype(np.float64), -1, _IMMERKAER)[1:-1, 1:-1]
    return float(np.sqrt(np.pi / 2) * np.abs(conv).sum() / (6 * (w - 2) * (h - 2)))


def degenerate_stats(rgb: np.ndarray) -> dict[str, float]:
    g = gray256(rgb)
    p1, p99 = np.percentile(g, [1, 99])
    return {"range": float(p99 - p1), "structure": structure_std(g), "noise": noise_sigma(g)}


def degenerate_warnings(rgb: np.ndarray) -> list[dict]:
    s = degenerate_stats(rgb)
    if s["range"] < UNIFORM_RANGE:
        return [{"code": "uniform", "severity": "severe", "message": MESSAGES["uniform"].format(**s)}]
    if s["structure"] < max(STRUCTURE_ABS, STRUCTURE_NOISE_RATIO * s["noise"]):
        return [{"code": "no_structure", "severity": "severe", "message": MESSAGES["no_structure"]}]
    return []


def apply(quality: list[dict], rgb: np.ndarray) -> list[dict]:
    extra = degenerate_warnings(rgb)
    if extra and extra[0]["code"] == "uniform":
        quality = [w for w in quality if w["severity"] == "severe"]
    return quality + extra
