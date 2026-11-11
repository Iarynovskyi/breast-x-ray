"""Паритет DICOM-шляху з JPEG-шляхом на еталонах етапу A (GOLDEN_DIR; без нього — пропуск).

Еталонний JPEG загортається в DICOM у пам'яті (на диск нічого не пишеться: еталони MIMIC під DUA):
  dcm8_m2   — 8 біт, MONOCHROME2                       -> побітово як JPEG;
  dcm8_m1   — 8 біт, MONOCHROME1 (255 − x)             -> побітово як JPEG;
  dcm8_j2k  — 8 біт, JPEG 2000 без втрат               -> побітово як JPEG;
  dcm16_m2  — 16 біт, x·257, DICOM_HISTEQ=never        -> як JPEG у допусках паритету;
  dcm16_m1  — 16 біт, (255 − x)·257, MONOCHROME1, never -> те саме;
  dcm16_auto — 16 біт, x·257, DICOM_HISTEQ=auto (за замовчуванням): вирівнювання гістограми як у MIMIC-CXR-JPG.
              Тут очікуваний вхід — equalizeHist(JPEG), а не сам JPEG; Δ від JPEG друкується в таблиці для звіту.

16 біт проходять min-max нормалізацію (як MIMIC): «як JPEG» вони лише для JPEG з повним діапазоном 0..255. Для
інших (synthetic_gray — суцільний сірий) очікуваний вхід — розтягнутий min-max JPEG; таблиця це позначає.
Допуски — ті самі, що в test_parity.py (не послаблювати без узгодження).
"""

from __future__ import annotations

import copy
import dataclasses
import json
import os
from pathlib import Path

import cv2
import numpy as np
import pytest
from pydicom.uid import JPEG2000Lossless

from inference.dicom import _minmax_uint8
from inference.runtime import calibrate, preprocess
from inference.service import cam_to_mask
from tests.conftest import DICOM_ROWS
from tests.dicom_utils import gray_of, make_dicom

TOL_X = 1e-4
TOL_PROBS = 1e-4
TOL_LOGITS = 1e-4
TOL_OOD = 1e-4
MIN_CORR = 0.99

GOLDEN = os.environ.get("GOLDEN_DIR")

VARIANTS = ("dcm8_m2", "dcm8_m1", "dcm8_j2k", "dcm16_m2", "dcm16_m1", "dcm16_auto")


def _items():
    if not GOLDEN:
        return [pytest.param(None, None, id="no-golden", marks=pytest.mark.skip(reason="GOLDEN_DIR не задано"))]
    manifest = json.loads((Path(GOLDEN) / "manifest.json").read_text(encoding="utf-8"))
    return [pytest.param(it, v, id=f"{it['id']}-{v}") for it in manifest["items"] for v in VARIANTS]


@pytest.fixture(scope="module")
def svc_never(service):
    s = copy.copy(service)
    s.settings = dataclasses.replace(service.settings, dicom_histeq="never")
    return s


@pytest.fixture(scope="module")
def client_never(svc_never):
    from fastapi.testclient import TestClient

    from inference.main import create_app

    with TestClient(create_app(service=svc_never)) as c:
        yield c


def corr(a, b) -> float:
    a = np.asarray(a, np.float64).ravel()
    b = np.asarray(b, np.float64).ravel()
    if a.std() == 0 or b.std() == 0:
        return 1.0 if np.allclose(a, b, atol=1e-6) else 0.0
    return float(np.corrcoef(a, b)[0, 1])


def max_dprob(a: dict, b: dict) -> float:
    pairs = zip(a["predictions"], b["predictions"], strict=True)
    return max(abs(p["probability"] - q["probability"]) for p, q in pairs)


def build(variant: str, g: np.ndarray) -> tuple[bytes, np.ndarray]:
    """-> (DICOM, сіре 8-бітне зображення, яке має отримати модель)."""
    g16 = g.astype(np.uint16) * 257
    if variant == "dcm8_m2":
        return make_dicom(g), g
    if variant == "dcm8_m1":
        return make_dicom(255 - g, photometric="MONOCHROME1"), g
    if variant == "dcm8_j2k":
        return make_dicom(g, transfer_syntax=JPEG2000Lossless), g
    if variant == "dcm16_m2":
        return make_dicom(g16, bits=16), _minmax_uint8(g16)
    if variant == "dcm16_m1":
        return make_dicom(65535 - g16, bits=16, photometric="MONOCHROME1"), 255 - _minmax_uint8(65535 - g16)
    if variant == "dcm16_auto":
        return make_dicom(g16, bits=16), cv2.equalizeHist(_minmax_uint8(g16))
    raise ValueError(variant)


