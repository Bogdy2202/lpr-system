"""
routes/webcam.py — Single frame processing (webcam capture)
"""
import numpy as np
import cv2
from fastapi import APIRouter, UploadFile, File, HTTPException

from ..core.config import PLATE_CONF_THRESHOLD
from ..core import models as ai_models
from ..core.processing import deskew_plate
from ..core.detection import send_detection, get_device_for_yolo

router = APIRouter()

VEHICLE_CLASSES = [2, 3, 5, 7]  # car, motorcycle, bus, truck


@router.post("/process/frame")
async def process_frame(camera_id: int = 1, file: UploadFile = File(...)):
    """
    Process a single image frame for vehicle + license plate detection.
    Returns both vehicle bboxes and plate detections with OCR.
    """
    contents = await file.read()
    nparr = np.frombuffer(contents, np.uint8)
    frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    if frame is None:
        raise HTTPException(status_code=400, detail="Cannot decode image")

    yolo_device = get_device_for_yolo()

    # Step 1: Detect vehicles
    vehicles = []
    results_veh = ai_models.model_vehicule(
        frame, conf=0.30, verbose=False, device=yolo_device,
        classes=VEHICLE_CLASSES
    )
    for v_box in results_veh[0].boxes:
        vx1, vy1, vx2, vy2 = map(int, v_box.xyxy[0])
        v_conf = float(v_box.conf[0])
        v_cls = int(v_box.cls[0])
        vehicles.append({
            "bbox": [vx1, vy1, vx2, vy2],
            "confidence": round(v_conf, 3),
            "class_id": v_cls,
        })

    # Step 2: Detect plates
    results_plate = ai_models.model_placute(
        frame, conf=PLATE_CONF_THRESHOLD, verbose=False, device=yolo_device
    )

    detections = []
    for p_box in results_plate[0].boxes:
        x1, y1, x2, y2 = map(int, p_box.xyxy[0])
        pad = 6
        x1c, y1c = max(0, x1 - pad), max(0, y1 - pad)
        x2c = min(frame.shape[1], x2 + pad)
        y2c = min(frame.shape[0], y2 + pad)
        crop = frame[y1c:y2c, x1c:x2c]

        if crop.size > 0 and crop.shape[0] > 5 and crop.shape[1] > 10:
            crop_clean = deskew_plate(crop)
            text = ai_models.reader.predict(crop_clean)

            if text and len(text) >= 5:
                conf = float(p_box.conf[0])
                detections.append({
                    "plate_text": text,
                    "confidence": round(conf, 3),
                    "bbox": [x1, y1, x2, y2],
                })
                await send_detection(camera_id, text, conf, crop_image=crop)

    return {
        "detections": detections,
        "vehicles": vehicles,
        "count": len(detections),
    }
