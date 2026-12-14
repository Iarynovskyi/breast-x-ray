from __future__ import annotations

import io
from datetime import datetime
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from . import dicom, runtime

SERIES_DESCRIPTION = "MediScan AI"
MANUFACTURER = "MediScan"
MODEL_NAME = "MediScan AI"
TEXTS: dict[str, dict[str, str]] = {
    "en": {
        "disclaimer": "AI result, not a diagnosis. The physician makes the final decision.",
        "not_confirmed": "The physician's conclusion is not confirmed yet.",
        "view": "View: {view}",
        "revoked": "CONFIRMATION REVOKED {at} (physician {by}). The conclusion of the previous version is void. "
        "Reason: {reason}",
        "doctor": "physician: {verdict}",
        "unreliable": "The image is unreliable for automated analysis: {reasons}",
        "sec_triage": "Triage",
        "sec_findings": "Conditions",
        "sec_conclusion": "Physician's conclusion",
        "sc_heatmap": "MediScan AI · heatmap: {label}",
        "sc_model": "Model: {model}",
        "sc_confirmed": " · confirmed by physician",
        "sc_not_confirmed": " · not confirmed by physician",
        "sc_derivation": "Grad-CAM heatmap: {label}",
        "level.likely": "likely",
        "level.possible": "possible",
        "level.unlikely": "unlikely",
        "verdict.agree": "agree",
        "verdict.disagree": "disagree",
        "study_manual": "Chest X-ray (manual upload)",
        "series_mobile": "Phone photo",
        "series_manual": "Manual upload",
    },
    "uk": {
        "disclaimer": "Результат ШІ, не є діагнозом. Остаточне рішення приймає лікар.",
        "not_confirmed": "Висновок лікаря ще не підтверджено.",
        "view": "Проєкція: {view}",
        "revoked": "ПІДТВЕРДЖЕННЯ СКАСОВАНО {at} (лікар {by}). Висновок попередньої версії недійсний. "
        "Причина: {reason}",
        "doctor": "лікар: {verdict}",
        "unreliable": "Знімок ненадійний для автоматичного аналізу: {reasons}",
        "sec_triage": "Сортування",
        "sec_findings": "Стани",
        "sec_conclusion": "Висновок лікаря",
        "sc_heatmap": "MediScan AI · теплова карта: {label}",
        "sc_model": "Модель: {model}",
        "sc_confirmed": " · підтверджено лікарем",
        "sc_not_confirmed": " · не підтверджено лікарем",
        "sc_derivation": "Теплова карта Grad-CAM: {label}",
        "level.likely": "ймовірно",
        "level.possible": "можливо",
        "level.unlikely": "малоймовірно",
        "verdict.agree": "згоден",
        "verdict.disagree": "не згоден",
        "study_manual": "Рентгенограма ОГК (завантажено вручну)",
        "series_mobile": "Фото з телефона",
        "series_manual": "Завантажено вручну",
    },
}
DEFAULT_LANG = "en"


def texts(payload: dict[str, Any]) -> dict[str, str]:
    return TEXTS.get(str(payload.get("lang") or DEFAULT_LANG), TEXTS[DEFAULT_LANG])


AI_DISCLAIMER = TEXTS[DEFAULT_LANG]["disclaimer"]
LOCAL_SCHEME = "99MEDISCAN"
SC_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.7"
MAX_WRAP_SIDE = 4096
MAX_SC_SIDE = 2048
FONT_PATH = Path(__file__).with_name("fonts") / "Inter-SemiBold.ttf"


def _ds_text(v: Any) -> str:
    return str(v).strip() if v is not None else ""


def dicom_meta(data: bytes) -> dict[str, Any]:
    ds = dicom.read_dataset(data)
    for tag in ("StudyInstanceUID", "SeriesInstanceUID", "SOPInstanceUID"):
        if not _ds_text(ds.get(tag)):
            raise dicom.DicomError(f"DICOM has no {tag}")
    dicom.dicom_to_image(data)
    return {
        "study_uid": _ds_text(ds.StudyInstanceUID),
        "series_uid": _ds_text(ds.SeriesInstanceUID),
        "sop_uid": _ds_text(ds.SOPInstanceUID),
        "sop_class_uid": _ds_text(ds.get("SOPClassUID")),
        "modality": _ds_text(ds.get("Modality")).upper(),
        "view_position": _ds_text(ds.get("ViewPosition")).upper() or None,
        "patient_id": _ds_text(ds.get("PatientID")),
        "manufacturer": _ds_text(ds.get("Manufacturer")),
        "series_description": _ds_text(ds.get("SeriesDescription")),
    }


