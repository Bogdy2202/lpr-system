"""
server.py — AI LPR Server (FastAPI)
====================================
Procesează video uploadat sau stream RTSP de la camere IP.
Trimite detecțiile (plăcuță, confidence) către signaling server via HTTP POST.
"""

import os
import cv2
import numpy as np
import torch
import torch.nn as nn
import asyncio
import tempfile
import uuid
import logging
from pathlib import Path
from collections import Counter
from contextlib import asynccontextmanager

from fastapi import FastAPI, UploadFile, File, HTTPException, BackgroundTasks, Form
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
import httpx

# ─── Import CRNN model ───────────────────────────────────────
import sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), 'ocr_model'))
from model import CRNN, NUM_CLASSES, decode_batch  # noqa: E402

try:
    from ultralytics import YOLO
except ImportError:
    raise ImportError("ultralytics not installed: pip install ultralytics")

# ─── Logging ──────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s'
)
logger = logging.getLogger("lpr-ai")

# ─── Config ───────────────────────────────────────────────────
SIGNALING_URL = os.environ.get('SIGNALING_URL', 'http://signaling-service:8080')
YOLO_VEHICLE_MODEL = os.environ.get('YOLO_VEHICLE_MODEL', 'yolo11n.pt')
YOLO_PLATE_MODEL = os.environ.get(
    'YOLO_PLATE_MODEL',
    'runs/detect/Proiect_LPR/model_placute_v13/weights/best.pt'
)
CRNN_MODEL_PATH = os.environ.get(
    'CRNN_MODEL_PATH',
    os.path.join(os.path.dirname(__file__), 'ocr_model', 'checkpoints', 'best_model.pth')
)
CRNN_IMG_W = 320
CRNN_IMG_H = 96
PLATE_CONF_THRESHOLD = float(os.environ.get('PLATE_CONF_THRESHOLD', '0.40'))
DEVICE = os.environ.get('AI_DEVICE', 'auto')  # auto, cpu, 0, cuda:0

# ─── 41 Județe + București ───────────────────────────────────
JUDETE_RO = {
    'AB', 'AR', 'AG', 'BC', 'BH', 'BN', 'BT', 'BV', 'BR', 'BZ',
    'CS', 'CL', 'CJ', 'CT', 'CV', 'DB', 'DJ', 'GL', 'GR', 'GJ',
    'HR', 'HD', 'IL', 'IS', 'IF', 'MM', 'MH', 'MS', 'NT', 'OT',
    'PH', 'SM', 'SJ', 'SB', 'SV', 'TR', 'TM', 'TL', 'VS', 'VL',
    'VN',
}

import re

# ═══════════════════════════════════════════════════════════════
# CRNN Reader
# ═══════════════════════════════════════════════════════════════

class CRNNReader:
    def __init__(self, model_path=CRNN_MODEL_PATH):
        if DEVICE == 'auto':
            self.device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
        elif DEVICE == 'cpu':
            self.device = torch.device('cpu')
        else:
            self.device = torch.device(DEVICE)

        self.model = CRNN(NUM_CLASSES).to(self.device)

        if not os.path.exists(model_path):
            raise FileNotFoundError(f"CRNN model not found: {model_path}")

        checkpoint = torch.load(model_path, map_location=self.device, weights_only=False)
        self.model.load_state_dict(checkpoint['model_state_dict'])
        self.model.eval()
        logger.info(f"CRNN loaded (epoch {checkpoint.get('epoch', '?')}, device: {self.device})")

    def predict(self, img):
        if img is None or img.size == 0:
            return ''
        if len(img.shape) == 3 and img.shape[2] == 3:
            gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        else:
            gray = img
        resized = cv2.resize(gray, (CRNN_IMG_W, CRNN_IMG_H), interpolation=cv2.INTER_CUBIC)
        tensor = torch.from_numpy(resized.astype(np.float32)) / 255.0
        tensor = tensor.unsqueeze(0).unsqueeze(0)
        try:
            tensor = tensor.to(self.device)
            with torch.no_grad():
                log_probs = self.model(tensor)
                log_probs = nn.functional.log_softmax(log_probs, dim=2)
            texts = decode_batch(log_probs)
            return texts[0] if texts else ''
        except Exception:
            return ''


# ═══════════════════════════════════════════════════════════════
# Preprocessing
# ═══════════════════════════════════════════════════════════════

