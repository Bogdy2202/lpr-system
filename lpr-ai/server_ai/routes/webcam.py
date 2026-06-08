import base64
import numpy as np
import cv2
import logging
from fastapi import APIRouter, UploadFile, File, HTTPException
from typing import Optional

from ..core.config import PLATE_CONF_THRESHOLD
from ..core import models as ai_models
from ..core.processing import deskew_plate, align_plate_wpod, normalize_plate_ro
from ..core.detection import send_detection, get_device_for_yolo

router = APIRouter()
logger = logging.getLogger(__name__)

VEHICLE_CLASSES = [2, 3, 5, 7]  # car, motorcycle, bus, truck

def encode_cv2_to_base64(img, quality=90):
    if img is None or img.size == 0:
        return None
    _, buffer = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    return base64.b64encode(buffer).decode('utf-8')

@router.post("/process/frame")
async def process_frame(camera_id: int = 1, sr_mode: bool = False, file: UploadFile = File(...)):
    contents = await file.read()
    nparr = np.frombuffer(contents, np.uint8)
    frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    if frame is None:
        raise HTTPException(status_code=400, detail="Cannot decode image")

    logger.info(f"process_frame: sr_mode={sr_mode}, frame={frame.shape}")
    yolo_device = get_device_for_yolo()

    vehicles = []
    results_veh = ai_models.model_vehicule(
        frame, conf=0.30, verbose=False, device=yolo_device,
        classes=VEHICLE_CLASSES
    )
    for v_box in results_veh[0].boxes:
        vx1, vy1, vx2, vy2 = map(int, v_box.xyxy[0])
        vehicles.append({
            "bbox": [vx1, vy1, vx2, vy2],
            "confidence": round(float(v_box.conf[0]), 3)
        })

    detections = []
    
    if sr_mode:
        # SR mode: YOLO Vehicle -> WPODNet on vehicle crop -> fallback to YOLO plate
        logger.info(f"SR mode: {len(vehicles)} vehicles detected")
        for veh in vehicles:
            vL, vT, vR, vB = veh["bbox"]
            vL, vT = max(0, vL), max(0, vT)
            vR, vB = min(frame.shape[1], vR), min(frame.shape[0], vB)
            vehicle_crop = frame[vT:vB, vL:vR]
            
            if vehicle_crop.size > 0 and vehicle_crop.shape[0] > 20 and vehicle_crop.shape[1] > 20:
                try:
                    plate_bbox_abs = None  # plate bbox in original frame coords
                    plate_conf = None      # confidence from plate detector (not vehicle)
                    
                    # Try 1: WPODNet on vehicle crop
                    crop_clean, bounds = align_plate_wpod(vehicle_crop)
                    
                    if crop_clean is None:
                        # Try 2: YOLO plate detection on vehicle crop as fallback
                        logger.info(f"  WPODNet failed, trying YOLO plate on vehicle {veh['bbox']}")
                        plate_results = ai_models.model_placute(
                            vehicle_crop, conf=PLATE_CONF_THRESHOLD, verbose=False, device=yolo_device
                        )
                        if len(plate_results[0].boxes) == 0:
                            logger.info(f"  YOLO plate also found nothing")
                            continue
                        
                        # Take the best plate detection
                        p_box = plate_results[0].boxes[0]
                        px1, py1, px2, py2 = map(int, p_box.xyxy[0])
                        plate_conf = round(float(p_box.conf[0]), 3)
                        # plate bbox in original frame coords
                        plate_bbox_abs = [vL + px1, vT + py1, vL + px2, vT + py2]
                        
                        pad = 4
                        px1c = max(0, px1 - pad)
                        py1c = max(0, py1 - pad)
                        px2c = min(vehicle_crop.shape[1], px2 + pad)
                        py2c = min(vehicle_crop.shape[0], py2 + pad)
                        plate_crop = vehicle_crop[py1c:py2c, px1c:px2c]
                        
                        if plate_crop.size == 0 or plate_crop.shape[0] < 5:
                            continue
                        
                        crop_clean = deskew_plate(plate_crop)
                        logger.info(f"  YOLO plate fallback: found plate conf={plate_conf}, crop={crop_clean.shape}")
                    else:
                        logger.info(f"  WPODNet: plate found! crop={crop_clean.shape}")
                        # Compute plate bbox from WPODNet bounds (4 corner points relative to vehicle crop)
                        if bounds is not None:
                            # bounds may be relative to resized image; estimate bbox on vehicle crop
                            h_vc, w_vc = vehicle_crop.shape[:2]
                            max_side = max(h_vc, w_vc)
                            if max_side > 700:
                                scale = 600.0 / max_side
                            else:
                                scale = 1.0
                            # Convert bounds back to original vehicle crop coords
                            pts = bounds / scale if scale != 1.0 else bounds
                            bx1 = int(max(0, pts[:, 0].min()))
                            by1 = int(max(0, pts[:, 1].min()))
                            bx2 = int(min(w_vc, pts[:, 0].max()))
                            by2 = int(min(h_vc, pts[:, 1].max()))
                            plate_bbox_abs = [vL + bx1, vT + by1, vL + bx2, vT + by2]
                    
                    text = normalize_plate_ro(ai_models.reader.predict(crop_clean))
                    
                    det_obj = {
                        "plate_text": text if text else "?????",
                        "confidence": plate_conf,  # None for WPODNet (no plate conf), float for YOLO fallback
                        "bbox": veh["bbox"],
                    }
                    
                    if plate_bbox_abs:
                        det_obj["plate_bbox"] = plate_bbox_abs
                    
                    det_obj["vehicle_crop_base64"] = encode_cv2_to_base64(vehicle_crop)
                    det_obj["straightened_crop_base64"] = encode_cv2_to_base64(crop_clean)
                    
                    detections.append(det_obj)
                except Exception as e:
                    logger.error(f"  Error processing vehicle: {e}")
                    pass
    
    else:
        # Standard mode with YOLO Plates
        results_plate = ai_models.model_placute(
            frame, conf=PLATE_CONF_THRESHOLD, verbose=False, device=yolo_device
        )

        for p_box in results_plate[0].boxes:
            x1, y1, x2, y2 = map(int, p_box.xyxy[0])
            
            pad = 6
            x1c, y1c = max(0, x1 - pad), max(0, y1 - pad)
            x2c, y2c = min(frame.shape[1], x2 + pad), min(frame.shape[0], y2 + pad)
            crop = frame[y1c:y2c, x1c:x2c]

            if crop.size > 0 and crop.shape[0] > 5 and crop.shape[1] > 10:
                crop_clean = deskew_plate(crop)
                text = normalize_plate_ro(ai_models.reader.predict(crop_clean))
                if text and len(text) >= 5:
                    conf = float(p_box.conf[0])
                    det_obj = {
                        "plate_text": text,
                        "confidence": round(conf, 3),
                        "bbox": [x1, y1, x2, y2],
                    }
                    detections.append(det_obj)
                    await send_detection(camera_id, text, conf, crop_image=crop)

    return {
        "detections": detections,
        "vehicles": vehicles,
        "count": len(detections),
    }
