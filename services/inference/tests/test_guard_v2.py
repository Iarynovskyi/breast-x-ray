"""Guard v2: вироджені входи (однотонні, шум, не-рентген, замалі) — проти очікуваних відповідей tests/golden_v2/.

Входи генеруються (tests/synthetic.py), еталон — збережена відповідь /v1/analyze. Допуски ті самі, що в паритеті:
probs / ood_score ≤ 1e-4, усе інше — точно. Крім того, незалежно від збережених файлів: кожен синтетичний вхід
має бути unreliable, без звіту і з triage = review.

Для synthetic_gray і synthetic_rot_noise з GOLDEN_DIR додатково звіряється, що вхід той самий, що в еталоні v1,
і що змінилися лише поля захисту: predictions (ймовірності, рішення, рівні) — як у v1.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import cv2
import numpy as np
import pytest

from inference import guard
from tests import synthetic

V2 = Path(__file__).parent / "golden_v2"
TOL = 1e-4
GOLDEN = os.environ.get("GOLDEN_DIR")


def load_v2(case_id: str) -> dict:
    return json.loads((V2 / f"{case_id}.json").read_text(encoding="utf-8"))


def compare(res: dict, ref: dict) -> list[str]:
    """Розбіжності відповіді з очікуваною (порожньо — збіг)."""
    fails = []
    got = {p["id"]: p for p in res["predictions"]}
    exp = {p["id"]: p for p in ref["predictions"]}
    if set(got) != set(exp):
        return ["різний набір класів у predictions"]
    dp = max(abs(got[i]["probability"] - exp[i]["probability"]) for i in exp)
    if dp > TOL:
        fails.append(f"probs max|Δ| {dp:.2e} > {TOL}")
    keys = ("is_detected", "level", "threshold", "name_en", "name_uk")
    if any(got[i][k] != exp[i][k] for i in exp for k in keys):
        fails.append("is_detected / level / threshold не збігаються")
    if [p["id"] for p in res["predictions"]] != [p["id"] for p in ref["predictions"]]:
        fails.append("порядок predictions")
    for k in ("global_report", "removed_sentences", "input_warnings", "unreliable", "status"):
        if res[k] != ref[k]:
            fails.append(f"{k}: {res[k]!r} != {ref[k]!r}")
    if (res["ood_score"] is None) != (ref["ood_score"] is None) or (
        ref["ood_score"] is not None and abs(res["ood_score"] - ref["ood_score"]) > TOL
    ):
        fails.append(f"ood_score {res['ood_score']} != {ref['ood_score']}")
    t, tr = res["triage"], ref["triage"]
    if (t["decision"], t["threshold"], t["target_sensitivity"]) != (
        tr["decision"],
        tr["threshold"],
        tr["target_sensitivity"],
    ) or abs(t["score"] - tr["score"]) > TOL:
        fails.append(f"triage {t} != {tr}")
    return fails


@pytest.mark.parametrize("case_id", list(synthetic.CASES))
def test_synthetic_v2(case_id, client):
    r = client.post("/v1/analyze", files={"file": (f"{case_id}.png", synthetic.png_bytes(case_id))})
    assert r.status_code == 200, r.text
    res = r.json()
    # правила кроку 1b — незалежно від збережених відповідей
    assert res["unreliable"] is True
    assert res["global_report"] == "" and res["removed_sentences"] == []
    assert res["triage"]["decision"] == "review"
    assert any(w["severity"] == "severe" for w in res["input_warnings"])
    fails = compare(res, load_v2(case_id))
    assert not fails, "\n".join(fails)


@pytest.mark.parametrize("case_id", ["synthetic_gray", "synthetic_rot_noise"])
def test_v2_changes_only_guard_fields(case_id):
    if not GOLDEN:
        pytest.skip("GOLDEN_DIR не задано")
    gdir = Path(GOLDEN) / case_id
    ours = cv2.imdecode(np.frombuffer(synthetic.png_bytes(case_id), np.uint8), cv2.IMREAD_UNCHANGED)
    assert np.array_equal(ours, cv2.imread(str(gdir / "input.png"), cv2.IMREAD_UNCHANGED)), "вхід не той, що в v1"
    v1 = json.loads((gdir / "response.json").read_text(encoding="utf-8"))
    v2 = load_v2(case_id)
    assert v1["unreliable"] is False and v2["unreliable"] is True
    p1 = {p["id"]: p for p in v1["predictions"]}
    for p in v2["predictions"]:
        q = p1[p["id"]]
        assert abs(p["probability"] - q["probability"]) <= TOL
        assert (p["is_detected"], p["level"], p["threshold"]) == (q["is_detected"], q["level"], q["threshold"])
    assert v2["ood_score"] == pytest.approx(v1["ood_score"], abs=TOL)


def test_degenerate_rules_unit():
    """Правила guard v2 на простих масивах (без моделі)."""
    flat = np.full((300, 200, 3), 77, np.uint8)
    assert [w["code"] for w in guard.degenerate_warnings(flat)] == ["uniform"]
    yy, xx = np.mgrid[0:300, 0:200]
    ramp = np.repeat(((xx + yy) * 255 / 500).astype(np.uint8)[..., None], 3, axis=2)  # плавний градієнт
    assert [w["code"] for w in guard.degenerate_warnings(ramp)] == ["no_structure"]
    # «анатомія»: великі розмиті структури з контрастом — правило не спрацьовує
    rng = np.random.default_rng(0)
    blobs = cv2.GaussianBlur(rng.normal(0, 1, (300, 200)), (0, 0), 12)
    blobs = cv2.normalize(blobs, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
    assert guard.degenerate_warnings(np.repeat(blobs[..., None], 3, axis=2)) == []


def test_uniform_drops_quality_warnings():
    q = [
        {"code": "too_dark", "severity": "warning", "message": "."},
        {"code": "too_small", "severity": "severe", "message": "."},
    ]
    codes = [w["code"] for w in guard.apply(q, np.zeros((50, 50, 3), np.uint8))]
    assert codes == ["too_small", "uniform"]