@pytest.mark.parametrize(("item", "variant"), _items())
def test_dicom_parity(item, variant, service, svc_never, client, client_never):
    gdir = Path(GOLDEN) / item["id"]
    jpg = next(iter(sorted(gdir.glob("input.*"))))
    data = jpg.read_bytes()
    rgb = cv2.cvtColor(cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)
    if not ((rgb[..., 0] == rgb[..., 1]).all() and (rgb[..., 1] == rgb[..., 2]).all()):
        pytest.skip("еталон кольоровий — у монохромний DICOM без втрат не загортається")
    g = gray_of(data)
    dcm, expected_gray = build(variant, g)
    same_as_jpeg = bool((expected_gray == g).all())
    expected_rgb = cv2.cvtColor(expected_gray, cv2.COLOR_GRAY2RGB)
    never = variant in ("dcm16_m2", "dcm16_m1")
    http, dsvc = (client_never, svc_never) if never else (client, service)

    # ---- відповідь /v1/analyze-dicom проти JPEG-шляху на очікуваному вході
    r = http.post("/v1/analyze-dicom", files={"file": ("x.dcm", dcm, "application/dicom")})
    assert r.status_code == 200, r.text
    got = r.json()
    assert got["image"] == {"width": g.shape[1], "height": g.shape[0]}
    ref = service.analyze_rgb(expected_rgb, debug=True)  # JPEG-шлях на очікуваному 8-бітному вході
    dbg = ref.pop("_debug")
    ref = json.loads(json.dumps(ref))  # як після серіалізації (float, None)

    # тензор / logits / probs — напряму через сервіс з тим самим DICOM-декодуванням
    dicom_rgb = dsvc.decode_dicom(dcm).rgb
    b = service.bundle
    x = preprocess(dicom_rgb, b.spec)
    out = b.classify(x)
    probs = calibrate(out["logits"], b.calib, b.names)[0]
    dx = float(np.abs(x - dbg["x"]).max())
    dlogits = float(np.abs(out["logits"][0] - dbg["logits"]).max())
    dprobs_http = max_dprob(got, ref)
    dprobs = max(float(np.abs(probs - dbg["probs"]).max()), dprobs_http)
    dood = abs((got["ood_score"] or 0.0) - (ref["ood_score"] or 0.0))
    decisions = [(p["id"], p["is_detected"], p["level"]) for p in got["predictions"]] == [
        (p["id"], p["is_detected"], p["level"]) for p in ref["predictions"]
    ]
    report = got["global_report"] == ref["global_report"] and got["removed_sentences"] == ref["removed_sentences"]
    warns = got["input_warnings"] == ref["input_warnings"] and got["unreliable"] == ref["unreliable"]
    triage = got["triage"]["decision"] == ref["triage"]["decision"]

    # ---- render: 8-бітне зображення до resize і pad
    rr = http.post("/v1/render", files={"file": ("x.dcm", dcm, "application/dicom")})
    render = cv2.imdecode(np.frombuffer(rr.content, np.uint8), cv2.IMREAD_UNCHANGED)
    render_ok = render.shape == g.shape and bool((render == expected_gray).all())

    # ---- маска CAM: DICOM проти маски з еталонного cam_<id>.npy (обрізаної й масштабованої так само)
    cls = int(item["cam_classes"][0])
    m = http.post(
        "/v1/heatmap-dicom", files={"file": ("x.dcm", dcm, "application/dicom")}, data={"disease_id": str(cls)}
    )
    mask = cv2.imdecode(np.frombuffer(m.content, np.uint8), cv2.IMREAD_UNCHANGED)
    if same_as_jpeg:
        ref_cam = np.load(gdir / f"cam_{cls}.npy").astype(np.float32)
        ref_mask = cam_to_mask(ref_cam, g.shape[0], g.shape[1], int(b.spec["img_size"]))
    else:
        _, cam = service.cam(cv2.imencode(".png", expected_gray)[1].tobytes(), cls)
        ref_mask = cam_to_mask(cam, g.shape[0], g.shape[1], int(b.spec["img_size"]))
    mask_corr = corr(mask, ref_mask)

    ok = (
        dx <= TOL_X
        and dlogits <= TOL_LOGITS
        and dprobs <= TOL_PROBS
        and dood <= TOL_OOD
        and decisions
        and report
        and warns
        and triage
        and render_ok
        and mask.shape == g.shape
        and mask_corr >= MIN_CORR
    )
    # для звіту: наскільки dcm16_auto (вирівнювання гістограми) відходить від самого JPEG
    vs_jpeg = None
    if not same_as_jpeg:
        jp = service.analyze(data)
        vs_jpeg = max_dprob(got, jp)
    DICOM_ROWS.append(
        {
            "id": f"{item['id']}/{variant}",
            "x": dx,
            "logits": dlogits,
            "probs": dprobs,
            "ood": dood,
            "decisions": decisions and triage,
            "report": report,
            "warnings": warns,
            "render": render_ok,
            "mask_corr": mask_corr,
            "as_jpeg": same_as_jpeg,
            "vs_jpeg": vs_jpeg,
            "ok": ok,
        }
    )
    assert render_ok, "render відрізняється від очікуваного 8-бітного зображення"
    assert dx <= TOL_X, f"тензор: max|Δ| = {dx}"
    assert dlogits <= TOL_LOGITS, f"logits: max|Δ| = {dlogits}"
    assert dprobs <= TOL_PROBS, f"probs: max|Δ| = {dprobs}"
    assert dood <= TOL_OOD, f"ood: |Δ| = {dood}"
    assert decisions and triage, "is_detected / level / triage відрізняються"
    assert report, "звіт або removed_sentences відрізняються"
    assert warns, "input_warnings / unreliable відрізняються"
    assert mask.shape == g.shape and mask_corr >= MIN_CORR, f"маска: corr = {mask_corr}"
