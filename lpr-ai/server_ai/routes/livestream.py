"""
routes/livestream.py — Live video stream processing (YouTube, RTSP, MJPEG output)
"""
import os
import re
import time
import uuid
import logging
import threading
import asyncio

import cv2
import numpy as np
from PIL import ImageFont, ImageDraw, Image
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse

from ..core.config import PLATE_CONF_THRESHOLD, CROP_DEBUG_DIR
from ..core import models as ai_models
from ..core.processing import deskew_plate, preprocess_plate, clasifica_placuta, get_best_result, compute_crop_quality, format_label, normalize_plate_ro
from ..core.detection import send_detection, get_device_for_yolo

logger = logging.getLogger("lpr-ai")
router = APIRouter()

# Active live streams
active_streams: dict[str, dict] = {}

# ─── FONT UNICODE (PIL) — identical cu procesare.py ──────────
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
    """Draw Unicode text on OpenCV image using PIL (like procesare.py)."""
    if font is None:
        font = PIL_FONT
    img_pil = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
    draw = ImageDraw.Draw(img_pil)
    color_rgb = (color_bgr[2], color_bgr[1], color_bgr[0])
    draw.text(org, text, font=font, fill=color_rgb)
    return cv2.cvtColor(np.array(img_pil), cv2.COLOR_RGB2BGR)


def get_text_size_unicode(text, font=None):
    """Return (width, height) for Unicode text."""
    if font is None:
        font = PIL_FONT
    bbox = font.getbbox(text)
    return bbox[2] - bbox[0], bbox[3] - bbox[1]


_crop_counter = 0
_crop_lock = threading.Lock()


def _save_crop_debug(crop_raw, crop_clean, ocr_text, conf, track_id, source="full"):
    """Save plate crop to disk for debugging."""
    global _crop_counter
    with _crop_lock:
        _crop_counter += 1
        idx = _crop_counter
    safe_text = re.sub(r'[^A-Za-z0-9]', '_', ocr_text) if ocr_text else 'EMPTY'
    fname = f"{idx:05d}_ID{track_id}_{safe_text}_c{conf:.2f}_{source}"
    try:
        cv2.imwrite(os.path.join(CROP_DEBUG_DIR, f"{fname}_raw.jpg"), crop_raw)
        cv2.imwrite(os.path.join(CROP_DEBUG_DIR, f"{fname}_clean.jpg"), crop_clean)
    except Exception as e:
        logger.warning(f"Failed to save crop debug: {e}")


def _make_loading_frame(text: str = 'Se conecteaza...') -> bytes:
    """Create a dark placeholder JPEG shown while stream is connecting."""
    frame = np.zeros((360, 640, 3), dtype=np.uint8)
    frame[:] = (20, 20, 20)
    font = cv2.FONT_HERSHEY_SIMPLEX
    (tw, th), _ = cv2.getTextSize(text, font, 1.0, 2)
    cx, cy = (640 - tw) // 2, (360 + th) // 2
    cv2.putText(frame, text, (cx, cy), font, 1.0, (180, 180, 180), 2)
    _, jpeg = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
    return jpeg.tobytes()


