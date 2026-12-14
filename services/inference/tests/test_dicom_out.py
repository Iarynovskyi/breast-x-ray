from __future__ import annotations

import io

import cv2
import numpy as np
import pytest
from PIL import Image
from pydicom.uid import generate_uid

from inference import dicom, dicom_out
from tests import synthetic
from tests.dicom_utils import as_dataset, make_dicom, make_mr

SECRET = "SECRET-IVANENKO-0042"


def _gray(h: int = 300, w: int = 200) -> np.ndarray:
    rng = np.random.default_rng(1)
    return cv2.GaussianBlur(rng.integers(0, 255, (h, w), dtype=np.uint8), (0, 0), 2)


def jpeg_with_exif(img: np.ndarray, orientation: int = 1) -> bytes:
    pil = Image.fromarray(img)
    exif = Image.Exif()
    exif[0x010E] = SECRET
    exif[0x010F] = "PhoneMaker"
    exif[0x0112] = orientation
    exif[0x8825] = {1: "N", 2: (50.0, 27.0, 0.0), 3: "E", 4: (30.0, 31.0, 0.0)}
    buf = io.BytesIO()
    pil.save(buf, "JPEG", quality=95, exif=exif.tobytes())
    data = buf.getvalue()
    assert b"Exif" in data and SECRET.encode() in data
    return data


def meta(**kw) -> dict:
    m = {
        "study_uid": generate_uid(),
        "series_uid": generate_uid(),
        "sop_uid": generate_uid(),
        "patient_id": "MEDISCAN-0123456789abcdef0123",
        "view_position": "PA",
        "date": "20261112",
        "time": "101530",
        "tz_offset": "+0200",
        "device": "desktop",
    }
    m.update(kw)
    return m


def test_wrap_jpeg_strips_exif_and_gps():
    img = _gray()
    src = jpeg_with_exif(img)
    out = dicom_out.wrap_image(src, meta())
    for marker in (b"Exif", b"GPS", SECRET.encode(), b"PhoneMaker", b"\xff\xe1"):
        assert marker not in out
    ds = as_dataset(out)
    assert ds.SOPClassUID == dicom_out.SC_SOP_CLASS
    assert ds.Modality == "DX" and ds.ViewPosition == "PA"
    assert ds.PatientID == "MEDISCAN-0123456789abcdef0123"
    assert str(ds.PatientName) == "" and ds.PatientBirthDate == "" and ds.PatientSex == ""
    assert (ds.StudyDate, ds.StudyTime, ds.TimezoneOffsetFromUTC) == ("20261112", "101530", "+0200")
    assert ds.ConversionType == "WSD"
    decoded = cv2.cvtColor(cv2.imdecode(np.frombuffer(src, np.uint8), cv2.IMREAD_COLOR), cv2.COLOR_BGR2GRAY)
    assert np.array_equal(ds.pixel_array, decoded)


def test_wrap_applies_exif_orientation():
    img = _gray(300, 200)
    ds = as_dataset(dicom_out.wrap_image(jpeg_with_exif(img, orientation=6), meta(device="mobile")))
    assert (ds.Rows, ds.Columns) == (200, 300)
    assert ds.SeriesDescription == "Phone photo" and ds.ConversionType == "SI"
    uk = as_dataset(dicom_out.wrap_image(jpeg_with_exif(img, orientation=6), meta(device="mobile", lang="uk")))
    assert uk.SeriesDescription == "Фото з телефона"


def test_wrap_png_is_same_input_as_png():
    img = _gray()
    png = cv2.imencode(".png", img)[1].tobytes()
    out = dicom_out.wrap_image(png, meta(view_position=""))
    assert np.array_equal(dicom.dicom_to_image(out).rgb[..., 0], img)
    assert as_dataset(out).ViewPosition == ""


def _tinted(img: np.ndarray, bgr: tuple[float, float, float]) -> bytes:
    col = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR).astype(np.float32) * np.array(bgr, np.float32)
    return cv2.imencode(".jpg", np.clip(col, 0, 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 95])[1].tobytes()


