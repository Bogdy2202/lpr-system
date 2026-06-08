"""
routes/video.py — Video upload processing, job management, video download
"""
import os
import asyncio
import tempfile
import uuid
import logging
from pathlib import Path
from collections import Counter

import cv2
import numpy as np
from PIL import ImageFont, ImageDraw, Image
from fastapi import APIRouter, UploadFile, File, HTTPException, BackgroundTasks
from fastapi.responses import FileResponse

from ..core.config import OUTPUT_DIR, PLATE_CONF_THRESHOLD
from ..core import models as ai_models
from ..core.processing import deskew_plate, get_best_result, compute_crop_quality, format_label, normalize_plate_ro
from ..core.detection import send_detection, get_device_for_yolo

logger = logging.getLogger("lpr-ai")
router = APIRouter()

# Active processing jobs
active_jobs: dict[str, dict] = {}

# ─── FONT UNICODE (PIL) ──────────
_FONT_PATHS = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
]
PIL_FONT = None
for _fp in _FONT_PATHS:
    if os.path.exists(_fp):
        PIL_FONT = ImageFont.truetype(_fp, 18)
        break
if PIL_FONT is None:
    PIL_FONT = ImageFont.load_default()


def put_text_unicode(img, text, org, color_bgr, font=None):
    if font is None:
        font = PIL_FONT
    img_pil = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
    draw = ImageDraw.Draw(img_pil)
    color_rgb = (color_bgr[2], color_bgr[1], color_bgr[0])
    draw.text(org, text, font=font, fill=color_rgb)
    return cv2.cvtColor(np.array(img_pil), cv2.COLOR_RGB2BGR)


def get_text_size_unicode(text, font=None):
    if font is None:
        font = PIL_FONT
    bbox = font.getbbox(text)
    return bbox[2] - bbox[0], bbox[3] - bbox[1]


