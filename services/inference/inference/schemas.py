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


class HealthDTO(BaseModel):
    status: str
    version: str
    device: str
    classifier_backend: str
    threshold_method: str
    triage_target: float | None
    nlp_loaded: bool
    runtime_in_sync: bool = Field(
        description="копія bundle_runtime у сервісі зроблена з того самого файлу, що в пакеті"
    )
    model_card: dict[str, Any]