def resolve_stream_url(url: str) -> str:
    """Resolve URLs to a direct stream URL. Supports:
    - YouTube/Twitch via yt-dlp
    - HTML pages with embedded HLS (.m3u8) source
    - Direct stream URLs (returned as-is)
    """
    import subprocess
    import re

    # 1. Known streaming sites → yt-dlp
    streaming_sites = ('youtube.com', 'youtu.be', 'twitch.tv', 'facebook.com/watch', 'instagram.com')
    if any(site in url for site in streaming_sites):
        ytdlp_cmd = '/home/aiuser/.local/bin/yt-dlp'
        if not os.path.exists(ytdlp_cmd):
            ytdlp_cmd = 'yt-dlp'
        try:
            result = subprocess.run(
                [ytdlp_cmd, '-f', 'best[ext=mp4]/best', '--get-url', url],
                capture_output=True, text=True, timeout=30
            )
            if result.returncode == 0:
                direct_url = result.stdout.strip().split('\n')[0]
                if direct_url:
                    logger.info(f"[yt-dlp] Resolved: {url[:60]}...")
                    return direct_url
            raise ValueError(f"yt-dlp error: {result.stderr.strip()[:200]}")
        except FileNotFoundError:
            raise ValueError("yt-dlp nu este instalat pe server")
        except subprocess.TimeoutExpired:
            raise ValueError("Timeout la rezolvarea URL-ului (>30s)")

    # 2. If URL ends with .m3u8 or looks like a direct stream, pass through
    if any(url.lower().endswith(ext) for ext in ('.m3u8', '.ts', '.mp4', '.flv', '.mjpg', '.mjpeg')):
        return url
    if url.lower().startswith('rtsp://'):
        return url

    # 3. HTML page → try to extract HLS source
    #    Supports: direct .m3u8 links, datarhei/restreamer config.js, iframe embeds
    try:
        import urllib.request
        from urllib.parse import urljoin
        import json as _json

        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(req, timeout=10) as resp:
            html = resp.read().decode('utf-8', errors='ignore')

        # 3a. Datarhei restreamer: look for config.js that contains playerConfig.source
        config_js_match = re.search(r'<script\s+src=["\']([^"\']*config\.js)["\']', html)
        if config_js_match:
            config_path = config_js_match.group(1)
            config_url = urljoin(url, config_path)
            logger.info(f"[restreamer] Found config.js: {config_url[:80]}...")
            try:
                req2 = urllib.request.Request(config_url, headers={'User-Agent': 'Mozilla/5.0'})
                with urllib.request.urlopen(req2, timeout=10) as resp2:
                    config_text = resp2.read().decode('utf-8', errors='ignore')
                # Extract JSON from "var playerConfig = {...}"
                json_match = re.search(r'playerConfig\s*=\s*(\{.*\})', config_text, re.DOTALL)
                if json_match:
                    try:
                        config_data = _json.loads(json_match.group(1))
                        source = config_data.get('source', '')
                        if source and '.m3u8' in source:
                            # Source is relative to the page origin
                            base_url = re.match(r'(https?://[^/]+)', url)
                            if base_url:
                                m3u8_url = base_url.group(1) + '/' + source.lstrip('/')
                            else:
                                m3u8_url = urljoin(url, '/' + source.lstrip('/'))
                            logger.info(f"[restreamer] Resolved HLS: {m3u8_url[:80]}...")
                            return m3u8_url
                    except _json.JSONDecodeError:
                        pass
            except Exception as e:
                logger.warning(f"[restreamer] config.js fetch failed: {e}")

        # 3b. Iframe embeds → extract first iframe src and resolve recursively
        iframe_match = re.search(r'<iframe[^>]+src=["\']([^"\']+)["\']', html, re.IGNORECASE)
        if iframe_match:
            iframe_url = iframe_match.group(1)
            if not iframe_url.startswith('http'):
                iframe_url = urljoin(url, iframe_url)
            logger.info(f"[iframe] Found iframe: {iframe_url[:80]}... resolving recursively")
            return resolve_stream_url(iframe_url)

        # 3c. Direct .m3u8 patterns in HTML
        m3u8_patterns = [
            r"['\"]source['\"]:\s*['\"]([^'\"]+\.m3u8[^'\"]*)['\"]",
            r"source:\s*['\"]([^'\"]+\.m3u8[^'\"]*)['\"]",
            r"['\"]([^'\"]+\.m3u8[^'\"]*)['\"]",
            r"src:\s*['\"]([^'\"]+\.m3u8[^'\"]*)['\"]",
            r"file:\s*['\"]([^'\"]+\.m3u8[^'\"]*)['\"]",
        ]
        for pattern in m3u8_patterns:
            match = re.search(pattern, html)
            if match:
                m3u8_url = match.group(1)
                if not m3u8_url.startswith('http'):
                    m3u8_url = urljoin(url, '/' + m3u8_url.lstrip('/'))
                logger.info(f"[html-extract] Found HLS: {m3u8_url[:80]}...")
                return m3u8_url

        raise ValueError("Nu s-a găsit un stream HLS (.m3u8) în pagina HTML")
    except ValueError:
        raise
    except Exception as e:
        raise ValueError(f"Eroare la extragerea stream-ului din pagină: {e}")

    # 4. Fallback — pass through and let OpenCV try
    return url