async def process_video(video_path: str, camera_id: int, job_id: str, frame_skip: int = 4):
    """
    Process a video file frame by frame:
    1. Detect vehicles (YOLO tracking) — every frame for tracker continuity
    2. Detect plates (YOLO custom) + OCR — every `frame_skip` frames
    3. Voting system for consistent results
    4. Send final detections to signaling server
    """
    active_jobs[job_id] = {
        "status": "processing",
        "camera_id": camera_id,
        "frame": 0,
        "total_frames": 0,
        "detections": 0,
        "frame_skip": frame_skip,
    }

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        active_jobs[job_id]["status"] = "error"
        active_jobs[job_id]["error"] = "Cannot open video file"
        logger.error(f"[{job_id}] Cannot open video: {video_path}")
        return

    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = max(int(cap.get(cv2.CAP_PROP_FPS)), 1)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    active_jobs[job_id]["total_frames"] = total_frames
    logger.info(f"[{job_id}] Processing video: {total_frames} frames @ {fps}fps, frame_skip={frame_skip}")

    output_path = os.path.join(OUTPUT_DIR, f"{job_id}.mp4")
    fourcc = cv2.VideoWriter_fourcc(*'mp4v')
    out_writer = cv2.VideoWriter(output_path, fourcc, fps, (width, height))

    yolo_device = get_device_for_yolo()
    historic: dict[int, dict] = {}
    sent_finals: set[int] = set()
    frame_count = 0

    while True:
        ret, frame = cap.read()
        if not ret:
            break
        frame_count += 1
        active_jobs[job_id]["frame"] = frame_count

        # Vehicle tracking — every frame so ByteTrack IDs stay consistent
        results_veh = ai_models.model_vehicule.track(
            frame, classes=[2, 3, 5, 7], persist=True, verbose=False,
            tracker="bytetrack.yaml", device=yolo_device,
        )

        # Plate detection + OCR — only every frame_skip frames
        do_plate = (frame_count % frame_skip == 0)
        plate_boxes = []
        if do_plate:
            results_plate = ai_models.model_placute(
                frame, conf=PLATE_CONF_THRESHOLD, verbose=False, device=yolo_device
            )
            for p_box in results_plate[0].boxes:
                x1, y1, x2, y2 = map(int, p_box.xyxy[0])
                pad = 6
                x1c, y1c = max(0, x1 - pad), max(0, y1 - pad)
                x2c = min(frame.shape[1], x2 + pad)
                y2c = min(frame.shape[0], y2 + pad)
                crop = frame[y1c:y2c, x1c:x2c]
                if crop.size > 0 and crop.shape[0] > 5 and crop.shape[1] > 10:
                    plate_boxes.append({'coords': (x1, y1, x2, y2), 'crop': crop})

        if results_veh[0].boxes.id is not None:
            boxes = results_veh[0].boxes.xyxy.cpu().numpy().astype(int)
            ids = results_veh[0].boxes.id.cpu().numpy().astype(int)

            for box, track_id in zip(boxes, ids):
                vx1, vy1, vx2, vy2 = box

                if track_id not in historic:
                    historic[track_id] = {'readings': [], 'best_crop': None, 'best_score': 0.0, 'vehicle_crop': None}

                plate_found = False
                for p_data in plate_boxes:
                    px1, py1, px2, py2 = p_data['coords']
                    pcx, pcy = (px1 + px2) // 2, (py1 + py2) // 2

                    if vx1 < pcx < vx2 and vy1 < pcy < vy2:
                        plate_found = True
                        crop_raw = p_data['crop']
                        crop_clean = deskew_plate(crop_raw)
                        text = normalize_plate_ro(ai_models.reader.predict(crop_clean))

                        if text and len(text) >= 5:
                            historic[track_id]['readings'].append(text)

                        quality = compute_crop_quality(crop_raw)
                        if quality > historic[track_id]['best_score']:
                            historic[track_id]['best_score'] = quality
                            historic[track_id]['best_crop'] = crop_raw.copy()
                            historic[track_id]['vehicle_crop'] = frame[vy1:vy2, vx1:vx2].copy()

                        if len(historic[track_id]['readings']) > 60:
                            historic[track_id]['readings'] = historic[track_id]['readings'][-60:]

                        cv2.rectangle(frame, (px1, py1), (px2, py2), (0, 255, 0), 2)
                        break

                # Draw vehicle annotation (identical to procesare.py)
                best = get_best_result(historic[track_id]['readings'])
                label, culoare = format_label(track_id, best)

                cv2.rectangle(frame, (vx1, vy1), (vx2, vy2), (255, 60, 60), 2)

                tw, th = get_text_size_unicode(label)
                cv2.rectangle(frame,
                              (vx1, vy1 - th - 10),
                              (vx1 + tw + 8, vy1),
                              (0, 0, 0), -1)
                frame = put_text_unicode(frame, label,
                                         (vx1 + 4, vy1 - th - 6),
                                         culoare)

        for p_data in plate_boxes:
            px1, py1, px2, py2 = p_data['coords']
            cv2.rectangle(frame, (px1, py1), (px2, py2), (0, 255, 0), 1)

        out_writer.write(frame)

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
                            best_crop = data.get('best_crop')
                            await send_detection(camera_id, best, confidence, crop_image=best_crop, vehicle_crop=data.get('vehicle_crop'))

        if frame_count % 10 == 0:
            await asyncio.sleep(0)

    cap.release()
    out_writer.release()

    # Re-encode to H.264 for browser
    raw_size = os.path.getsize(output_path) if os.path.exists(output_path) else 0
    h264_path = os.path.join(OUTPUT_DIR, f"{job_id}_h264.mp4")
    ret_code = os.system(f'ffmpeg -y -i {output_path} -c:v libx264 -preset fast -crf 23 -an {h264_path} 2>&1 | tail -5')
    h264_size = os.path.getsize(h264_path) if os.path.exists(h264_path) else 0
    if ret_code == 0 and h264_size > 0:
        os.unlink(output_path)
        os.rename(h264_path, output_path)
    elif os.path.exists(h264_path):
        os.unlink(h264_path)

    # Final pass: remaining detections
    for tid, data in historic.items():
        if tid in sent_finals:
            continue
        best_crop = data.get('best_crop')
        if best_crop is not None:
            best_clean = deskew_plate(best_crop)
            best_ocr = normalize_plate_ro(ai_models.reader.predict(best_clean))
            if best_ocr and len(best_ocr) >= 5:
                data['readings'].append(best_ocr)
        best = get_best_result(data['readings'])
        if best:
            count = Counter(data['readings'])
            top_count = count.most_common(1)[0][1]
            confidence = round(top_count / max(len(data['readings']), 1), 2)
            active_jobs[job_id]["detections"] += 1
            await send_detection(camera_id, best, confidence, crop_image=data.get('best_crop'), vehicle_crop=data.get('vehicle_crop'))

    active_jobs[job_id]["status"] = "completed"
    active_jobs[job_id]["video_url"] = f"/video/{job_id}"
    logger.info(f"[{job_id}] Done. {frame_count} frames, {active_jobs[job_id]['detections']} detections")

    try:
        os.unlink(video_path)
    except OSError:
        pass


