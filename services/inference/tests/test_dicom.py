"""DICOM -> зображення (inference/dicom.py) і DICOM-ендпоінти на синтетиці (без даних пацієнтів, без GOLDEN_DIR)."""

from __future__ import annotations

import cv2
import numpy as np
import pytest
from pydicom.uid import JPEG2000Lossless, JPEGLSLossless, RLELossless

from inference.dicom import DicomError, dicom_to_image, is_dicom
from tests.dicom_utils import make_dicom, make_mr


def chest_like(h: int = 300, w: int = 240, seed: int = 3) -> np.ndarray:
    """Плавні «структури» + шум, uint8, з повним діапазоном 0..255."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w] / max(h, w)
    img = 120 + 80 * np.sin(6 * xx) * np.cos(4 * yy) + rng.normal(0, 8, (h, w))
    img = cv2.GaussianBlur(img, (0, 0), 1.5)
    img = (img - img.min()) / (img.max() - img.min()) * 255
    return np.clip(np.rint(img), 0, 255).astype(np.uint8)


def raw12(h: int = 300, w: int = 240) -> np.ndarray:
    g = chest_like(h, w).astype(np.float64)
    return np.rint(300 + g / 255 * 3500).astype(np.uint16)  # 12 біт, не на весь діапазон


# ---------------------------------------------------------------- перетворення
def test_8bit_monochrome2_is_passthrough():
    g = chest_like()
    img = dicom_to_image(make_dicom(g))
    assert img.rgb.shape == (*g.shape, 3)
    assert (img.rgb[..., 0] == g).all() and (img.rgb[..., 1] == g).all() and (img.rgb[..., 2] == g).all()
    assert not img.info["normalized"] and not img.info["histeq"] and not img.info["inverted"]


def test_8bit_monochrome1_inverted_back():
    g = chest_like()
    img = dicom_to_image(make_dicom(255 - g, photometric="MONOCHROME1"))
    assert (img.rgb[..., 0] == g).all()
    assert img.info["inverted"]


@pytest.mark.parametrize("photometric", ["MONOCHROME2", "MONOCHROME1"])
def test_16bit_x257_equals_8bit_without_histeq(photometric):
    g = chest_like()
    src = g if photometric == "MONOCHROME2" else 255 - g
    img = dicom_to_image(make_dicom(src.astype(np.uint16) * 257, bits=16, photometric=photometric), histeq="never")
    assert (img.rgb[..., 0] == g).all()
    assert img.info["normalized"] and not img.info["histeq"]


def test_12bit_mimic_recipe():
    """>8 біт: min-max (відкидання дробової частини) -> equalizeHist, як у MIMIC-CXR-JPG."""
    r = raw12()
    img = dicom_to_image(make_dicom(r, bits=12))
    f = r.astype(np.float64)
    expected = cv2.equalizeHist(((f - f.min()) * 255.0 / (f.max() - f.min())).astype(np.uint8))
    assert (img.rgb[..., 0] == expected).all()
    assert img.info["normalized"] and img.info["histeq"] and img.info["bits_stored"] == 12


def test_12bit_monochrome1_inverts_before_histeq():
    r = raw12()
    a = dicom_to_image(make_dicom(r, bits=12)).rgb
    b = dicom_to_image(make_dicom(4095 - r, bits=12, photometric="MONOCHROME1")).rgb
    # Інверсія йде після min-max (порядок MIMIC): floor проти ceil дає ±1 рівень до вирівнювання гістограми.
    a0, b0 = a[..., 0].astype(np.float64), b[..., 0].astype(np.float64)
    assert np.abs(a0 - b0).mean() < 1.5
    assert np.corrcoef(a0.ravel(), b0.ravel())[0, 1] > 0.999


def test_rescale_slope_positive_does_not_change_result():
    r = raw12()
    a = dicom_to_image(make_dicom(r, bits=12)).rgb
    b = dicom_to_image(make_dicom(r, bits=12, rescale=(2.0, -1024.0)))
    assert b.info["modality_lut"]
    assert (a == b.rgb).all()


def test_voi_is_ignored_by_default_and_applied_on_request():
    r = raw12()
    plain = dicom_to_image(make_dicom(r, bits=12)).rgb
    with_window = make_dicom(r, bits=12, window=(2000.0, 1000.0))
    assert (dicom_to_image(with_window).rgb == plain).all()  # як MIMIC: вікно не застосовується
    applied = dicom_to_image(with_window, voi="apply")
    assert applied.info["voi_lut"]
    assert not (applied.rgb == plain).all()


# JPEG Lossless SV1 / Baseline: декодер є (pylibjpeg-libjpeg), а енкодера в pydicom немає — тест-вхід не зібрати.
@pytest.mark.parametrize("ts", [RLELossless, JPEGLSLossless, JPEG2000Lossless], ids=lambda u: u.name)
@pytest.mark.parametrize("bits", [8, 12])
def test_lossless_compression_is_bitwise(ts, bits):
    g = chest_like() if bits == 8 else raw12()
    data = make_dicom(g, bits=bits, transfer_syntax=ts)
    plain = dicom_to_image(make_dicom(g, bits=bits))
    comp = dicom_to_image(data)
    assert comp.info["transfer_syntax"] == str(ts)
    assert (comp.rgb == plain.rgb).all()


def test_multiframe_takes_first_frame():
    g = chest_like()
    img = dicom_to_image(make_dicom(np.stack([g, 255 - g])))
    assert (img.rgb[..., 0] == g).all() and img.info["frames"] == 2


def test_without_preamble():
    data = make_dicom(chest_like(), preamble=False)
    assert not is_dicom(data)
    assert dicom_to_image(data).rgb.shape[:2] == (300, 240)


@pytest.mark.parametrize(
    ("data", "msg"),
    [
        (make_mr(chest_like()), "Modality = MR"),
        (b"not a dicom at all" * 20, "не є коректним DICOM"),
        (make_dicom(chest_like(), modality="CT"), "лише рентгенограми"),
    ],
    ids=["mr", "garbage", "ct"],
)
def test_bad_input(data, msg):
    with pytest.raises(DicomError, match=msg):
        dicom_to_image(data)


# ---------------------------------------------------------------- ендпоінти
def _post(client, url, data, name="x.dcm", **form):
    return client.post(url, files={"file": (name, data, "application/dicom")}, data=form)


def test_analyze_dicom_contract(client):
    r = _post(client, "/v1/analyze-dicom", make_dicom(chest_like()))
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["image"] == {"width": 240, "height": 300}
    assert j["dicom"]["modality"] == "DX" and j["dicom"]["bits_stored"] == 8
    assert len(j["predictions"]) == 14 and j["triage"]["decision"] in ("review", "deferrable")
    for k in ("PatientID", "PatientName", "TEST-0001", "ANON^TEST"):  # даних пацієнта у відповіді немає
        assert k not in r.text


def test_analyze_dicom_same_as_png_for_8bit(client):
    g = chest_like()
    png = cv2.imencode(".png", g)[1].tobytes()
    a = client.post("/v1/analyze", files={"file": ("x.png", png, "image/png")}).json()
    d = _post(client, "/v1/analyze-dicom", make_dicom(g)).json()
    d.pop("image"), d.pop("dicom")
    assert d == a


@pytest.mark.parametrize(
    ("data", "code", "msg"),
    [
        (lambda: make_mr(chest_like()), 400, "Modality = MR"),
        (lambda: cv2.imencode(".png", chest_like())[1].tobytes(), 400, "DICOM"),
        (lambda: b"", 400, "Порожній"),
    ],
    ids=["mr", "png", "empty"],
)
def test_analyze_dicom_errors(client, data, code, msg):
    r = _post(client, "/v1/analyze-dicom", data())
    assert r.status_code == code
    assert msg in r.json()["detail"]


def test_render_dicom_and_png(client):
    g = chest_like()
    for data in (make_dicom(g), make_dicom(g.astype(np.uint16) * 257, bits=16), cv2.imencode(".png", g)[1].tobytes()):
        r = _post(client, "/v1/render", data)
        assert r.status_code == 200 and r.headers["content-type"] == "image/png"
        out = cv2.imdecode(np.frombuffer(r.content, np.uint8), cv2.IMREAD_UNCHANGED)
        assert out.shape == g.shape  # одноканальна, розмір оригіналу (до resize і pad)
    # 8 біт: render побітово дорівнює входу
    out = cv2.imdecode(np.frombuffer(_post(client, "/v1/render", make_dicom(g)).content, np.uint8), -1)
    assert (out == g).all()


def test_heatmap_mask_size_and_formats(client):
    g = chest_like()
    data = make_dicom(g)
    m = _post(client, "/v1/heatmap-dicom", data, disease_id="9")
    assert m.status_code == 200
    mask = cv2.imdecode(np.frombuffer(m.content, np.uint8), cv2.IMREAD_UNCHANGED)
    assert mask.shape == g.shape and mask.dtype == np.uint8
    ov = _post(client, "/v1/heatmap-dicom", data, disease_id="9", format="overlay")
    assert cv2.imdecode(np.frombuffer(ov.content, np.uint8), cv2.IMREAD_COLOR).shape == (256, 256, 3)
    png = cv2.imencode(".png", g)[1].tobytes()
    m2 = client.post(
        "/v1/heatmap", files={"file": ("x.png", png, "image/png")}, data={"disease_id": "9", "format": "mask"}
    )
    assert m2.status_code == 200 and m2.content == m.content  # той самий вхід — та сама маска
    old = client.post("/v1/heatmap", files={"file": ("x.png", png, "image/png")}, data={"disease_id": "9"})
    assert cv2.imdecode(np.frombuffer(old.content, np.uint8), cv2.IMREAD_COLOR).shape == (256, 256, 3)
    bad = _post(client, "/v1/heatmap-dicom", png, disease_id="9")
    assert bad.status_code == 400


def test_health_reports_dicom_settings(client):
    assert client.get("/v1/health").json()["dicom"] == {"histeq": "auto", "voi": "none"}
