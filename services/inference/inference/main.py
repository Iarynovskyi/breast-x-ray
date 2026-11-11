"""FastAPI-застосунок сервісу інференсу (внутрішній; публічні маршрути — у apps/api).

    POST /v1/analyze  (multipart: file)              -> AnalysisResponseDTO (+ triage)
    POST /v1/heatmap  (multipart: file, disease_id)  -> image/png
    GET  /v1/health                                  -> HealthDTO

Запуск: uvicorn inference.main:app --host 127.0.0.1 --port 8001
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile

from . import __version__
from .config import Settings
from .schemas import AnalysisResponseDTO, HealthDTO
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
        # читаємо на 1 байт більше за ліміт, щоб відрізнити «рівно ліміт» від «більше»
        return file.file.read(limit + 1)

    # Обробники синхронні: FastAPI виконує їх у пулі потоків, тож інференс не блокує event loop.
    @app.post("/v1/analyze", response_model=AnalysisResponseDTO)
    def analyze(file: UploadFile = File(...)):
        s = svc()
        try:
            return s.analyze(read(file, s.max_bytes))
        except BadInput as e:
            raise HTTPException(status_code=400, detail=str(e)) from e
        except Exception as e:
            log.exception("analyze: внутрішня помилка")
            raise HTTPException(status_code=500, detail="Внутрішня помилка аналізу") from e

    @app.post("/v1/heatmap", response_class=Response, responses={200: {"content": {"image/png": {}}}})
    def heatmap(file: UploadFile = File(...), disease_id: int = Form(...)):
        s = svc()
        try:
            return Response(content=s.heatmap_png(read(file, s.max_bytes), disease_id), media_type="image/png")
        except BadInput as e:
            raise HTTPException(status_code=400, detail=str(e)) from e
        except Exception as e:
            log.exception("heatmap: внутрішня помилка")
            raise HTTPException(status_code=500, detail="Внутрішня помилка Grad-CAM") from e

    @app.get("/v1/health", response_model=HealthDTO)
    def health():
        return svc().health()

    return app


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
app = create_app()
