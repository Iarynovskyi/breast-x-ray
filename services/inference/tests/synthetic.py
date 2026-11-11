"""Синтетичні вироджені входи без даних пацієнтів. Генеруються детерміновано, тож у репо лежать лише очікувані
відповіді (tests/golden_v2/), а не самі зображення.

synthetic_gray і synthetic_rot_noise побітово відтворюють входи еталонів етапу A
(mediscan/export/golden.py::synthetic_inputs); test_guard_v2.py звіряє це з GOLDEN_DIR, якщо його задано.
"""

from __future__ import annotations

from collections.abc import Callable

import cv2
import numpy as np


def gray() -> np.ndarray:
    return np.full((512, 512, 3), 128, np.uint8)


def rot_noise() -> np.ndarray:
    rng = np.random.default_rng(7)
    base = np.tile(np.linspace(20, 230, 384, dtype=np.float32)[None, :], (512, 1))
    noisy = np.clip(base + rng.normal(0, 25, base.shape), 0, 255).astype(np.uint8)
    noisy = cv2.rotate(noisy, cv2.ROTATE_90_CLOCKWISE)  # 384 x 512 після повороту
    return cv2.cvtColor(noisy, cv2.COLOR_GRAY2BGR)


def black() -> np.ndarray:
    return np.zeros((512, 512, 3), np.uint8)


def white() -> np.ndarray:
    return np.full((512, 512, 3), 255, np.uint8)


def noise() -> np.ndarray:
    """Чистий шум без градієнта: рівномірний 0..255, сірий."""
    rng = np.random.default_rng(11)
    g = rng.integers(0, 256, (512, 512), dtype=np.uint8)
    return cv2.cvtColor(g, cv2.COLOR_GRAY2BGR)


def color_photo() -> np.ndarray:
    """Кольорове «фото» не-рентгену: небо, трава, сонце, будинок (BGR)."""
    h, w = 480, 640
    img = np.zeros((h, w, 3), np.float32)
    t = np.linspace(0, 1, 300, dtype=np.float32)[:, None]
    img[:300] = (230 - 60 * t)[..., None] * np.array([1.0, 0.75, 0.45], np.float32)  # небо (B, G, R)
    img[300:] = np.array([40, 150, 60], np.float32)  # трава
    cv2.circle(img, (520, 90), 45, (40, 220, 250), -1)  # сонце
    cv2.rectangle(img, (150, 190), (330, 360), (50, 60, 200), -1)  # будинок
    pts = np.array([[140, 190], [240, 110], [340, 190]], np.int32)
    cv2.fillPoly(img, [pts], (30, 30, 120))  # дах
    cv2.rectangle(img, (215, 280), (265, 360), (20, 70, 110), -1)  # двері
    rng = np.random.default_rng(13)
    img = cv2.GaussianBlur(img, (0, 0), 1.2) + rng.normal(0, 4, img.shape).astype(np.float32)
    return np.clip(img, 0, 255).astype(np.uint8)


def tiny() -> np.ndarray:
    """Дуже маленьке зображення 48x40 зі структурою (розмиті плями), сіре."""
    rng = np.random.default_rng(17)
    g = cv2.GaussianBlur(rng.normal(128, 60, (48, 40)).astype(np.float32), (0, 0), 3)
    g = cv2.normalize(g, None, 20, 230, cv2.NORM_MINMAX)
    return cv2.cvtColor(g.astype(np.uint8), cv2.COLOR_GRAY2BGR)


CASES: dict[str, tuple[str, Callable[[], np.ndarray]]] = {
    "synthetic_gray": ("однотонне сіре 512x512 (128); вхід еталона етапу A", gray),
    "synthetic_rot_noise": ("градієнт + гаусів шум (σ 25), повернуте на 90°, 384x512; вхід еталона етапу A", rot_noise),
    "synthetic_black": ("чорне 512x512", black),
    "synthetic_white": ("біле 512x512", white),
    "synthetic_noise": ("рівномірний шум 0..255 без градієнта, 512x512", noise),
    "synthetic_color_photo": ("кольорове фото не-рентгену (пейзаж з будинком), 640x480", color_photo),
    "synthetic_tiny": ("дуже маленьке зображення 40x48 з розмитими плямами", tiny),
}


def png_bytes(case_id: str) -> bytes:
    ok, buf = cv2.imencode(".png", CASES[case_id][1]())
    if not ok:
        raise RuntimeError("PNG")
    return buf.tobytes()
