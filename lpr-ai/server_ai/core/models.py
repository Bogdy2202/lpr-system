"""
core/models.py — AI model loading & CRNNReader
"""
import os
import sys
import logging
import torch
import torch.nn as nn
import numpy as np
import cv2

from .config import CRNN_MODEL_PATH, CRNN_IMG_W, CRNN_IMG_H, DEVICE, YOLO_VEHICLE_MODEL, YOLO_PLATE_MODEL, WPODNET_DIR, WPOD_MODEL_PATH

logger = logging.getLogger("lpr-ai")

# Insert ocr_model into path for CRNN imports
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), 'ocr_model'))
from model import CRNN, NUM_CLASSES, decode_batch  # noqa: E402

# Insert WPODNet path
sys.path.insert(0, WPODNET_DIR)
try:
    from wpodnet import Predictor, load_wpodnet_from_checkpoint
except ImportError as e:
    logger.warning(f"Eroare WPODNet (modulul nu a putut fi importat): {e}")

try:
    from ultralytics import YOLO
except ImportError:
    raise ImportError("ultralytics not installed: pip install ultralytics")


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


# ─── Global model instances (set by load_models) ─────────────
model_vehicule = None
model_placute = None
reader = None
wpod_predictor = None


def load_models():
    """Load all AI models. Called once at startup."""
    global model_vehicule, model_placute, reader, wpod_predictor
    logger.info("Loading AI models...")
    model_vehicule = YOLO(YOLO_VEHICLE_MODEL)
    model_placute = YOLO(YOLO_PLATE_MODEL)
    reader = CRNNReader(CRNN_MODEL_PATH)

    # Load WPODNet
    try:
        from wpodnet import Predictor, load_wpodnet_from_checkpoint
        if os.path.exists(WPOD_MODEL_PATH):
            device_str = DEVICE if DEVICE != 'auto' else ('cuda' if torch.cuda.is_available() else 'cpu')
            wpod = load_wpodnet_from_checkpoint(WPOD_MODEL_PATH).to(device_str)
            wpod.eval()
            wpod_predictor = Predictor(wpod)
            logger.info("WPODNet loaded successfully")
        else:
            logger.warning(f"WPODNet weights not found: {WPOD_MODEL_PATH}")
    except Exception as e:
        logger.warning(f"Failed to load WPODNet: {e}")

    logger.info("All models loaded successfully")