def _stream_worker(original_url: str, camera_id: int, job_id: str):
    """Background thread: capture frames, detect vehicles+plates like procesare.py."""
    loop = asyncio.new_event_loop()

    active_streams[job_id] = {
        "status": "connecting",
        "camera_id": camera_id,
        "stream_url": original_url,
        "original_url": original_url,
        "frame": None,
        "frame_lock": threading.Lock(),
        "stop_event": threading.Event(),
        "frame_count": 0,
        "detections_count": 0,
    }

    try:
        stream_url = resolve_stream_url(original_url)
        active_streams[job_id]["stream_url"] = stream_url
    except ValueError as e:
        active_streams[job_id]["status"] = "error"
        active_streams[job_id]["error"] = str(e)
        logger.error(f"[stream-{job_id}] URL resolve failed: {e}")
        return

    cap = cv2.VideoCapture(stream_url)
    if not cap.isOpened():
        active_streams[job_id]["status"] = "error"
        active_streams[job_id]["error"] = "Nu s-a putut deschide stream-ul video"
        logger.error(f"[stream-{job_id}] Cannot open: {stream_url}")
        return

    active_streams[job_id]["status"] = "running"
    logger.info(f"[stream-{job_id}] Connected to {stream_url}")

    yolo_device = get_device_for_yolo()
    stop_event = active_streams[job_id]["stop_event"]
    frame_lock = active_streams[job_id]["frame_lock"]
    sent_plates: dict[str, float] = {}
    DEBOUNCE_SEC = 10.0

    # Vehicle tracking history (like procesare.py)
    historic: dict[int, dict] = {}

    try:
        while not stop_event.is_set():
            ret, frame = cap.read()
            if not ret:
                cap.release()
                logger.warning(f"[stream-{job_id}] Read failed, re-resolving URL...")
                try:
                    stream_url = resolve_stream_url(original_url)
                    active_streams[job_id]["stream_url"] = stream_url
                except ValueError:
                    pass
                cap = cv2.VideoCapture(stream_url)
                if not cap.isOpened():
                    break
                continue

            active_streams[job_id]["frame_count"] += 1
            if active_streams[job_id]["frame_count"] % 3 != 0:
                continue

            display = frame.copy()
            now = time.time()

            # === STEP 1: Vehicle tracking (like procesare.py) ===
            results_veh = ai_models.model_vehicule.track(
                frame,
                classes=[2, 3, 5, 7],  # car, motorcycle, bus, truck
                persist=True,
                verbose=False,
                tracker="bytetrack.yaml",
                device=yolo_device,
            )

            # === STEP 2: Plate detection ===
            results_plate = ai_models.model_placute(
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
                if crop.size > 0 and crop.shape[0] > 8 and crop.shape[1] > 20:
                    plate_boxes.append({
                        'coords': (x1, y1, x2, y2),
                        'crop': crop,
                        'conf': float(p_box.conf[0]),
                    })

            # === STEP 3: Associate plates with vehicles ===
            if results_veh[0].boxes.id is not None:
                boxes = results_veh[0].boxes.xyxy.cpu().numpy().astype(int)
                ids = results_veh[0].boxes.id.cpu().numpy().astype(int)

                for box, track_id in zip(boxes, ids):
                    vx1, vy1, vx2, vy2 = box

                    if track_id not in historic:
                        historic[track_id] = {
                            'readings': [],
                            'best_score': 0.0,
                            'best_crop': None,
                            'vehicle_crop': None,
                        }

                    plate_found = False

                    for p_data in plate_boxes:
                        px1, py1, px2, py2 = p_data['coords']
                        pcx = (px1 + px2) // 2
                        pcy = (py1 + py2) // 2

                        if vx1 < pcx < vx2 and vy1 < pcy < vy2:
                            plate_found = True
                            crop_raw = p_data['crop']

                            crop_clean = preprocess_plate(crop_raw)
                            text = normalize_plate_ro(ai_models.reader.predict(crop_clean))

                            # Save every crop for debugging
                            _save_crop_debug(crop_raw, crop_clean, text,
                                             p_data['conf'], track_id, "full")

                            if text and len(text) >= 5:
                                historic[track_id]['readings'].append(text)

                            # Keep best quality crop for this vehicle
                            if p_data['conf'] > historic[track_id]['best_score']:
                                historic[track_id]['best_score'] = p_data['conf']
                                historic[track_id]['best_crop'] = crop_raw.copy()
                                # Save vehicle crop at the moment of best plate detection
                                historic[track_id]['vehicle_crop'] = frame[vy1:vy2, vx1:vx2].copy()

                            # Limit memory
                            if len(historic[track_id]['readings']) > 60:
                                historic[track_id]['readings'] = \
                                    historic[track_id]['readings'][-60:]

                            # Draw plate box (green)
                            cv2.rectangle(display, (px1, py1), (px2, py2), (0, 255, 0), 2)

                            # Send detection via signaling (debounced)
                            best = get_best_result(historic[track_id]['readings'])
                            if best:
                                last_sent = sent_plates.get(best, 0)
                                if now - last_sent > DEBOUNCE_SEC:
                                    sent_plates[best] = now
                                    active_streams[job_id]["detections_count"] += 1
                                    conf = p_data['conf']
                                    best_crop = historic[track_id].get('best_crop')
                                    veh_crop_img = historic[track_id].get('vehicle_crop')
                                    try:
                                        loop.run_until_complete(send_detection(camera_id, best, conf, crop_image=best_crop, vehicle_crop=veh_crop_img))
                                    except Exception as e:
                                        logger.error(f"[stream-{job_id}] send_detection error: {e}")
                            break

                    # Fallback: no plate found on full frame → crop vehicle, upscale, re-detect
                    if not plate_found:
                        veh_crop = frame[vy1:vy2, vx1:vx2]
                        vw, vh = vx2 - vx1, vy2 - vy1
                        if veh_crop.size > 0 and vh > 30 and vw > 30:
                            # Upscale to at least 400px wide for plate visibility
                            scale = max(2.0, 400.0 / max(vw, 1))
                            scale = min(scale, 4.0)  # cap at 4x
                            upscaled = cv2.resize(veh_crop, None, fx=scale, fy=scale,
                                                  interpolation=cv2.INTER_CUBIC)
                            res_up = ai_models.model_placute(
                                upscaled, conf=PLATE_CONF_THRESHOLD, verbose=False, device=yolo_device
                            )
                            for ub in res_up[0].boxes:
                                ux1, uy1, ux2, uy2 = map(int, ub.xyxy[0])
                                pad = 4
                                ux1c = max(0, ux1 - pad)
                                uy1c = max(0, uy1 - pad)
                                ux2c = min(upscaled.shape[1], ux2 + pad)
                                uy2c = min(upscaled.shape[0], uy2 + pad)
                                up_crop = upscaled[uy1c:uy2c, ux1c:ux2c]
                                if up_crop.size > 0 and up_crop.shape[0] > 8 and up_crop.shape[1] > 20:
                                    crop_clean = preprocess_plate(up_crop)
                                    text = normalize_plate_ro(ai_models.reader.predict(crop_clean))

                                    # Save every upscaled crop for debugging
                                    _save_crop_debug(up_crop, crop_clean, text,
                                                     float(ub.conf[0]), track_id, "upscale")

                                    if text and len(text) >= 5:
                                        historic[track_id]['readings'].append(text)

                                    # Keep best quality crop for this vehicle
                                    crop_conf = float(ub.conf[0])
                                    if crop_conf > historic[track_id]['best_score']:
                                        historic[track_id]['best_score'] = crop_conf
                                        historic[track_id]['best_crop'] = up_crop.copy()
                                        historic[track_id]['vehicle_crop'] = veh_crop.copy()

                                    # Draw plate box on display (map back to original coords)
                                    opx1 = vx1 + int(ux1 / scale)
                                    opy1 = vy1 + int(uy1 / scale)
                                    opx2 = vx1 + int(ux2 / scale)
                                    opy2 = vy1 + int(uy2 / scale)
                                    cv2.rectangle(display, (opx1, opy1), (opx2, opy2), (0, 255, 0), 2)

                                    # Send detection
                                    best = get_best_result(historic[track_id]['readings'])
                                    if best:
                                        last_sent = sent_plates.get(best, 0)
                                        if now - last_sent > DEBOUNCE_SEC:
                                            sent_plates[best] = now
                                            active_streams[job_id]["detections_count"] += 1
                                            best_crop = historic[track_id].get('best_crop')
                                            veh_crop_img = historic[track_id].get('vehicle_crop')
                                            try:
                                                loop.run_until_complete(
                                                    send_detection(camera_id, best, crop_conf, crop_image=best_crop, vehicle_crop=veh_crop_img))
                                            except Exception as e:
                                                logger.error(f"[stream-{job_id}] send_detection error: {e}")
                                    break

                    # === STEP 4: Draw vehicle annotation (identical to procesare.py) ===
                    best = get_best_result(historic[track_id]['readings'], min_votes=1)
                    label, culoare = format_label(track_id, best)

                    # Vehicle box (blue)
                    cv2.rectangle(display, (vx1, vy1), (vx2, vy2), (255, 60, 60), 2)

                    # Label with PIL (Unicode support, like procesare.py)
                    tw, th = get_text_size_unicode(label)
                    cv2.rectangle(display,
                                  (vx1, vy1 - th - 10),
                                  (vx1 + tw + 8, vy1),
                                  (0, 0, 0), -1)
                    display = put_text_unicode(display, label,
                                              (vx1 + 4, vy1 - th - 6),
                                              culoare)

            _, jpeg = cv2.imencode('.jpg', display, [int(cv2.IMWRITE_JPEG_QUALITY), 70])
            with frame_lock:
                active_streams[job_id]["frame"] = jpeg.tobytes()

    except Exception as e:
        logger.error(f"[stream-{job_id}] Error: {e}")
        active_streams[job_id]["status"] = "error"
        active_streams[job_id]["error"] = str(e)
    finally:
        cap.release()
        loop.close()
        if active_streams[job_id]["status"] == "running":
            active_streams[job_id]["status"] = "stopped"
        logger.info(f"[stream-{job_id}] Stopped. {active_streams[job_id]['frame_count']} frames, "
                     f"{active_streams[job_id]['detections_count']} detections")


# ─── Endpoints ────────────────────────────────────────────────

@router.post("/stream/start")
async def start_live_stream(
    stream_url: str = Query(..., description="URL flux video (RTSP, HTTP, HLS)"),
    camera_id: int = Query(default=1, description="ID-ul camerei asociate"),
):
    """Start processing a live video stream URL."""
    allowed_schemes = ('rtsp://', 'http://', 'https://')
    if not stream_url.startswith(allowed_schemes):
        raise HTTPException(status_code=400, detail="URL-ul trebuie să fie rtsp://, http:// sau https://")

    job_id = str(uuid.uuid4())[:8]
    thread = threading.Thread(target=_stream_worker, args=(stream_url, camera_id, job_id), daemon=True)
    thread.start()

    return {"job_id": job_id, "status": "starting", "camera_id": camera_id, "stream_url": stream_url}


@router.get("/stream/live/{job_id}")
async def get_live_stream(job_id: str):
    """MJPEG stream of processed frames."""
    if job_id not in active_streams:
        raise HTTPException(status_code=404, detail="Stream not found")

    stream_info = active_streams[job_id]
    if stream_info["status"] == "error":
        raise HTTPException(status_code=400, detail=stream_info.get("error", "Stream error"))

    def generate():
        frame_lock = stream_info["frame_lock"]
        stop_event = stream_info["stop_event"]

        last_frame = _make_loading_frame()
        yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + last_frame + b"\r\n"

        while not stop_event.is_set() and stream_info["status"] in ("connecting", "running"):
            with frame_lock:
                frame_bytes = stream_info.get("frame")
            if frame_bytes:
                last_frame = frame_bytes
                yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + frame_bytes + b"\r\n"
            else:
                yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + last_frame + b"\r\n"
            time.sleep(0.1)

    return StreamingResponse(generate(), media_type="multipart/x-mixed-replace; boundary=frame")


@router.get("/stream/status/{job_id}")
async def get_stream_status(job_id: str):
    """Check live stream status."""
    if job_id not in active_streams:
        raise HTTPException(status_code=404, detail="Stream not found")
    info = active_streams[job_id]
    return {
        "job_id": job_id,
        "status": info["status"],
        "camera_id": info["camera_id"],
        "stream_url": info["stream_url"],
        "frame_count": info["frame_count"],
        "detections_count": info["detections_count"],
        "error": info.get("error"),
    }


@router.post("/stream/stop/{job_id}")
async def stop_live_stream(job_id: str):
    """Stop a live stream."""
    if job_id not in active_streams:
        raise HTTPException(status_code=404, detail="Stream not found")
    active_streams[job_id]["stop_event"].set()
    active_streams[job_id]["status"] = "stopped"
    return {"job_id": job_id, "status": "stopped"}