def decode_upload(data: bytes) -> np.ndarray:
    if not (data.startswith(b"\xff\xd8\xff") or data.startswith(b"\x89PNG\r\n\x1a\n")):
        raise dicom.DicomError("JPEG or PNG expected")
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        raise dicom.DicomError("Could not read the image (corrupted file?)")
    h, w = img.shape[:2]
    if min(h, w) < 64:
        raise dicom.DicomError(f"Image too small ({w}×{h} px)")
    if max(h, w) > MAX_WRAP_SIDE:
        s = MAX_WRAP_SIDE / max(h, w)
        img = cv2.resize(img, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA)
    return np.ascontiguousarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))


def wrap_image(data: bytes, meta: dict[str, Any], keep_color_at: float | None = None) -> bytes:
    from pydicom.dataset import Dataset, FileMetaDataset
    from pydicom.uid import PYDICOM_IMPLEMENTATION_UID, ExplicitVRLittleEndian

    rgb = decode_upload(data)
    color = keep_color_at is not None and runtime.image_stats(rgb)["colorfulness"] >= keep_color_at
    for key in ("study_uid", "series_uid", "sop_uid", "patient_id", "date", "time"):
        if not meta.get(key):
            raise ValueError(f"wrap_image: missing {key}")
    view = _ds_text(meta.get("view_position")).upper()
    if view not in ("", "PA", "AP"):
        raise ValueError(f"wrap_image: view {view!r}")
    mobile = meta.get("device") == "mobile"

    fm = FileMetaDataset()
    fm.MediaStorageSOPClassUID = SC_SOP_CLASS
    fm.MediaStorageSOPInstanceUID = meta["sop_uid"]
    fm.TransferSyntaxUID = ExplicitVRLittleEndian
    fm.ImplementationClassUID = PYDICOM_IMPLEMENTATION_UID

    ds = Dataset()
    ds.file_meta = fm
    ds.SpecificCharacterSet = "ISO_IR 192"
    ds.SOPClassUID = SC_SOP_CLASS
    ds.SOPInstanceUID = meta["sop_uid"]
    ds.StudyInstanceUID = meta["study_uid"]
    ds.SeriesInstanceUID = meta["series_uid"]
    ds.PatientID = meta["patient_id"]
    ds.PatientName = ""
    ds.PatientBirthDate = ""
    ds.PatientSex = ""
    ds.StudyDate = ds.SeriesDate = ds.ContentDate = meta["date"]
    ds.StudyTime = ds.SeriesTime = ds.ContentTime = meta["time"]
    if meta.get("tz_offset"):
        ds.TimezoneOffsetFromUTC = meta["tz_offset"]
    ds.StudyID = ""
    ds.AccessionNumber = ""
    ds.ReferringPhysicianName = ""
    tx = texts(meta)
    ds.StudyDescription = tx["study_manual"]
    ds.SeriesDescription = tx["series_mobile"] if mobile else tx["series_manual"]
    ds.Modality = "DX"
    ds.ConversionType = "SI" if mobile else "WSD"
    ds.BodyPartExamined = "CHEST"
    ds.ViewPosition = view
    ds.SeriesNumber = 1
    ds.InstanceNumber = 1
    ds.PatientOrientation = ""
    ds.ImageType = ["DERIVED", "SECONDARY"]
    ds.SecondaryCaptureDeviceManufacturer = MANUFACTURER
    ds.SecondaryCaptureDeviceManufacturerModelName = "MediScan upload"
    ds.DateOfSecondaryCapture = meta["date"]
    ds.TimeOfSecondaryCapture = meta["time"]
    if color:
        ds.SamplesPerPixel = 3
        ds.PhotometricInterpretation = "RGB"
        ds.PlanarConfiguration = 0
        pixels = rgb
    else:
        ds.SamplesPerPixel = 1
        ds.PhotometricInterpretation = "MONOCHROME2"
        pixels = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    ds.Rows, ds.Columns = pixels.shape[:2]
    ds.BitsAllocated = 8
    ds.BitsStored = 8
    ds.HighBit = 7
    ds.PixelRepresentation = 0
    ds.PixelData = np.ascontiguousarray(pixels).tobytes()

    buf = io.BytesIO()
    ds.save_as(buf, enforce_file_format=True)
    return buf.getvalue()


def _pct(p: float) -> str:
    return f"{round(p * 100)}%"


_TYPE2 = (
    "PatientName",
    "PatientID",
    "PatientBirthDate",
    "PatientSex",
    "StudyDate",
    "StudyTime",
    "ReferringPhysicianName",
    "StudyID",
    "AccessionNumber",
)


def _reference_dataset(original: bytes):
    ref = dicom.read_dataset(original)
    for k in _TYPE2:
        if k not in ref:
            setattr(ref, k, "")
    return ref


