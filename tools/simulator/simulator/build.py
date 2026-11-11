"""PNG / JPEG -> DICOM Digital X-Ray (For Presentation), як від апарата.

Ідентифікатори вигадані: PatientID SIM-xxxxx, PatientName ANON^SIM; дата й час — зараз; усі UID — нові.
Справжніх даних пацієнтів у файлі немає (NIH ChestX-ray14 і так анонімізований).
"""

from __future__ import annotations

import hashlib
import io
from datetime import datetime
from pathlib import Path

import numpy as np
from PIL import Image
from pydicom.dataset import Dataset, FileMetaDataset
from pydicom.uid import DigitalXRayImageStorageForPresentation, ExplicitVRLittleEndian, generate_uid

from . import __version__

IMPLEMENTATION_VERSION = f"MEDISCAN_SIM_{__version__}"[:16]


def sim_patient_id(key: str) -> str:
    """Стабільний вигаданий ідентифікатор: ті самі пацієнти джерела -> той самий SIM-ID між запусками
    (так зв'язуються follow-up знімки). Ключ NIH — числовий номер, уже анонімізований."""
    if key.isdigit():
        return f"SIM-{int(key):05d}"
    return f"SIM-F{int(hashlib.sha256(key.encode()).hexdigest()[:8], 16) % 100000:05d}"


def load_gray(path: Path) -> np.ndarray:
    """-> uint8 [H, W]. Кольорові / RGBA зображення -> яскравість (Pillow, ITU-R 601-2)."""
    with Image.open(path) as im:
        if im.mode in ("I;16", "I;16B", "I"):
            a = np.asarray(im).astype(np.float64)
            a = (a - a.min()) * 255.0 / max(a.max() - a.min(), 1.0)
            return a.astype(np.uint8)
        return np.asarray(im.convert("L"), dtype=np.uint8)


def build(
    pixels: np.ndarray,
    *,
    patient_id: str,
    view: str = "PA",
    spacing: tuple[float, float] | None = None,
    bits: int = 8,
    station: str = "SIMULATOR",
    now: datetime | None = None,
) -> Dataset:
    """uint8 [H, W] -> DICOM DX MONOCHROME2. bits=16: значення × 257 (повний шлях 16-бітної конвертації)."""
    if pixels.dtype != np.uint8 or pixels.ndim != 2:
        raise ValueError("очікується uint8 [H, W]")
    if bits not in (8, 16):
        raise ValueError("bits: 8 або 16")
    now = now or datetime.now()
    meta = FileMetaDataset()
    meta.MediaStorageSOPClassUID = DigitalXRayImageStorageForPresentation
    meta.MediaStorageSOPInstanceUID = generate_uid()
    meta.TransferSyntaxUID = ExplicitVRLittleEndian
    meta.ImplementationVersionName = IMPLEMENTATION_VERSION

    ds = Dataset()
    ds.file_meta = meta
    ds.SpecificCharacterSet = "ISO_IR 192"
    ds.SOPClassUID = meta.MediaStorageSOPClassUID
    ds.SOPInstanceUID = meta.MediaStorageSOPInstanceUID
    ds.StudyInstanceUID = generate_uid()
    ds.SeriesInstanceUID = generate_uid()
    date, time = now.strftime("%Y%m%d"), now.strftime("%H%M%S")
    ds.StudyDate = ds.SeriesDate = ds.ContentDate = ds.AcquisitionDate = date
    ds.StudyTime = ds.SeriesTime = ds.ContentTime = ds.AcquisitionTime = time
    ds.StudyID = "1"
    ds.AccessionNumber = ""
    ds.StudyDescription = "Chest X-ray"
    ds.SeriesDescription = f"Chest {view}"
    ds.SeriesNumber = 1
    ds.InstanceNumber = 1
    ds.PatientID = patient_id
    ds.PatientName = "ANON^SIM"
    ds.PatientBirthDate = ""
    ds.PatientSex = ""
    ds.ReferringPhysicianName = ""
    ds.Manufacturer = "MediScan simulator"
    ds.StationName = station
    ds.Modality = "DX"
    ds.PresentationIntentType = "FOR PRESENTATION"
    ds.BodyPartExamined = "CHEST"
    ds.ViewPosition = view
    ds.PatientOrientation = ""
    ds.ImageType = ["DERIVED", "PRIMARY"]
    ds.BurnedInAnnotation = "NO"
    if spacing is not None:
        ds.ImagerPixelSpacing = [f"{spacing[0]:g}", f"{spacing[1]:g}"]

    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.Rows, ds.Columns = pixels.shape
    ds.PixelRepresentation = 0
    if bits == 8:
        ds.BitsAllocated = ds.BitsStored = 8
        ds.HighBit = 7
        ds.PixelData = np.ascontiguousarray(pixels).tobytes()
    else:
        ds.BitsAllocated = ds.BitsStored = 16
        ds.HighBit = 15
        ds.PixelData = (pixels.astype(np.uint16) * 257).astype("<u2").tobytes()
    ds.RescaleIntercept, ds.RescaleSlope, ds.RescaleType = "0", "1", "US"
    ds.WindowCenter, ds.WindowWidth = (128, 256) if bits == 8 else (32768, 65536)
    return ds


def to_bytes(ds: Dataset) -> bytes:
    buf = io.BytesIO()
    ds.save_as(buf, enforce_file_format=True)
    return buf.getvalue()
