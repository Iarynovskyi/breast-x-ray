"""DTO сервісу. Поля AnalysisResponseDTO — ті самі, що в дослідницькому API (mediscan.api.schemas),
плюс `triage` (режим сортування черги)."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class DiseaseResultDTO(BaseModel):
    id: int
    name_en: str
    name_uk: str
    probability: float
    threshold: float
    is_detected: bool
    level: Literal["unlikely", "possible", "likely"] | None = None


class InputWarningDTO(BaseModel):
    code: str
    severity: str  # warning | severe
    message: str


class RemovedSentenceDTO(BaseModel):
    sentence: str
    reason: str  # comparison | inconsistent
    classes: list[str] = []


class TriageDTO(BaseModel):
    """Сортування черги (rule-out). Не діагноз: рішення приймає лікар."""

    score: float = Field(description="1 − P(No Finding), відкалібровано; більше — вищий ризик")
    threshold: float = Field(description="поріг для цільової чутливості (підібрано на val)")
    decision: Literal["review", "deferrable"] = Field(
        description="deferrable — score < threshold і результат надійний (unreliable = false); інакше review"
    )
    target_sensitivity: float


class AnalysisResponseDTO(BaseModel):
    status: str
    global_report: str
    predictions: list[DiseaseResultDTO]
    removed_sentences: list[RemovedSentenceDTO] = []
    input_warnings: list[InputWarningDTO] = []
    ood_score: float | None = None
    unreliable: bool = False
    triage: TriageDTO | None = None
    threshold_method: str | None = Field(
        default=None, description="набір порогів, з яким оцінено (f1 / youden / spec90)"
    )


class ImageSizeDTO(BaseModel):
    width: int
    height: int


class DicomInfoDTO(BaseModel):
    """Як DICOM перетворено у 8 біт (без даних пацієнта)."""

    modality: str
    photometric: str
    bits_stored: int
    frames: int
    transfer_syntax: str
    modality_lut: bool
    voi_lut: bool
    normalized: bool = Field(description="min-max до 0..255 (як MIMIC-CXR-JPG); false для 8-бітних даних")
    inverted: bool = Field(description="MONOCHROME1 -> інвертовано")
    histeq: bool = Field(description="вирівнювання гістограми (як MIMIC-CXR-JPG)")


class AnalysisDicomResponseDTO(AnalysisResponseDTO):
    image: ImageSizeDTO = Field(description="розмір 8-бітного зображення (як у /v1/render)")
    dicom: DicomInfoDTO


class DicomSettingsDTO(BaseModel):
    histeq: Literal["auto", "always", "never"]
    voi: Literal["none", "apply"]


class HealthDTO(BaseModel):
    status: str
    version: str
    device: str
    classifier_backend: str
    threshold_method: str
    triage_target: float | None
    threshold_methods: list[str] = []
    triage_points: dict[str, Any] = Field(default_factory=dict, description="цілі сортування з метриками на val")
    nlp_loaded: bool
    input_guard_version: int = Field(description="2 — захист пакета + однотонні входи і входи без структури")
    dicom: DicomSettingsDTO
    runtime_in_sync: bool = Field(
        description="копія bundle_runtime у сервісі зроблена з того самого файлу, що в пакеті"
    )
    model_card: dict[str, Any]