def _reference(study_uid: str, series_uid: str, sop_uid: str, sop_class: str):
    from pydicom.dataset import Dataset

    d = Dataset()
    d.StudyInstanceUID = study_uid
    d.SeriesInstanceUID = series_uid
    d.SOPInstanceUID = sop_uid
    d.SOPClassUID = sop_class
    return d


def sr_lines(payload: dict[str, Any]) -> dict[str, Any]:
    tx = texts(payload)
    kind = payload["kind"]
    out: dict[str, Any] = {"comments": [tx["disclaimer"]], "triage": None, "findings": [], "conclusion": None}
    if kind == "ai":
        out["comments"].append(tx["not_confirmed"])
    if payload.get("view"):
        out["comments"].append(tx["view"].format(view=payload["view"]))
    if kind == "revoked":
        r = payload.get("revoked") or {}
        out["comments"].insert(
            0, tx["revoked"].format(at=r.get("at", ""), by=r.get("by", "-"), reason=r.get("reason", "-"))
        )
    out["triage"] = payload.get("triage") or None
    verdicts = {int(v["class_id"]): v for v in payload.get("verdicts", [])}
    for p in payload.get("predictions", []):
        name = p.get("name") or p.get("name_uk") or p["name_en"]
        label = name if name == p["name_en"] else f"{name} ({p['name_en']})"
        level = tx.get(f"level.{p.get('level') or ''}", "-")
        line = f"{label}: {level}, {_pct(p['probability'])}"
        v = verdicts.get(int(p["id"]))
        if v and kind == "confirmed":
            line += "; " + tx["doctor"].format(verdict=tx.get(f"verdict.{v['verdict']}", v["verdict"]))
            if v.get("comment"):
                line += f", {v['comment']}"
        out["findings"].append(line)
    if payload.get("unreliable"):
        reasons = "; ".join(payload.get("warnings", []))
        out["findings"].insert(0, tx["unreliable"].format(reasons=reasons))
    if kind == "confirmed" and payload.get("conclusion"):
        out["conclusion"] = payload["conclusion"]
    return out


def _person(login: str | None) -> str | None:
    if not login:
        return None
    return login if "^" in login else f"{login}^"


def build_sr(original: bytes, payload: dict[str, Any]) -> bytes:
    import highdicom as hd
    from highdicom.sr import CodedConcept, ContainerContentItem, RelationshipTypeValues, TextContentItem
    from pydicom.sr.codedict import codes

    ref = _reference_dataset(original)
    tx = texts(payload)
    lines = sr_lines(payload)
    has = RelationshipTypeValues.CONTAINS
    items = [
        TextContentItem(name=codes.DCM.AlgorithmName, value=MODEL_NAME, relationship_type=has),
        TextContentItem(
            name=codes.DCM.AlgorithmVersion,
            value=str(payload.get("model_version") or "-")[:64],
            relationship_type=has,
        ),
    ]
    items += [TextContentItem(name=codes.DCM.Comment, value=c, relationship_type=has) for c in lines["comments"]]

    def section(code: str, meaning: str, children: list) -> ContainerContentItem:
        c = ContainerContentItem(
            name=CodedConcept(value=code, scheme_designator=LOCAL_SCHEME, meaning=meaning),
            relationship_type=has,
        )
        c.ContentSequence = children
        return c

    if lines["triage"]:
        items.append(
            section(
                "MS-TRIAGE",
                tx["sec_triage"],
                [TextContentItem(name=codes.DCM.Finding, value=lines["triage"], relationship_type=has)],
            )
        )
    items.append(
        section(
            "MS-FINDINGS",
            tx["sec_findings"],
            [TextContentItem(name=codes.DCM.Finding, value=f, relationship_type=has) for f in lines["findings"]],
        )
    )
    if lines["conclusion"]:
        items.append(
            section(
                "MS-CONCLUSION",
                tx["sec_conclusion"],
                [TextContentItem(name=codes.DCM.Conclusion, value=lines["conclusion"], relationship_type=has)],
            )
        )
    root = ContainerContentItem(
        name=CodedConcept(value="18748-4", scheme_designator="LN", meaning="Diagnostic imaging report"),
        template_id=None,
    )
    root.ContentSequence = items
    previous = [
        _reference(ref.StudyInstanceUID, p["series_uid"], p["sop_uid"], "1.2.840.10008.5.1.4.1.1.88.33")
        for p in payload.get("previous", [])
    ]
    confirmed = payload["kind"] == "confirmed"
    sr = hd.sr.ComprehensiveSR(
        evidence=[ref],
        content=root,
        series_instance_uid=payload["series_uid"],
        series_number=int(payload.get("series_number", 9002)),
        sop_instance_uid=payload["sop_uid"],
        instance_number=1,
        manufacturer=MANUFACTURER,
        is_complete=True,
        is_final=confirmed,
        is_verified=confirmed,
        verifying_observer_name=_person(payload.get("confirmed_by")) if confirmed else None,
        verifying_organization=(payload.get("facility") or "MediScan") if confirmed else None,
        institution_name=payload.get("facility") or None,
        previous_versions=previous or None,
    )
    sr.SpecificCharacterSet = "ISO_IR 192"
    sr.SeriesDescription = SERIES_DESCRIPTION
    sr.ManufacturerModelName = MODEL_NAME
    sr.SoftwareVersions = str(payload.get("model_version") or "-")[:64]
    sr.ContentDate = payload.get("date") or datetime.now().strftime("%Y%m%d")
    sr.ContentTime = payload.get("time") or datetime.now().strftime("%H%M%S")
    buf = io.BytesIO()
    sr.save_as(buf, enforce_file_format=True)
    return buf.getvalue()


