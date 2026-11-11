"""DICOM -> 8-бітне RGB-зображення для моделі (далі — той самий препроцесинг, що для JPEG / PNG).

Модель навчено на MIMIC-CXR-JPG (і CheXpert), а перевірено на PNG NIH. Перетворення повторює опис MIMIC-CXR-JPG
(Johnson et al., arXiv:1901.07042 v5, розд. «Chest radiographs»; сторінка датасету PhysioNet v2.1.0):
  1. пікселі — pydicom;
  2. нормалізація до [0, 255]: відняти мінімум, поділити на максимум зсунутого зображення, обрізати,
     привести до беззнакового цілого;
  3. за PhotometricInterpretation — інверсія, щоб яскравість зростала зі значенням пікселя (MONOCHROME1 -> 255 − x);
  4. вирівнювання гістограми OpenCV (cv2.equalizeHist);
  5. (у MIMIC — JPEG q95; тут не потрібен, зображення йде одразу в модель).
Код конвертації MIMIC не опублікований, тож це реалізація за текстом статті.

Відхилення й рішення (див. docs/reports/2026-11-11_phase1_backend.md):
- Modality LUT (RescaleSlope / Intercept, LUT) застосовується завжди: лінійне перетворення з додатним нахилом не
  змінює результат після min-max, а від'ємний нахил змінює напрям шкали.
- VOI LUT / вікно в MIMIC не застосовувались («no filtering or processing»), тож за замовчуванням вимкнено
  (DICOM_VOI=none); DICOM_VOI=apply — застосувати перед нормалізацією.
- 8-бітні дані (BitsStored ≤ 8: Secondary Capture, оцифровані знімки, JPEG/PNG, загорнуті в DICOM) уже
  підготовлені для показу. Їх не нормалізуємо й не вирівнюємо, лише інвертуємо MONOCHROME1. Так 8-бітний DICOM з
  JPEG дає побітово той самий вхід, що й сам JPEG.
- Вирівнювання гістограми (DICOM_HISTEQ): auto — лише для > 8 біт (сирі дані апарата, як у MIMIC);
  always / never — примусово. Повторне вирівнювання вже вирівняного JPEG MIMIC змінює ймовірності до 0.04.
"""

from __future__ import annotations

import io
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

ALLOWED_MODALITIES = ("CR", "DX", "DR")  # DR — не стандартний код DICOM, але трапляється в апаратах
HISTEQ_MODES = ("auto", "always", "never")
VOI_MODES = ("none", "apply")


class DicomError(ValueError):
    """Файл не є придатним DICOM-знімком (HTTP 400)."""


@dataclass(frozen=True)
class DicomImage:
    rgb: np.ndarray  # uint8 [H, W, 3], R = G = B
    info: dict[str, Any]  # опис перетворення без даних пацієнта


def is_dicom(data: bytes) -> bool:
    """Part 10: 128 байт преамбули + 'DICM'."""
    return len(data) >= 132 and data[128:132] == b"DICM"


_IMAGE_MAGIC = {b"\x89PNG": "PNG", b"\xff\xd8\xff": "JPEG"}


def read_dataset(data: bytes):
    import pydicom
    from pydicom.errors import InvalidDicomError

    for magic, name in _IMAGE_MAGIC.items():
        if data.startswith(magic):
            raise DicomError(f"Очікується файл DICOM, а отримано {name}")
    try:
        ds = pydicom.dcmread(io.BytesIO(data), force=not is_dicom(data))
    except (InvalidDicomError, EOFError, ValueError, TypeError, KeyError, OSError) as e:
        raise DicomError("Файл не є коректним DICOM") from e
    # force=True (файл без преамбули) «читає» і сміття — як порожній або випадковий набір елементів
    if not is_dicom(data) and not ("SOPClassUID" in ds or "PixelData" in ds):
        raise DicomError("Файл не є коректним DICOM")
    return ds


