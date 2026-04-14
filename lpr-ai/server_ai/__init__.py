"""
server_ai — LPR AI Server package
FastAPI app creation, lifespan, middleware, router registration.
"""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .core.models import load_models, model_vehicule, model_placute, reader
from .routes import video, webcam, livestream, rtsp_bridge

logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s')
logger = logging.getLogger("lpr-ai")


@asynccontextmanager
async def lifespan(app: FastAPI):
    load_models()
    yield
    logger.info("Shutting down AI server")


app = FastAPI(
    title="LPR AI Server",
    description="License Plate Recognition processing server",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ─── Health check ─────────────────────────────────────────────
@app.get("/health")
async def health():
    from .core.models import model_vehicule, model_placute, reader
    return {
        "status": "OK",
        "service": "LPR AI Server",
        "models_loaded": all([model_vehicule, model_placute, reader]),
        "device": str(reader.device) if reader else "not loaded",
    }


# ─── Register routers ────────────────────────────────────────
app.include_router(video.router)
app.include_router(webcam.router)
app.include_router(livestream.router)
app.include_router(rtsp_bridge.router)
