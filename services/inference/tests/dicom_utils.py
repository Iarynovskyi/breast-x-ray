"""DICOM для тестів: збирається в пам'яті з масиву пікселів (на диск не пишеться — еталони MIMIC під DUA)."""

from __future__ import annotations

import io

import numpy as np
from pydicom.dataset import Dataset, FileMetaDataset
from pydicom.uid import (
    DigitalXRayImageStorageForPresentation,
    ExplicitVRLittleEndian,
    generate_uid,
)


def make_dicom(
    pixels: np.ndarray,
    *,
    bits: int = 8,
    photometric: str = "MONOCHROME2",
    modality: str = "DX",
    transfer_syntax=None,
    rescale: tuple[float, float] | None = None,
    window: tuple[float, float] | None = None,
    preamble: bool = True,
) -> bytes:
    """pixels: uint8 / uint16 [H, W] або [F, H, W]. transfer_syntax: None (без стиснення) або UID стиснення без втрат
    (RLELossless, JPEGLSLossless, JPEG2000Lossless, JPEGLosslessSV1)."""
    arr = np.ascontiguousarray(pixels)
    meta = FileMetaDataset()
    meta.MediaStorageSOPClassUID = DigitalXRayImageStorageForPresentation
    meta.MediaStorageSOPInstanceUID = generate_uid()
    meta.TransferSyntaxUID = ExplicitVRLittleEndian

    ds = Dataset()
    ds.file_meta = meta
    ds.SOPClassUID = meta.MediaStorageSOPClassUID
    ds.SOPInstanceUID = meta.MediaStorageSOPInstanceUID
    ds.StudyInstanceUID = generate_uid()
    ds.SeriesInstanceUID = generate_uid()
    ds.PatientID = "TEST-0001"
    ds.PatientName = "ANON^TEST"
    ds.Modality = modality
    ds.ViewPosition = "PA"
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = photometric
    if arr.ndim == 3:
        ds.NumberOfFrames = arr.shape[0]
    ds.Rows, ds.Columns = arr.shape[-2:]
    alloc = 8 if bits <= 8 else 16
    ds.BitsAllocated = alloc
    ds.BitsStored = bits
    ds.HighBit = bits - 1
    ds.PixelRepresentation = 0
    if rescale is not None:
        ds.RescaleSlope, ds.RescaleIntercept = rescale
    if window is not None:
        ds.WindowCenter, ds.WindowWidth = window
    dtype = np.uint8 if alloc == 8 else np.uint16
    ds.PixelData = arr.astype(dtype).tobytes()
    if transfer_syntax is not None:
        ds.compress(transfer_syntax)
    buf = io.BytesIO()
    ds.save_as(buf, enforce_file_format=preamble)
    return buf.getvalue()


def make_mr(pixels: np.ndarray) -> bytes:
    return make_dicom(pixels, modality="MR")


def gray_of(data: bytes) -> np.ndarray:
    """JPEG / PNG -> сіре uint8 (R-канал декодування cv2 у RGB; для сірих JPEG R = G = B)."""
    import cv2

    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    return cv2.cvtColor(img, cv2.COLOR_BGR2RGB)[..., 0]


def as_dataset(data: bytes) -> Dataset:
    import pydicom

    return pydicom.dcmread(io.BytesIO(data))
