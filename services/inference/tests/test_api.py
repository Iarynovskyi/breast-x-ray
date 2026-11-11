"""Контракт HTTP-ендпоінтів і налаштувань (без еталонів; тести з моделлю пропускаються без пакета)."""

from __future__ import annotations

import sys

import cv2
import numpy as np
import pytest

from inference.config import Settings
from inference.service import strip_paths


def _png(h: int = 300, w: int = 240) -> bytes:
    rng = np.random.default_rng(0)
    img = cv2.GaussianBlur(rng.integers(0, 255, (h, w), dtype=np.uint8), (0, 0), 3)
    ok, buf = cv2.imencode(".png", img)
    assert ok
    return buf.tobytes()


# ------------------------------------------------------------------ без моделі
def test_strip_paths():
    card = {
        "a": "C:\\data\\x.jpg",
        "b": "/home/u/x",
        "c": {"weights_path": "rel/x.pt", "ok": "convnext_small", "files": {"nlp/vocab.json": {"md5": "1"}}},
        "d": ["D:/x", "keep"],
        "note": "MIMIC (PhysioNet / DUA)",
    }
    assert strip_paths(card) == {
        "c": {"ok": "convnext_small", "files": {"nlp/vocab.json": {"md5": "1"}}},
        "d": ["keep"],
        "note": "MIMIC (PhysioNet / DUA)",
    }


@pytest.mark.parametrize(
    "env",
    [{"THRESHOLD_METHOD": "max"}, {"TRIAGE_TARGET": "0.9"}, {"DEVICE": "gpu"}, {"CLASSIFIER_BACKEND": "tf"}],
)
def test_settings_reject_bad_env(monkeypatch, env):
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    with pytest.raises(ValueError):
        Settings.from_env()


def test_settings_defaults(monkeypatch):
    for k in ("DEVICE", "THRESHOLD_METHOD", "TRIAGE_TARGET", "CLASSIFIER_BACKEND", "MAX_UPLOAD_MB"):
        monkeypatch.delenv(k, raising=False)
    s = Settings.from_env()
    assert (s.device, s.threshold_method, s.triage_target, s.triage_key) == ("cpu", "f1", "0.98", "sens_98")


# ------------------------------------------------------------------ з моделлю
def test_health(client):
    r = client.get("/v1/health")
    assert r.status_code == 200
    h = r.json()
    assert h["status"] == "ok" and h["device"] == "cpu" and h["nlp_loaded"]
    assert h["runtime_in_sync"], "inference/runtime.py зроблено з іншої версії bundle_runtime.py"
    assert h["model_card"]["classifier"]["run"]
    assert strip_paths(h["model_card"]) == h["model_card"]


def test_analyze_contract(client):
    r = client.post("/v1/analyze", files={"file": ("x.png", _png())})
    assert r.status_code == 200, r.text
    res = r.json()
    assert len(res["predictions"]) == 14
    assert set(res["triage"]) == {"score", "threshold", "decision", "target_sensitivity"}
    assert res["triage"]["decision"] in ("review", "deferrable")


def test_analyze_rejects_non_image(client):
    r = client.post("/v1/analyze", files={"file": ("x.png", b"not an image")})
    assert r.status_code == 400
    assert "зображенням" in r.json()["detail"]


def test_analyze_rejects_empty(client):
    r = client.post("/v1/analyze", files={"file": ("x.png", b"")})
    assert r.status_code == 400


def test_analyze_rejects_too_large(client, service):
    r = client.post("/v1/analyze", files={"file": ("x.png", b"\0" * (service.max_bytes + 1))})
    assert r.status_code == 400
    assert "MB" in r.json()["detail"]


def test_heatmap_png(client):
    r = client.post("/v1/heatmap", files={"file": ("x.png", _png())}, data={"disease_id": "9"})
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/png"
    img = cv2.imdecode(np.frombuffer(r.content, np.uint8), cv2.IMREAD_COLOR)
    assert img.shape == (256, 256, 3)


@pytest.mark.parametrize("disease_id", ["-1", "14"])
def test_heatmap_rejects_bad_class(client, disease_id):
    r = client.post("/v1/heatmap", files={"file": ("x.png", _png())}, data={"disease_id": disease_id})
    assert r.status_code == 400


def test_triage_never_defers_unreliable(service):
    names = service.bundle.names
    probs = np.full(len(names), 0.01, np.float32)
    probs[names.index("No Finding")] = 0.99  # score 0.01 — нижче будь-якого порогу
    assert service.triage(probs, unreliable=False)["decision"] == "deferrable"
    assert service.triage(probs, unreliable=True)["decision"] == "review"


def test_mediscan_not_imported(service):
    assert not [m for m in sys.modules if m == "mediscan" or m.startswith("mediscan.")]


def test_mediscan_not_installed():
    import importlib.util

    assert importlib.util.find_spec("mediscan") is None, "у середовищі сервісу не має бути пакета mediscan"