def overlay_heatmap(gray: np.ndarray, mask: np.ndarray) -> np.ndarray:
    base = cv2.cvtColor(gray, cv2.COLOR_GRAY2RGB).astype(np.float32)
    color = cv2.cvtColor(cv2.applyColorMap(mask, cv2.COLORMAP_JET), cv2.COLOR_BGR2RGB).astype(np.float32)
    m = mask.astype(np.float32) / 255.0
    alpha = np.clip((m - 0.2) / 0.8, 0, 1)[..., None] * 0.6
    return np.clip(base * (1 - alpha) + color * alpha, 0, 255).astype(np.uint8)


def draw_caption(rgb: np.ndarray, lines: list[str]) -> np.ndarray:
    from PIL import Image, ImageDraw, ImageFont

    h, w = rgb.shape[:2]
    size = max(10, round(w / 55))
    font = ImageFont.truetype(str(FONT_PATH), size)
    while size > 8 and max(font.getlength(x) for x in lines) > w - 2 * round(size * 0.6):
        size -= 1
        font = ImageFont.truetype(str(FONT_PATH), size)
    pad = round(size * 0.6)
    band = pad * 2 + len(lines) * round(size * 1.35)
    canvas = Image.new("RGB", (w, h + band), (13, 17, 23))
    canvas.paste(Image.fromarray(rgb), (0, band))
    d = ImageDraw.Draw(canvas)
    y = pad
    for i, line in enumerate(lines):
        d.text((pad, y), line, font=font, fill=(255, 214, 102) if i == len(lines) - 1 else (230, 235, 241))
        y += round(size * 1.35)
    return np.asarray(canvas)


def _orientation(ref) -> tuple[str, str]:
    v = ref.get("PatientOrientation")
    if v is not None and not isinstance(v, str) and len(v) == 2 and all(str(x) for x in v):
        return (str(v[0]), str(v[1]))
    return ("L", "F")


def build_sc(original: bytes, gray: np.ndarray, mask: np.ndarray, payload: dict[str, Any]) -> bytes:
    import highdicom as hd

    ref = _reference_dataset(original)
    rgb = overlay_heatmap(gray, mask)
    h, w = rgb.shape[:2]
    if max(h, w) > MAX_SC_SIDE:
        s = MAX_SC_SIDE / max(h, w)
        rgb = cv2.resize(rgb, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA)
    tx = texts(payload)
    lines = [
        tx["sc_heatmap"].format(label=payload["heatmap_label"]),
        tx["sc_model"].format(model=payload.get("model_version") or "-")
        + (tx["sc_confirmed"] if payload.get("kind") == "confirmed" else tx["sc_not_confirmed"]),
        tx["disclaimer"],
    ]
    rgb = np.ascontiguousarray(draw_caption(rgb, lines))
    sc = hd.sc.SCImage.from_ref_dataset(
        ref_dataset=ref,
        pixel_array=rgb,
        photometric_interpretation="RGB",
        bits_allocated=8,
        coordinate_system="PATIENT",
        series_instance_uid=payload["series_uid"],
        series_number=int(payload.get("series_number", 9001)),
        sop_instance_uid=payload["sop_uid"],
        instance_number=1,
        manufacturer=MANUFACTURER,
        patient_orientation=_orientation(ref),
    )
    sc.SpecificCharacterSet = "ISO_IR 192"
    sc.SeriesDescription = SERIES_DESCRIPTION
    sc.ManufacturerModelName = MODEL_NAME
    sc.SoftwareVersions = str(payload.get("model_version") or "-")[:64]
    sc.BurnedInAnnotation = "YES"
    sc.ImageComments = tx["disclaimer"]
    sc.DerivationDescription = tx["sc_derivation"].format(label=payload["heatmap_label"])[:1024]
    buf = io.BytesIO()
    sc.save_as(buf, enforce_file_format=True)
    return buf.getvalue()
