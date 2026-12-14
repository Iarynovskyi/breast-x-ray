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
    severity: str
    message: str


class RemovedSentenceDTO(BaseModel):
    sentence: str
    reason: str
    classes: list[str] = []


class TriageDTO(BaseModel):
    score: float = Field(description="1 - P(No Finding), відкалібровано; що більше, то вищий ризик")
    threshold: float = Field(description="поріг для цільової чутливості (підібрано на val)")
    decision: Literal["review", "deferrable"] = Field(
        description="deferrable: score < threshold і результат надійний (unreliable = false); інакше review"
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
    triage_points_test: dict[str, Any] = Field(
        default_factory=dict, description="ті самі пороги сортування з метриками на test"
    )
    triage_points_test_by_labels: dict[str, Any] = Field(
        default_factory=dict, description="ті самі пороги на test за наборами міток (chexbert / original)"
    )
    xray_gate: dict[str, Any] | None = Field(
        default=None, description="класифікатор «рентген чи ні»: пороги hard / soft; null: у пакеті його немає"
    )
    nlp_loaded: bool
    input_guard_version: int = Field(description="2: захист пакета + однотонні входи і входи без структури")
    dicom: DicomSettingsDTO
    runtime_in_sync: bool = Field(
        description="копія bundle_runtime у сервісі зроблена з того самого файлу, що в пакеті"
    )
    model_card: dict[str, Any]
    thresholds: dict[str, dict[str, float]] = Field(
        default_factory=dict, description="пороги станів за наборами (f1 / youden / spec90)"
    )
    class_stats: dict[str, dict[str, Any]] | None = Field(
        default=None, description="поширеність станів з class_stats.json пакета; null: файлу немає"
    )
