"""Захист від вироджених входів (guard v2) — доповнення до input_guard.json пакета.

Детектор проєкцій і евристики якості з пакета (етап A) не ловлять входи без анатомічної структури: однотонне
сіре / чорне / біле зображення отримувало лише warning-и, а градієнт із шумом — жодного попередження.
Тут дві severe-ознаки, обидві на тому самому зменшеному сірому зображенні, що й quality-евристики пакета
(cvtColor RGB2GRAY, INTER_AREA до 256 по довшій стороні):

- uniform — розмах яскравості p99 − p1 < UNIFORM_RANGE: на зображенні немає знімка (суцільний колір);
- no_structure — «структура» не більша, ніж пояснює сам шум. Структура: std залишку після вирахування
  плавного фону (квадратична поверхня, МНК) і згладжування Гаусом σ 4 — градієнт / віньєтку забирає поверхня,
  шум гасить згладжування, а анатомія (легені, серце, ребра, ключиці) лишається. Шум: оцінка σ за Immerkær (1996).
  Для білого шуму структура ≈ σ / (2·√π·4) ≈ 0.07·σ за будь-якої амплітуди й роздільності, тож правило
  відносне: structure < max(STRUCTURE_ABS, STRUCTURE_NOISE_RATIO · noise).

Пороги підібрано із запасом до реальних знімків MIMIC / CheXpert / NIH (розподіли —
docs/reports/2026-11-11_guard_v2.md).
"""

from __future__ import annotations

import cv2
import numpy as np

GUARD_VERSION = 2

UNIFORM_RANGE = 8.0  # p99 − p1, рівні яскравості 0..255
STRUCTURE_ABS = 2.0  # мінімальна структура (для гладких входів без шуму)
STRUCTURE_NOISE_RATIO = 0.12  # структура / σ шуму; білий шум ≈ 0.07
STRUCTURE_SIGMA = 4.0
_IMMERKAER = np.array([[1, -2, 1], [-2, 4, -2], [1, -2, 1]], np.float64)

MESSAGES = {
    "uniform": "Зображення однотонне (розмах яскравості {range:.0f} з 255): на ньому немає знімка.",
    "no_structure": (
        "На зображенні немає анатомічної структури (шум або плавний градієнт): схоже, це не рентгенограма."
    ),
}


def gray256(rgb: np.ndarray) -> np.ndarray:
    """Як runtime.image_stats: сірий, зменшений до 256 по довшій стороні (INTER_AREA, round())."""
    h, w = rgb.shape[:2]
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    scale = 256.0 / max(h, w)
    return cv2.resize(gray, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA)


def structure_std(g: np.ndarray, sigma: float = STRUCTURE_SIGMA) -> float:
    """Std залишку після квадратичного фону (МНК) і згладжування Гаусом."""
    h, w = g.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    yy, xx = yy / h, xx / w
    basis = np.stack([np.ones_like(xx), xx, yy, xx * xx, yy * yy, xx * yy]).reshape(6, -1).T
    z = g.astype(np.float64).ravel()
    coef, *_ = np.linalg.lstsq(basis, z, rcond=None)
    resid = (z - basis @ coef).reshape(h, w)
    return float(cv2.GaussianBlur(resid, (0, 0), sigma).std())


def noise_sigma(g: np.ndarray) -> float:
    """Оцінка σ гаусового шуму за Immerkær (1996): sqrt(π/2) · Σ|g * M| / (6 (W−2)(H−2))."""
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
    """Quality-попередження пакета + guard v2. Для однотонного входу warning-и якості (темний, світлий,
    низький контраст, розмитий) — лише наслідки того самого, тож лишаємо тільки severe."""
    extra = degenerate_warnings(rgb)
    if extra and extra[0]["code"] == "uniform":
        quality = [w for w in quality if w["severity"] == "severe"]
    return quality + extra
