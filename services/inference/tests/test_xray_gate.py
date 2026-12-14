from __future__ import annotations

import importlib.util
import json

import cv2
import numpy as np
import pytest

from inference.runtime import guard_verdict, xray_gate_preprocess
from tests import synthetic

GUARD = {
    "ood_unreliable": 0.5,
    "messages": {
        "not_xray": "не рентген",
        "maybe_not_xray": "можливо, не рентген",
        "not_frontal": "не фронтальна",
        "unusual_image": "незвичне",
    },
}


def codes(v: dict) -> list[tuple[str, str]]:
    return [(w["code"], w["severity"]) for w in v["input_warnings"]]


def test_guard_verdict_xray_rule():
    gate = {"threshold": 0.04, "soft_threshold": 0.00001}
    hard = guard_verdict([], None, GUARD, {**gate, "p_not_xray": 0.04})
    assert codes(hard) == [("not_xray", "severe")] and hard["unreliable"] is True
    soft = guard_verdict([], None, GUARD, {**gate, "p_not_xray": 0.001})
    assert codes(soft) == [("maybe_not_xray", "warning")] and soft["unreliable"] is False
    assert guard_verdict([], None, GUARD, {**gate, "p_not_xray": 0.000001})["input_warnings"] == []
    assert guard_verdict([], None, GUARD, {"threshold": 0.04, "soft_threshold": None, "p_not_xray": 0.01}) == {
        "input_warnings": [],
        "ood_score": None,
        "unreliable": False,
    }
    ood = {"ood_score": 0.7, "p_not_frontal": 0.7, "feature_score": 0.1}
    assert codes(guard_verdict([], ood, GUARD)) == [("not_frontal", "severe")]
    both = guard_verdict([], ood, GUARD, {**gate, "p_not_xray": 0.9})
    assert codes(both) == [("not_xray", "severe"), ("not_frontal", "severe")]


def _bundle_runtime(root):
    spec = importlib.util.spec_from_file_location("bundle_runtime_under_test", root / "bundle_runtime.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _gray_photo() -> np.ndarray:
    bgr = cv2.imdecode(np.frombuffer(synthetic.png_bytes("synthetic_color_photo"), np.uint8), cv2.IMREAD_COLOR)
    return cv2.cvtColor(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2RGB)


def _document() -> np.ndarray:
    img = np.full((800, 600, 3), 245, np.uint8)
    for i in range(18):
        cv2.putText(
            img, "Lorem ipsum dolor sit amet 2026", (40, 60 + 38 * i), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (30, 30, 30), 2
        )
    return img


def test_runtime_matches_bundle_source(service):
    b = service.bundle
    if not b.xray_spec:
        pytest.skip("у пакеті немає xray_gate")
    src = _bundle_runtime(b.root)
    rng = np.random.default_rng(3)
    for rgb in (rng.integers(0, 255, (300, 420, 3), dtype=np.uint8), _gray_photo(), _document()):
        assert np.array_equal(xray_gate_preprocess(rgb, b.xray_spec), src.xray_gate_preprocess(rgb, b.xray_spec))
    ref = src.Bundle(b.root, nlp=False)
    for rgb in (_gray_photo(), _document(), rng.integers(0, 255, (256, 256, 3), dtype=np.uint8)):
        assert b.p_not_xray(rgb) == ref.p_not_xray(rgb)
    gate = {"threshold": 0.04, "soft_threshold": 0.00001}
    for p in (0.5, 0.04, 0.01, 0.00001, 0.0):
        x = {**gate, "p_not_xray": p}
        assert guard_verdict([], None, b.guard, x) == src.guard_verdict([], None, b.guard, x)


@pytest.mark.parametrize("make", [_gray_photo, _document], ids=["gray_photo", "document"])
def test_gray_non_xray_is_unreliable(client, service, make):
    if not service.bundle.xray_spec:
        pytest.skip("у пакеті немає xray_gate")
    png = cv2.imencode(".png", cv2.cvtColor(make(), cv2.COLOR_RGB2BGR))[1].tobytes()
    res = client.post("/v1/analyze", files={"file": ("x.png", png)}).json()
    assert res["unreliable"] is True
    assert ("not_xray", "severe") in codes(res)
    assert res["global_report"] == "" and res["triage"]["decision"] == "review"


def test_health_reports_gate_and_triage_by_labels(client, service):
    h = client.get("/v1/health").json()
    assert h["runtime_in_sync"]
    if service.bundle.xray_spec:
        g = h["xray_gate"]
        assert g["threshold"] == pytest.approx(service.bundle.xray_spec["threshold"])
        assert g["input_size"] == 224
    else:
        assert h["xray_gate"] is None
    by = h["triage_points_test_by_labels"]
    if (service.bundle.triage or {}).get("metrics_by_label_set"):
        assert set(by) >= {"chexbert", "original"}
        assert 0.9 < by["original"]["0.98"]["sensitivity"] < 1


def test_without_gate_behaves_as_before(client, service, monkeypatch):
    monkeypatch.setattr(service.bundle, "xray_spec", None)
    png = cv2.imencode(".png", cv2.cvtColor(_document(), cv2.COLOR_RGB2BGR))[1].tobytes()
    res = client.post("/v1/analyze", files={"file": ("x.png", png)}).json()
    assert not {"not_xray", "maybe_not_xray"} & {w["code"] for w in res["input_warnings"]}
    assert client.get("/v1/health").json()["xray_gate"] is None
    json.dumps(res)