def deskew_plate(plate_img):
    gray = cv2.cvtColor(plate_img, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(gray, 50, 150)
    lines = cv2.HoughLinesP(edges, 1, np.pi / 180, 40, minLineLength=30, maxLineGap=10)
    if lines is None:
        return plate_img
    angles = []
    for line in lines:
        x1, y1, x2, y2 = line[0]
        if abs(x2 - x1) > abs(y2 - y1):
            angle = np.degrees(np.arctan2(y2 - y1, x2 - x1))
            if -15 < angle < 15:
                angles.append(angle)
    if not angles:
        return plate_img
    median_angle = np.median(angles)
    if abs(median_angle) < 1.0:
        return plate_img
    h, w = plate_img.shape[:2]
    center = (w // 2, h // 2)
    M = cv2.getRotationMatrix2D(center, median_angle, 1.0)
    return cv2.warpAffine(plate_img, M, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def clasifica_placuta(text):
    clean = re.sub(r'[^A-Z0-9]', '', text.upper())
    m = re.match(r'^(B)(\d{2,3})([A-Z]{3})$', clean)
    if m:
        return 'RO', 'B', f"{m.group(1)} {m.group(2)} {m.group(3)}"
    m = re.match(r'^([A-Z]{2})(\d{2,3})([A-Z]{3})$', clean)
    if m and m.group(1) in JUDETE_RO:
        return 'RO', m.group(1), f"{m.group(1)} {m.group(2)} {m.group(3)}"
    if len(clean) >= 4:
        return 'STRAIN', '??', clean
    return 'NECUNOSCUT', '??', clean


def get_best_result(readings):
    if not readings:
        return ''
    valid = [x for x in readings if len(x) >= 5]
    if not valid:
        return ''
    ro_valid = [x for x in valid if clasifica_placuta(x)[0] == 'RO']
    pool = ro_valid if ro_valid else valid
    return Counter(pool).most_common(1)[0][0]


def compute_crop_quality(img):
    if img is None or img.size == 0:
        return 0.0
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img
    laplacian_var = cv2.Laplacian(gray, cv2.CV_64F).var()
    resolution = w * h
    contrast = float(gray.std())
    sharpness_norm = min(laplacian_var / 500.0, 1.0)
    resolution_norm = min(resolution / 12000.0, 1.0)
    contrast_norm = min(contrast / 80.0, 1.0)
    return sharpness_norm * 0.5 + resolution_norm * 0.3 + contrast_norm * 0.2


# ═══════════════════════════════════════════════════════════════
# Global models (loaded once at startup)
# ═══════════════════════════════════════════════════════════════

model_vehicule = None
model_placute = None
reader = None

# Active processing jobs
active_jobs: dict[str, dict] = {}


@asynccontextmanager
async def lifespan(app: FastAPI):
    global model_vehicule, model_placute, reader
    logger.info("Loading AI models...")

    model_vehicule = YOLO(YOLO_VEHICLE_MODEL)
    model_placute = YOLO(YOLO_PLATE_MODEL)
    reader = CRNNReader(CRNN_MODEL_PATH)

    logger.info("All models loaded successfully")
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


# ═══════════════════════════════════════════════════════════════
# Video Processing Pipeline
# ═══════════════════════════════════════════════════════════════

async def send_detection(camera_id: int, plate_text: str, confidence: float):
    """Send a plate detection to the signaling server via HTTP POST."""
    url = f"{SIGNALING_URL}/api/ai/detection"
    payload = {
        "camera_id": camera_id,
        "plate_text": plate_text,
        "confidence": confidence,
    }
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(url, json=payload)
            if resp.status_code == 200:
                logger.info(f"Detection sent: {plate_text} (camera {camera_id})")
            else:
                logger.warning(f"Signaling response {resp.status_code}: {resp.text}")
    except Exception as e:
        logger.error(f"Failed to send detection: {e}")


def get_device_for_yolo():
    """Return the device string for YOLO inference."""
    if DEVICE == 'auto':
        return 0 if torch.cuda.is_available() else 'cpu'
    if DEVICE == 'cpu':
        return 'cpu'
    return int(DEVICE) if DEVICE.isdigit() else DEVICE


async def process_video(video_path: str, camera_id: int, job_id: str):
    """
    Process a video file frame by frame:
    1. Detect vehicles (YOLO tracking)
    2. Detect plates (YOLO custom)
    3. OCR with CRNN
    4. Voting system for consistent results
    5. Send final detections to signaling server
    """
    active_jobs[job_id] = {
        "status": "processing",
        "camera_id": camera_id,
        "frame": 0,
        "total_frames": 0,
        "detections": 0,
    }

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        active_jobs[job_id]["status"] = "error"
        active_jobs[job_id]["error"] = "Cannot open video file"
        logger.error(f"[{job_id}] Cannot open video: {video_path}")
        return

    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = max(int(cap.get(cv2.CAP_PROP_FPS)), 1)
    active_jobs[job_id]["total_frames"] = total_frames
    logger.info(f"[{job_id}] Processing video: {total_frames} frames @ {fps}fps")

    yolo_device = get_device_for_yolo()

    # Per-vehicle tracking state
    historic: dict[int, dict] = {}
    # Track which vehicles already had their final result sent
    sent_finals: set[int] = set()
    frame_count = 0

    while True:
        ret, frame = cap.read()
        if not ret:
            break
        frame_count += 1
        active_jobs[job_id]["frame"] = frame_count

        # Step 1: Vehicle detection & tracking
        results_veh = model_vehicule.track(
            frame,
            classes=[2, 3, 5, 7],
            persist=True,
            verbose=False,
            tracker="bytetrack.yaml",
            device=yolo_device,
        )

        # Step 2: Plate detection
        results_plate = model_placute(
            frame, conf=PLATE_CONF_THRESHOLD, verbose=False, device=yolo_device
        )

        plate_boxes = []
        for p_box in results_plate[0].boxes:
            x1, y1, x2, y2 = map(int, p_box.xyxy[0])
            pad = 6
            x1c = max(0, x1 - pad)
            y1c = max(0, y1 - pad)
            x2c = min(frame.shape[1], x2 + pad)
            y2c = min(frame.shape[0], y2 + pad)
            crop = frame[y1c:y2c, x1c:x2c]
            if crop.size > 0 and crop.shape[0] > 5 and crop.shape[1] > 10:
                plate_boxes.append({'coords': (x1, y1, x2, y2), 'crop': crop})

        # Step 3: Associate plates to vehicles
        if results_veh[0].boxes.id is not None:
            boxes = results_veh[0].boxes.xyxy.cpu().numpy().astype(int)
            ids = results_veh[0].boxes.id.cpu().numpy().astype(int)

            for box, track_id in zip(boxes, ids):
                vx1, vy1, vx2, vy2 = box

                if track_id not in historic:
                    historic[track_id] = {
                        'readings': [],
                        'best_crop': None,
                        'best_score': 0.0,
                    }

                for p_data in plate_boxes:
                    px1, py1, px2, py2 = p_data['coords']
                    pcx = (px1 + px2) // 2
                    pcy = (py1 + py2) // 2

                    if vx1 < pcx < vx2 and vy1 < pcy < vy2:
                        crop_raw = p_data['crop']
                        crop_clean = deskew_plate(crop_raw)
                        text = reader.predict(crop_clean)

                        if text and len(text) >= 5:
                            historic[track_id]['readings'].append(text)

                        quality = compute_crop_quality(crop_raw)
                        if quality > historic[track_id]['best_score']:
                            historic[track_id]['best_score'] = quality
                            historic[track_id]['best_crop'] = crop_raw.copy()

                        if len(historic[track_id]['readings']) > 60:
                            historic[track_id]['readings'] = historic[track_id]['readings'][-60:]
                        break

        # Every 2 seconds (fps * 2 frames), check for stable results to send
        if frame_count % (fps * 2) == 0:
            for tid, data in historic.items():
                if tid in sent_finals:
                    continue
                if len(data['readings']) >= 5:
                    best = get_best_result(data['readings'])
                    if best:
                        count = Counter(data['readings'])
                        top_count = count.most_common(1)[0][1]
                        confidence = round(top_count / len(data['readings']), 2)
                        if confidence >= 0.4:
                            sent_finals.add(tid)
                            active_jobs[job_id]["detections"] += 1
                            await send_detection(camera_id, best, confidence)

        # Yield control every frame to keep the server responsive
        if frame_count % 10 == 0:
            await asyncio.sleep(0)

    cap.release()

    # Final pass: send any remaining detections
    for tid, data in historic.items():
        if tid in sent_finals:
            continue
        # Re-OCR on best crop
        best_crop = data.get('best_crop')
        if best_crop is not None:
            best_clean = deskew_plate(best_crop)
            best_ocr = reader.predict(best_clean)
            if best_ocr and len(best_ocr) >= 5:
                data['readings'].append(best_ocr)

        best = get_best_result(data['readings'])
        if best:
            count = Counter(data['readings'])
            top_count = count.most_common(1)[0][1]
            confidence = round(top_count / max(len(data['readings']), 1), 2)
            active_jobs[job_id]["detections"] += 1
            await send_detection(camera_id, best, confidence)

    active_jobs[job_id]["status"] = "completed"
    logger.info(
        f"[{job_id}] Done. {frame_count} frames, "
        f"{active_jobs[job_id]['detections']} detections sent"
    )

    # Cleanup temp file
    try:
        os.unlink(video_path)
    except OSError:
        pass


# ═══════════════════════════════════════════════════════════════
# API Endpoints
# ═══════════════════════════════════════════════════════════════

@app.get("/health")
async def health():
    return {
        "status": "OK",
        "service": "LPR AI Server",
        "models_loaded": all([model_vehicule, model_placute, reader]),
        "device": str(reader.device) if reader else "not loaded",
    }


@app.post("/process/video")
async def process_video_upload(
    camera_id: int,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
):
    """
    Upload a video file to process for license plate detection.
    Processing runs in the background; use /job/{job_id} to check status.
    """
    if not file.content_type or not file.content_type.startswith("video/"):
        # Also accept octet-stream (some clients don't set proper content type)
        if file.content_type != "application/octet-stream":
            raise HTTPException(status_code=400, detail="File must be a video")

    # Save uploaded file to temp location
    suffix = Path(file.filename).suffix if file.filename else ".mp4"
    allowed_suffixes = {'.mp4', '.avi', '.mkv', '.mov', '.webm'}
    if suffix.lower() not in allowed_suffixes:
        raise HTTPException(status_code=400, detail=f"Unsupported format: {suffix}")

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=suffix, dir="/tmp")
    try:
        content = await file.read()
        tmp.write(content)
        tmp.flush()
        tmp.close()
    except Exception as e:
        tmp.close()
        os.unlink(tmp.name)
        raise HTTPException(status_code=500, detail=f"Failed to save file: {e}")

    job_id = str(uuid.uuid4())[:8]

    # Run processing in background
    background_tasks.add_task(process_video, tmp.name, camera_id, job_id)

    return {
        "job_id": job_id,
        "status": "queued",
        "camera_id": camera_id,
        "filename": file.filename,
    }


@app.get("/job/{job_id}")
async def get_job_status(job_id: str):
    """Check the status of a processing job."""
    if job_id not in active_jobs:
        raise HTTPException(status_code=404, detail="Job not found")
    return active_jobs[job_id]


@app.get("/jobs")
async def list_jobs():
    """List all active/completed jobs."""
    return active_jobs


@app.post("/process/stream")
async def start_stream(
    camera_id: int,
    rtsp_url: str,
    background_tasks: BackgroundTasks,
):
    """
    Start processing an RTSP/IP camera stream.
    Later: will be the main endpoint for live camera processing.
    """
    # Validate URL format (only rtsp:// and http(s):// allowed)
    if not rtsp_url.startswith(('rtsp://', 'http://', 'https://')):
        raise HTTPException(status_code=400, detail="URL must be rtsp:// or http(s)://")

    job_id = str(uuid.uuid4())[:8]
    background_tasks.add_task(process_video, rtsp_url, camera_id, job_id)

    return {
        "job_id": job_id,
        "status": "queued",
        "camera_id": camera_id,
        "stream_url": rtsp_url,
    }


# ═══════════════════════════════════════════════════════════════
# Single Frame Processing (for webcam)
# ═══════════════════════════════════════════════════════════════

@app.post("/process/frame")
async def process_frame(
    camera_id: int = 1,
    file: UploadFile = File(...),
):
    """
    Process a single image frame for license plate detection.
    Used by webcam capture in the frontend.
    Returns any detected plates immediately.
    """
    contents = await file.read()
    nparr = np.frombuffer(contents, np.uint8)
    frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    if frame is None:
        raise HTTPException(status_code=400, detail="Cannot decode image")

    yolo_device = get_device_for_yolo()

    # Detect plates directly (skip vehicle detection for speed)
    results_plate = model_placute(
        frame, conf=PLATE_CONF_THRESHOLD, verbose=False, device=yolo_device
    )

    detections = []
    for p_box in results_plate[0].boxes:
        x1, y1, x2, y2 = map(int, p_box.xyxy[0])
        pad = 6
        x1c = max(0, x1 - pad)
        y1c = max(0, y1 - pad)
        x2c = min(frame.shape[1], x2 + pad)
        y2c = min(frame.shape[0], y2 + pad)
        crop = frame[y1c:y2c, x1c:x2c]

        if crop.size > 0 and crop.shape[0] > 5 and crop.shape[1] > 10:
            crop_clean = deskew_plate(crop)
            text = reader.predict(crop_clean)

            if text and len(text) >= 5:
                conf = float(p_box.conf[0])
                detections.append({
                    "plate_text": text,
                    "confidence": round(conf, 3),
                    "bbox": [x1, y1, x2, y2],
                })

                # Also send to signaling for persistence
                await send_detection(camera_id, text, conf)

    return {"detections": detections, "count": len(detections)}
