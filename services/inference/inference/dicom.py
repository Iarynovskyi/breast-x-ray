from __future__ import annotations

import io
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

ALLOWED_MODALITIES = ("CR", "DX", "DR")
HISTEQ_MODES = ("auto", "always", "never")
VOI_MODES = ("none", "apply")


class DicomError(ValueError):
    pass


@dataclass(frozen=True)
class DicomImage:
    rgb: np.ndarray
    info: dict[str, Any]


def is_dicom(data: bytes) -> bool:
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
    if not is_dicom(data) and not ("SOPClassUID" in ds or "PixelData" in ds):
        raise DicomError("Файл не є коректним DICOM")
    return ds


def _minmax_uint8(a: np.ndarray) -> np.ndarray:
    a = a.astype(np.float64)
    lo, hi = float(a.min()), float(a.max())
    if hi <= lo:
        return np.zeros(a.shape, np.uint8)
    return np.clip((a - lo) * 255.0 / (hi - lo), 0, 255).astype(np.uint8)


def dicom_to_image(data: bytes, histeq: str = "auto", voi: str = "none") -> DicomImage:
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
    except Exception as e:
        ts = getattr(getattr(ds, "file_meta", None), "TransferSyntaxUID", None)
        name = getattr(ts, "name", None) or "невідомий"
        raise DicomError(f"Не вдалося декодувати пікселі DICOM (transfer syntax: {name})") from e
    frames = int(ds.get("NumberOfFrames", 1) or 1)
    samples = int(ds.get("SamplesPerPixel", 1) or 1)
    if frames > 1:
        arr = arr[0]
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

    if samples == 3:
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