def test_wrap_keeps_color_only_for_clearly_colored_images():
    photo = synthetic.png_bytes("synthetic_color_photo")
    ds = as_dataset(dicom_out.wrap_image(photo, meta(device="mobile"), keep_color_at=25.0))
    assert (ds.SamplesPerPixel, ds.PhotometricInterpretation) == (3, "RGB")
    rgb = cv2.cvtColor(cv2.imdecode(np.frombuffer(photo, np.uint8), cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)
    assert np.array_equal(ds.pixel_array, rgb)
    assert np.array_equal(dicom.dicom_to_image(dicom_out.wrap_image(photo, meta(), keep_color_at=25.0)).rgb, rgb)
    assert as_dataset(dicom_out.wrap_image(photo, meta())).PhotometricInterpretation == "MONOCHROME2"
    tinted = _tinted(_gray(), (0.9, 1.0, 1.1))
    assert as_dataset(dicom_out.wrap_image(tinted, meta(), keep_color_at=25.0)).PhotometricInterpretation == (
        "MONOCHROME2"
    )


@pytest.mark.parametrize(
    "data, msg",
    [
        (b"GIF89a....", "JPEG or PNG expected"),
        (b"\xff\xd8\xff\xe0broken", "Could not read the image"),
    ],
)
def test_wrap_rejects_bad_files(data, msg):
    with pytest.raises(dicom.DicomError, match=msg):
        dicom_out.wrap_image(data, meta())


def test_wrap_rejects_bad_view():
    with pytest.raises(ValueError):
        dicom_out.wrap_image(cv2.imencode(".png", _gray())[1].tobytes(), meta(view_position="LL"))


def test_dicom_meta():
    raw = make_dicom(_gray())
    m = dicom_out.dicom_meta(raw)
    ds = as_dataset(raw)
    assert m["study_uid"] == ds.StudyInstanceUID and m["sop_uid"] == ds.SOPInstanceUID
    assert m["patient_id"] == "TEST-0001" and m["modality"] == "DX" and m["view_position"] == "PA"


def test_dicom_meta_rejects_broken_and_non_xray():
    raw = make_dicom(_gray())
    with pytest.raises(dicom.DicomError):
        dicom_out.dicom_meta(raw[: len(raw) // 2])
    with pytest.raises(dicom.DicomError, match="рентгенограми"):
        dicom_out.dicom_meta(make_mr(_gray()))
    with pytest.raises(dicom.DicomError, match="Очікується файл DICOM"):
        dicom_out.dicom_meta(cv2.imencode(".png", _gray())[1].tobytes())


PREDICTIONS = [
    {"id": 9, "name_uk": "Плевральний випіт", "name_en": "Pleural Effusion", "level": "likely", "probability": 0.85},
    {"id": 1, "name_uk": "Кардіомегалія", "name_en": "Cardiomegaly", "level": "unlikely", "probability": 0.05},
]


def sr_payload(kind: str, **kw) -> dict:
    p = {
        "kind": kind,
        "lang": "uk",
        "series_uid": generate_uid(),
        "sop_uid": generate_uid(),
        "series_number": 9002,
        "model_version": "run_test · 01234567",
        "triage": "Першочергово (бал 0.83, поріг 0.77, ціль чутливості 0.98)",
        "predictions": PREDICTIONS,
        "verdicts": [{"class_id": 9, "verdict": "disagree", "comment": "випіт малий"}],
        "conclusion": "Ймовірні ознаки: плевральний випіт.",
        "confirmed_by": "doc1",
        "facility": "Тестова лікарня",
    }
    p.update(kw)
    return p


def sr_texts(ds) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for it in ds.ContentSequence:
        if it.ValueType == "CONTAINER":
            out += sr_texts(it)
        else:
            out.append((it.ConceptNameCodeSequence[0].CodeMeaning, str(getattr(it, "TextValue", ""))))
    return out


def sr_sections(ds) -> list[str]:
    return [it.ConceptNameCodeSequence[0].CodeMeaning for it in ds.ContentSequence if it.ValueType == "CONTAINER"]


PATIENT_TAGS = (
    "PatientName",
    "PatientID",
    "PatientBirthDate",
    "PatientSex",
    "OtherPatientIDsSequence",
    "PatientAddress",
    "PatientAge",
    "IssuerOfPatientID",
)


def assert_no_extra_patient_data(out, original):
    for tag in PATIENT_TAGS:
        if tag in original:
            assert str(out.get(tag, "")) == str(original.get(tag)), tag
        else:
            assert str(out.get(tag, "") or "") == "", tag


def test_sr_confirmed():
    import highdicom as hd

    raw = make_dicom(_gray())
    orig = as_dataset(raw)
    out = dicom_out.build_sr(raw, sr_payload("confirmed"))
    ds = as_dataset(out)
    assert ds.SOPClassUID == "1.2.840.10008.5.1.4.1.1.88.33"
    assert ds.StudyInstanceUID == orig.StudyInstanceUID and ds.SeriesInstanceUID != orig.SeriesInstanceUID
    assert ds.SeriesDescription == "MediScan AI" and ds.Manufacturer == "MediScan"
    assert ds.VerificationFlag == "VERIFIED" and ds.CompletionFlag == "COMPLETE"
    texts = sr_texts(ds)
    assert ("Comment", dicom_out.TEXTS["uk"]["disclaimer"]) in texts
    assert ("Algorithm Version", "run_test · 01234567") in texts
    assert ("Finding", "Першочергово (бал 0.83, поріг 0.77, ціль чутливості 0.98)") in texts
    assert sr_sections(ds) == ["Сортування", "Стани", "Висновок лікаря"]
    sec = [it for it in ds.ContentSequence if it.ValueType == "CONTAINER"]
    assert {it.ConceptNameCodeSequence[0].CodingSchemeDesignator for it in sec} == {"99MEDISCAN"}
    assert len(sec[1].ContentSequence) == len(PREDICTIONS)
    assert ("Finding", "Плевральний випіт (Pleural Effusion): ймовірно, 85%; лікар: не згоден, випіт малий") in texts
    assert ("Conclusion", "Ймовірні ознаки: плевральний випіт.") in texts
    ev = ds.CurrentRequestedProcedureEvidenceSequence[0].ReferencedSeriesSequence[0].ReferencedSOPSequence[0]
    assert ev.ReferencedSOPInstanceUID == orig.SOPInstanceUID
    assert_no_extra_patient_data(ds, orig)
    assert hd.sr.ComprehensiveSR.from_dataset(ds) is not None


def test_sr_ai_has_no_doctor_data():
    raw = make_dicom(_gray())
    ds = as_dataset(dicom_out.build_sr(raw, sr_payload("ai")))
    texts = sr_texts(ds)
    assert ds.VerificationFlag == "UNVERIFIED"
    assert ("Comment", "Висновок лікаря ще не підтверджено.") in texts
    assert not any(m == "Conclusion" for m, _ in texts)
    assert sr_sections(ds) == ["Сортування", "Стани"]
    assert not any("лікар:" in t for _, t in texts)


def test_sr_english_by_default_lang():
    raw = make_dicom(_gray())
    payload = sr_payload("confirmed", lang="en")
    payload["predictions"] = [
        {**p, "name": {"Pleural Effusion": "Pleural effusion", "Cardiomegaly": "Cardiomegaly"}[p["name_en"]]}
        for p in PREDICTIONS
    ]
    ds = as_dataset(dicom_out.build_sr(raw, payload))
    texts = sr_texts(ds)
    assert ("Comment", "AI result, not a diagnosis. The physician makes the final decision.") in texts
    assert sr_sections(ds) == ["Triage", "Conditions", "Physician's conclusion"]
    assert ("Finding", "Pleural effusion (Pleural Effusion): likely, 85%; physician: disagree, випіт малий") in texts
    assert ("Finding", "Cardiomegaly: unlikely, 5%") in texts
    payload.pop("lang")
    assert sr_sections(as_dataset(dicom_out.build_sr(raw, payload)))[0] == "Triage"


def test_sr_view_label():
    raw = make_dicom(_gray())
    texts = sr_texts(as_dataset(dicom_out.build_sr(raw, sr_payload("ai", view="фронтальна (авто)"))))
    assert ("Comment", "Проєкція: фронтальна (авто)") in texts
    texts = sr_texts(as_dataset(dicom_out.build_sr(raw, sr_payload("ai"))))
    assert not any(t.startswith("Проєкція") for _, t in texts)


def test_sr_revoked_references_previous_version():
    raw = make_dicom(_gray())
    prev = {"series_uid": generate_uid(), "sop_uid": generate_uid()}
    payload = sr_payload(
        "revoked",
        revoked={"at": "12.11.2026 10:40", "by": "doc1", "reason": "помилка в стороні"},
        previous=[prev],
    )
    ds = as_dataset(dicom_out.build_sr(raw, payload))
    comments = [t for m, t in sr_texts(ds) if m == "Comment"]
    assert comments[0].startswith("ПІДТВЕРДЖЕННЯ СКАСОВАНО 12.11.2026 10:40 (лікар doc1)")
    assert "помилка в стороні" in comments[0]
    assert ds.VerificationFlag == "UNVERIFIED"
    ref = ds.PredecessorDocumentsSequence[0].ReferencedSeriesSequence[0].ReferencedSOPSequence[0]
    assert ref.ReferencedSOPInstanceUID == prev["sop_uid"]


def test_sc_overlay_and_caption():
    import highdicom as hd

    raw = make_dicom(_gray(400, 360))
    orig = as_dataset(raw)
    gray = _gray(400, 360)
    mask = np.zeros_like(gray)
    mask[100:300, 100:260] = 255
    payload = {
        "kind": "ai",
        "series_uid": generate_uid(),
        "sop_uid": generate_uid(),
        "series_number": 9001,
        "heatmap_label": "Плевральний випіт (ймовірно, 85%)",
        "model_version": "run_test",
    }
    ds = as_dataset(dicom_out.build_sc(raw, gray, mask, payload))
    assert ds.SOPClassUID == dicom_out.SC_SOP_CLASS
    assert ds.Modality == "OT" and ds.PhotometricInterpretation == "RGB"
    assert ds.SeriesDescription == "MediScan AI" and ds.Manufacturer == "MediScan"
    assert ds.BurnedInAnnotation == "YES" and ds.ImageComments == dicom_out.AI_DISCLAIMER
    assert ds.StudyInstanceUID == orig.StudyInstanceUID
    px = ds.pixel_array
    assert px.shape[1] == 360 and px.shape[0] > 400
    band = px.shape[0] - 400
    assert px[band + 200, 180, 0] > px[band + 200, 180, 2]
    assert px[band + 10, 10].tolist() == px[band + 10, 10, :1].tolist() * 3
    assert_no_extra_patient_data(ds, orig)
    assert hd.imread(io.BytesIO(dicom_out.build_sc(raw, gray, mask, payload))) is not None


def test_endpoints(client):
    png = cv2.imencode(".png", _gray())[1].tobytes()
    import json

    r = client.post("/v1/wrap-image", files={"file": ("x.png", png)}, data={"meta": json.dumps(meta())})
    assert r.status_code == 200 and r.headers["content-type"] == "application/dicom"
    wrapped = r.content
    r = client.post("/v1/dicom-meta", files={"file": ("x.dcm", wrapped)})
    assert r.status_code == 200 and r.json()["modality"] == "DX"
    r = client.post("/v1/dicom-meta", files={"file": ("x.dcm", b"garbage")})
    assert r.status_code == 400
    r = client.post("/v1/wrap-image", files={"file": ("x.png", png)}, data={"meta": "{"})
    assert r.status_code == 400
    p = sr_payload("ai")
    r = client.post("/v1/dicom-sr", files={"file": ("x.dcm", wrapped)}, data={"payload": json.dumps(p)})
    assert r.status_code == 200 and as_dataset(r.content).Modality == "SR"
    sc = {
        "kind": "ai",
        "series_uid": generate_uid(),
        "sop_uid": generate_uid(),
        "disease_id": 9,
        "heatmap_label": "Плевральний випіт",
        "model_version": "x",
    }
    r = client.post("/v1/dicom-sc", files={"file": ("x.dcm", wrapped)}, data={"payload": json.dumps(sc)})
    assert r.status_code == 200
    ds = as_dataset(r.content)
    assert ds.Modality == "OT" and ds.Columns == 200


def test_color_upload_is_unreliable_after_wrapping(client):
    import json

    photo = synthetic.png_bytes("synthetic_color_photo")
    r = client.post(
        "/v1/wrap-image", files={"file": ("x.png", photo)}, data={"meta": json.dumps(meta(device="mobile"))}
    )
    assert r.status_code == 200
    assert as_dataset(r.content).PhotometricInterpretation == "RGB"
    res = client.post("/v1/analyze-dicom", files={"file": ("x.dcm", r.content)}).json()
    assert res["unreliable"] is True
    assert any(w["code"] == "not_xray_color" and w["severity"] == "severe" for w in res["input_warnings"])
    gray = cv2.imencode(".png", _gray())[1].tobytes()
    r = client.post("/v1/wrap-image", files={"file": ("x.png", gray)}, data={"meta": json.dumps(meta(device="mobile"))})
    assert as_dataset(r.content).PhotometricInterpretation == "MONOCHROME2"
