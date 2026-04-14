"""
core/detection.py — Detection sending & device helpers
"""
import base64
import logging
import torch
import httpx
import cv2
import numpy as np

from .config import SIGNALING_URL, DEVICE

logger = logging.getLogger("lpr-ai")


def get_device_for_yolo():
    """Return the device string for YOLO inference."""
    if DEVICE == 'auto':
        return 0 if torch.cuda.is_available() else 'cpu'
    if DEVICE == 'cpu':
        return 'cpu'
    return int(DEVICE) if DEVICE.isdigit() else DEVICE


def encode_crop_base64(crop: np.ndarray) -> str | None:
    """Encode an OpenCV crop image to base64 JPEG string."""
    if crop is None or crop.size == 0:
        return None
    try:
        _, buf = cv2.imencode('.jpg', crop, [cv2.IMWRITE_JPEG_QUALITY, 90])
        return base64.b64encode(buf).decode('utf-8')
    except Exception as e:
        logger.warning(f"Failed to encode crop: {e}")
        return None


async def send_detection(camera_id: int, plate_text: str, confidence: float,
                         crop_image: np.ndarray | None = None,
                         vehicle_crop: np.ndarray | None = None):
    """Send a plate detection to the signaling server via HTTP POST."""
    url = f"{SIGNALING_URL}/api/ai/detection"
    payload = {
        "camera_id": camera_id,
        "plate_text": plate_text,
        "confidence": confidence,
    }
    if crop_image is not None:
        b64 = encode_crop_base64(crop_image)
        if b64:
            payload["crop_image_base64"] = b64
    if vehicle_crop is not None:
        b64v = encode_crop_base64(vehicle_crop)
        if b64v:
            payload["vehicle_image_base64"] = b64v
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(url, json=payload)
            if resp.status_code == 200:
                logger.info(f"Detection sent: {plate_text} (camera {camera_id}, crop={'yes' if 'crop_image_base64' in payload else 'no'})")
            else:
                logger.warning(f"Signaling response {resp.status_code}: {resp.text}")
    except Exception as e:
        logger.error(f"Failed to send detection: {e}")
