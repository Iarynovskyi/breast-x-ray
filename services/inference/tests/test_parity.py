"""Паритет сервісу з еталонними відповідями дослідницького API (етап A, `mediscan export-golden`).

GOLDEN_DIR — тека з manifest.json і підтеками входів (input.*, response.json, preprocessed.npy, logits.npy,
probs.npy, cam_<id>.npy, heatmap_<id>.jpg). Не задано — тест пропускається.

Допуски (з таску; не послаблювати без узгодження):
  тензор після препроцесингу max|Δ| ≤ 1e-4; probs max|Δ| ≤ 1e-4; is_detected і level — точно;
  текст звіту і removed_sentences — точно; heatmap — кореляція ≥ 0.99; input_warnings — точно.
Додатково (суворіше за таск, з manifest.tolerances_suggested): logits ≤ 1e-4, ood_score ≤ 1e-4, unreliable — точно,
порядок predictions — точно.

Синтетичні еталони (synthetic_*): guard v2 (крок 1b) робить їх unreliable, тож звіт, input_warnings,
unreliable і ood_score для них звіряються з tests/golden_v2/; решта — з v1. Реальні знімки val — повністю з v1.

Heatmap перевіряється двічі: маска CAM проти cam_<id>.npy (числа) і PNG з /v1/heatmap проти heatmap_<id>.jpg
(готове зображення; JPEG еталона стиснений із втратами, тож тут лише кореляція).
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import cv2
import numpy as np
import pytest

from inference.runtime import calibrate, preprocess
from tests.conftest import PARITY_ROWS

TOL_X = 1e-4
TOL_PROBS = 1e-4
TOL_LOGITS = 1e-4
TOL_OOD = 1e-4
MIN_CORR = 0.99

GOLDEN = os.environ.get("GOLDEN_DIR")
V2 = Path(__file__).parent / "golden_v2"
V2_FIELDS = ("global_report", "removed_sentences", "input_warnings", "unreliable", "ood_score")


def _items():
    if not GOLDEN:
        return [pytest.param(None, id="no-golden", marks=pytest.mark.skip(reason="GOLDEN_DIR не задано"))]
    manifest = json.loads((Path(GOLDEN) / "manifest.json").read_text(encoding="utf-8"))
    return [pytest.param(it, id=it["id"]) for it in manifest["items"]]


def corr(a: np.ndarray, b: np.ndarray) -> float:
    a = np.asarray(a, np.float64).ravel()
    b = np.asarray(b, np.float64).ravel()
    if a.std() == 0 or b.std() == 0:  # стала карта: кореляція не визначена, рахуємо збіг
        return 1.0 if np.allclose(a, b, atol=1e-6) else 0.0
    return float(np.corrcoef(a, b)[0, 1])


def _input_file(gdir: Path) -> Path:
    files = sorted(gdir.glob("input.*"))
    assert len(files) == 1, f"{gdir}: очікувався один input.*, знайдено {files}"
    return files[0]


@pytest.mark.parametrize("item", _items())
def test_parity(item, service, client):
    gdir = Path(GOLDEN) / item["id"]
    path = _input_file(gdir)
    data = path.read_bytes()
    ref = json.loads((gdir / "response.json").read_text(encoding="utf-8"))
    row = {"id": item["id"]}
    # Guard v2 (крок 1b) свідомо змінив відповідь на синтетичних входах: поля захисту й звіт беруться з
    # очікуваної відповіді v2, усе інше (тензор, logits, probs, рішення, CAM) — як і раніше, з v1.
    v2 = V2 / f"{item['id']}.json"
    if v2.exists():
        ref_v2 = json.loads(v2.read_text(encoding="utf-8"))
        ref.update({k: ref_v2[k] for k in V2_FIELDS})
        row["id"] += " (v2)"

    # ---- тензор, logits, ймовірності (кроки сервісу без HTTP)
    b = service.bundle
    x = preprocess(service.decode(data), b.spec)
    row["x"] = float(np.max(np.abs(x - np.load(gdir / "preprocessed.npy"))))
    out = b.classify(x)
    row["logits"] = float(np.max(np.abs(out["logits"][0] - np.load(gdir / "logits.npy"))))
    probs = calibrate(out["logits"], b.calib, b.names)[0]
    row["probs"] = float(np.max(np.abs(probs - np.load(gdir / "probs.npy"))))

    # ---- відповідь /v1/analyze
    r = client.post("/v1/analyze", files={"file": (path.name, data)})
    assert r.status_code == 200, r.text
    res = r.json()
    got = {p["id"]: p for p in res["predictions"]}
    exp = {p["id"]: p for p in ref["predictions"]}
    row["probs"] = max(row["probs"], max(abs(got[i]["probability"] - exp[i]["probability"]) for i in exp))
    row["decisions"] = (
        set(got) == set(exp)
        and all(
            got[i][k] == exp[i][k] for i in exp for k in ("is_detected", "level", "threshold", "name_en", "name_uk")
        )
        and [p["id"] for p in res["predictions"]] == [p["id"] for p in ref["predictions"]]
    )
    row["report"] = (
        res["global_report"] == ref["global_report"] and res["removed_sentences"] == ref["removed_sentences"]
    )
    row["warnings"] = res["input_warnings"] == ref["input_warnings"] and res["unreliable"] == ref["unreliable"]
    if ref["ood_score"] is None or res["ood_score"] is None:
        row["ood"] = 0.0 if ref["ood_score"] == res["ood_score"] else float("inf")
    else:
        row["ood"] = abs(res["ood_score"] - ref["ood_score"])

    # triage: є, узгоджений з ймовірностями, рішення відповідає правилу
    t = res["triage"]
    nf = b.names.index("No Finding")
    assert t is not None and t["target_sensitivity"] == 0.95
    assert abs(t["score"] - (1.0 - got[nf]["probability"])) < 1e-12
    expected_decision = "deferrable" if (t["score"] < t["threshold"] and not res["unreliable"]) else "review"
    assert t["decision"] == expected_decision

    # ---- heatmap: маска CAM і PNG з /v1/heatmap
    cam_corrs, cam_diffs, png_corrs = [], [], []
    for cid in item["cam_classes"]:
        _, cam = service.cam(data, cid)
        cam_ref = np.load(gdir / f"cam_{cid}.npy")
        cam_corrs.append(corr(cam, cam_ref))
        cam_diffs.append(float(np.max(np.abs(cam - cam_ref))))
        rh = client.post("/v1/heatmap", files={"file": (path.name, data)}, data={"disease_id": str(cid)})
        assert rh.status_code == 200, rh.text
        assert rh.headers["content-type"] == "image/png"
        png = cv2.imdecode(np.frombuffer(rh.content, np.uint8), cv2.IMREAD_COLOR)
        jpg = cv2.imread(str(gdir / f"heatmap_{cid}.jpg"), cv2.IMREAD_COLOR)
        assert png.shape == jpg.shape, (png.shape, jpg.shape)
        png_corrs.append(corr(png, jpg))
    row["cam_corr"], row["cam_maxdiff"], row["png_corr"] = min(cam_corrs), max(cam_diffs), min(png_corrs)

    # ---- вердикт
    checks = [
        (row["x"] <= TOL_X, f"препроцесинг max|Δ| {row['x']:.2e} > {TOL_X}"),
        (row["logits"] <= TOL_LOGITS, f"logits max|Δ| {row['logits']:.2e} > {TOL_LOGITS}"),
        (row["probs"] <= TOL_PROBS, f"probs max|Δ| {row['probs']:.2e} > {TOL_PROBS}"),
        (row["ood"] <= TOL_OOD, f"ood_score |Δ| {row['ood']:.2e} > {TOL_OOD}"),
        (row["decisions"], "is_detected / level / threshold / порядок predictions не збігаються"),
        (row["report"], "global_report або removed_sentences не збігаються"),
        (row["warnings"], "input_warnings або unreliable не збігаються"),
        (row["cam_corr"] >= MIN_CORR, f"кореляція CAM {row['cam_corr']:.4f} < {MIN_CORR}"),
        (row["png_corr"] >= MIN_CORR, f"кореляція PNG heatmap {row['png_corr']:.4f} < {MIN_CORR}"),
    ]
    fails = [msg for ok, msg in checks if not ok]
    row["ok"] = not fails
    PARITY_ROWS.append(row)
    if not row["report"]:
        fails.append(f"звіт сервісу: {res['global_report']!r}\nеталон: {ref['global_report']!r}")
    assert not fails, "\n".join(fails)