# ─── Endpoints ────────────────────────────────────────────────

@router.post("/process/video")
async def process_video_upload(
    camera_id: int,
    background_tasks: BackgroundTasks,
    frame_skip: int = 4,
    file: UploadFile = File(...),
):
    """Upload a video file for LPR processing. frame_skip=N processes 1 out of every N frames for detection."""
    if not file.content_type or not file.content_type.startswith("video/"):
        if file.content_type != "application/octet-stream":
            raise HTTPException(status_code=400, detail="File must be a video")

    suffix = Path(file.filename).suffix if file.filename else ".mp4"
    allowed_suffixes = {'.mp4', '.avi', '.mkv', '.mov', '.webm'}
    if suffix.lower() not in allowed_suffixes:
        raise HTTPException(status_code=400, detail=f"Unsupported format: {suffix}")

    frame_skip = max(1, min(frame_skip, 10))  # clamp between 1 and 10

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
    background_tasks.add_task(process_video, tmp.name, camera_id, job_id, frame_skip)
    return {"job_id": job_id, "status": "queued", "camera_id": camera_id, "filename": file.filename, "frame_skip": frame_skip}


@router.post("/process/stream")
async def start_stream(camera_id: int, rtsp_url: str, background_tasks: BackgroundTasks):
    """Start processing an RTSP/IP camera stream."""
    if not rtsp_url.startswith(('rtsp://', 'http://', 'https://')):
        raise HTTPException(status_code=400, detail="URL must be rtsp:// or http(s)://")
    job_id = str(uuid.uuid4())[:8]
    background_tasks.add_task(process_video, rtsp_url, camera_id, job_id)
    return {"job_id": job_id, "status": "queued", "camera_id": camera_id, "stream_url": rtsp_url}


@router.get("/job/{job_id}")
async def get_job_status(job_id: str):
    if job_id not in active_jobs:
        raise HTTPException(status_code=404, detail="Job not found")
    return active_jobs[job_id]


@router.get("/video/{job_id}")
async def get_processed_video(job_id: str):
    if job_id not in active_jobs:
        raise HTTPException(status_code=404, detail="Job not found")
    if active_jobs[job_id]["status"] != "completed":
        raise HTTPException(status_code=400, detail="Job not completed yet")
    video_file = os.path.join(OUTPUT_DIR, f"{job_id}.mp4")
    if not os.path.exists(video_file):
        raise HTTPException(status_code=404, detail="Video file not found")
    return FileResponse(video_file, media_type="video/mp4", filename=f"processed_{job_id}.mp4")


@router.get("/jobs")
async def list_jobs():
    return active_jobs
