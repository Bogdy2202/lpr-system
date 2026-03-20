# ─── LPR AI Server ────────────────────────────────────────────
# Multi-stage build: smaller final image
# Supports CPU inference (for GPU, use nvidia/cuda base)

FROM python:3.11-slim AS base

# System deps for OpenCV headless + general build
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libsm6 \
    libxext6 \
    libxrender1 \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# ─── Python dependencies ─────────────────────────────────────
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# ─── Application code ────────────────────────────────────────
# Copy OCR model architecture + checkpoints
COPY ocr_model/model.py ocr_model/model.py
COPY ocr_model/checkpoints/best_model.pth ocr_model/checkpoints/best_model.pth

# Copy YOLO weights
COPY yolo11n.pt .
COPY plate_detector.pt models/plate_detector.pt

# Copy server
COPY server.py .

# ─── Runtime config ──────────────────────────────────────────
ENV YOLO_VEHICLE_MODEL=yolo11n.pt
ENV YOLO_PLATE_MODEL=models/plate_detector.pt
ENV CRNN_MODEL_PATH=ocr_model/checkpoints/best_model.pth
ENV SIGNALING_URL=http://signaling-service:8080
ENV AI_DEVICE=cpu
ENV PYTHONUNBUFFERED=1

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')" || exit 1

# Run as non-root
RUN useradd -m -u 1002 aiuser
USER aiuser

CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8000"]