def _minmax_uint8(a: np.ndarray) -> np.ndarray:
    """MIMIC: (x − min) / max(x − min), обрізати, у беззнакове ціле (відкидання дробової частини, не округлення).
    Множимо на 255 до ділення: для цілих x·257 (16 біт з 8-бітного) результат точно дорівнює x."""
    a = a.astype(np.float64)
    lo, hi = float(a.min()), float(a.max())
    if hi <= lo:
        return np.zeros(a.shape, np.uint8)
    return np.clip((a - lo) * 255.0 / (hi - lo), 0, 255).astype(np.uint8)


def dicom_to_image(data: bytes, histeq: str = "auto", voi: str = "none") -> DicomImage:
    """Байти DICOM -> DicomImage. Помилки входу -> DicomError (з текстом українською)."""
    if histeq not in HISTEQ_MODES:
        raise ValueError(f"histeq: {histeq!r}")
    if voi not in VOI_MODES:
        raise ValueError(f"voi: {voi!r}")
    from pydicom.pixels import apply_modality_lut, apply_voi_lut

    ds = read_dataset(data)
    modality = str(ds.get("Modality", "")).upper()
    if modality not in ALLOWED_MODALITIES:
        shown = modality or "не вказано"
        raise DicomError(f"Підтримуються лише рентгенограми (Modality CR / DX), а в файлі Modality = {shown}")
    if "PixelData" not in ds:
        raise DicomError("У DICOM немає зображення (PixelData)")
    photometric = str(ds.get("PhotometricInterpretation", "MONOCHROME2")).upper()
    try:
        arr = ds.pixel_array
    except Exception as e:  # декодер стиснення, пошкоджені дані
        ts = getattr(getattr(ds, "file_meta", None), "TransferSyntaxUID", None)
        name = getattr(ts, "name", None) or "невідомий"
        raise DicomError(f"Не вдалося декодувати пікселі DICOM (transfer syntax: {name})") from e
    frames = int(ds.get("NumberOfFrames", 1) or 1)
    samples = int(ds.get("SamplesPerPixel", 1) or 1)
    if frames > 1:
        arr = arr[0]  # багатокадровий: беремо перший кадр
    bits = int(ds.get("BitsStored", 8 * arr.dtype.itemsize))
    info: dict[str, Any] = {
        "modality": modality,
        "photometric": photometric,
        "bits_stored": bits,
        "frames": frames,
        "transfer_syntax": str(getattr(getattr(ds, "file_meta", None), "TransferSyntaxUID", "") or ""),
        "modality_lut": False,
        "voi_lut": False,
        "normalized": False,
        "inverted": False,
        "histeq": False,
    }

    if samples == 3:  # кольоровий DICOM (рідко для рентгену): лише в RGB
        if photometric not in ("RGB",):
            from pydicom.pixels import convert_color_space

            arr = convert_color_space(arr, photometric, "RGB")
        rgb = np.ascontiguousarray(arr.astype(np.uint8))
        return DicomImage(rgb=rgb, info=info)
    if arr.ndim != 2:
        raise DicomError(f"Непідтримувана форма зображення DICOM: {arr.shape}")

    has_modality_lut = "ModalityLUTSequence" in ds or (
        float(ds.get("RescaleSlope", 1) or 1) != 1.0 or float(ds.get("RescaleIntercept", 0) or 0) != 0.0
    )
    x = arr
    if has_modality_lut:
        x = apply_modality_lut(x, ds)
        info["modality_lut"] = True
    if voi == "apply" and ("VOILUTSequence" in ds or "WindowCenter" in ds):
        x = apply_voi_lut(x, ds, prefer_lut=True)
        info["voi_lut"] = True

    eight_bit = bits <= 8 and not info["modality_lut"] and not info["voi_lut"]
    if eight_bit:
        g = np.clip(x, 0, 255).astype(np.uint8)
    else:
        g = _minmax_uint8(x)
        info["normalized"] = True
    if photometric == "MONOCHROME1":
        g = 255 - g
        info["inverted"] = True
    if histeq == "always" or (histeq == "auto" and not eight_bit):
        g = cv2.equalizeHist(g)
        info["histeq"] = True
    return DicomImage(rgb=cv2.cvtColor(np.ascontiguousarray(g), cv2.COLOR_GRAY2RGB), info=info)
