# Сервіс інференсу MediScan (CPU). Пакет моделі в образ НЕ копіюється (DUA): монтується томом у /models.
#   docker build -t mediscan-inference services/inference
#   docker run --rm -p 127.0.0.1:8001:8001 -v ./model-bundle:/models:ro mediscan-inference
FROM python:3.12.16-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

# Налаштування сервісу — після pip install: їхня зміна не скидає кеш шару із залежностями
ENV BUNDLE_DIR=/models \
    DEVICE=cpu \
    THRESHOLD_METHOD=f1 \
    TRIAGE_TARGET=0.98 \
    DICOM_HISTEQ=auto \
    DICOM_VOI=none

COPY inference ./inference

RUN useradd --system --uid 10001 app
USER app

EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/v1/health', timeout=4)"

CMD ["uvicorn", "inference.main:app", "--host", "0.0.0.0", "--port", "8001"]
