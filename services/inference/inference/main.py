from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile

from . import __version__
from .config import Settings
from .schemas import AnalysisDicomResponseDTO, AnalysisResponseDTO, HealthDTO
from .service import BadInput, InferenceService

log = logging.getLogger("inference")


def create_app(settings: Settings | None = None, service: InferenceService | None = None) -> FastAPI:
    state: dict[str, InferenceService | None] = {"service": service}

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        if state["service"] is None:
            s = settings or Settings.from_env()
            log.info("Завантаження пакета моделі: %s (device=%s)", s.bundle_dir, s.device)
            svc = InferenceService(s)
            svc.warmup()
            state["service"] = svc
            log.info("Модель готова: device=%s, runtime_in_sync=%s", svc.device, svc.runtime_in_sync)
        yield

    app = FastAPI(title="MediScan Inference", version=__version__, lifespan=lifespan)

    def svc() -> InferenceService:
        if state["service"] is None:
            raise HTTPException(status_code=503, detail="Модель ще не завантажена")
        return state["service"]

    def read(file: UploadFile, limit: int) -> bytes:
        return file.file.read(limit + 1)

    @app.post("/v1/analyze", response_model=AnalysisResponseDTO)
    def analyze(
        file: UploadFile = File(...),
        threshold_method: str | None = Form(None),
        triage_target: str | None = Form(None),
    ):
        s = svc()
        try:
            return s.analyze(read(file, s.max_bytes), False, threshold_method, triage_target)
        except BadInput as e:
            raise HTTPException(status_code=400, detail=str(e)) from e
        except Exception as e:
            log.exception("analyze: внутрішня помилка")
            raise HTTPException(status_code=500, detail="Внутрішня помилка аналізу") from e

    def run(name: str, fn, *args):
        try:
            return fn(*args)
        except BadInput as e:
            raise HTTPException(status_code=400, detail=str(e)) from e
        except Exception as e:
            log.exception("%s: внутрішня помилка", name)
            raise HTTPException(status_code=500, detail="Внутрішня помилка сервісу інференсу") from e

    def png(content: bytes) -> Response:
        return Response(content=content, media_type="image/png")

    png_doc = {200: {"content": {"image/png": {}}}}

    @app.post("/v1/analyze-dicom", response_model=AnalysisDicomResponseDTO)
    def analyze_dicom(
        file: UploadFile = File(...),
        threshold_method: str | None = Form(None, description="f1 / youden / spec90; якщо не задано, з env"),
        triage_target: str | None = Form(None, description="0.95 / 0.98; якщо не задано, з env"),
    ):
        s = svc()
        return run("analyze-dicom", s.analyze_dicom, read(file, s.max_bytes), False, threshold_method, triage_target)

    @app.post("/v1/render", response_class=Response, responses=png_doc)
    def render(file: UploadFile = File(...)):
        s = svc()
        return png(run("render", s.render_png, read(file, s.max_bytes)))

    def heatmap_impl(file: UploadFile, disease_id: int, fmt: str, kind: str) -> Response:
        s = svc()
        fn = s.heatmap_mask_png if fmt == "mask" else s.heatmap_png
        return png(run("heatmap", fn, read(file, s.max_bytes), disease_id, kind))

    @app.post("/v1/heatmap", response_class=Response, responses=png_doc)
    def heatmap(
        file: UploadFile = File(...),
        disease_id: int = Form(...),
        format: Literal["overlay", "mask"] = Form("overlay"),
    ):
        return heatmap_impl(file, disease_id, format, "auto")

    @app.post("/v1/heatmap-dicom", response_class=Response, responses=png_doc)
    def heatmap_dicom(
        file: UploadFile = File(...),
        disease_id: int = Form(...),
        format: Literal["overlay", "mask"] = Form("mask"),
    ):
        return heatmap_impl(file, disease_id, format, "dicom")

    dicom_doc = {200: {"content": {"application/dicom": {}}}}

    def dcm(content: bytes) -> Response:
        return Response(content=content, media_type="application/dicom")

    def parse_json(raw: str, name: str) -> dict:
        try:
            v = json.loads(raw)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=f"{name}: некоректний JSON") from e
        if not isinstance(v, dict):
            raise HTTPException(status_code=400, detail=f"{name}: очікується об'єкт")
        return v

    @app.post("/v1/dicom-meta")
    def dicom_meta(file: UploadFile = File(...)):
        s = svc()
        return run("dicom-meta", s.dicom_meta, read(file, s.max_bytes))

    @app.post("/v1/wrap-image", response_class=Response, responses=dicom_doc)
    def wrap_image(file: UploadFile = File(...), meta: str = Form(...)):
        s = svc()
        return dcm(run("wrap-image", s.wrap_image, read(file, s.max_bytes), parse_json(meta, "meta")))

    @app.post("/v1/dicom-sr", response_class=Response, responses=dicom_doc)
    def dicom_sr(file: UploadFile = File(...), payload: str = Form(...)):
        s = svc()
        return dcm(run("dicom-sr", s.results_sr, read(file, s.max_bytes), parse_json(payload, "payload")))

    @app.post("/v1/dicom-sc", response_class=Response, responses=dicom_doc)
    def dicom_sc(file: UploadFile = File(...), payload: str = Form(...)):
        s = svc()
        return dcm(run("dicom-sc", s.results_sc, read(file, s.max_bytes), parse_json(payload, "payload")))

    @app.get("/v1/health", response_model=HealthDTO)
    def health():
        return svc().health()

    return app


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
app = create_app()
