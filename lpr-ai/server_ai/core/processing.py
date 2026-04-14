"""
core/processing.py — Image preprocessing & plate classification utilities
"""
import re
import cv2
import numpy as np
from collections import Counter

from .config import JUDETE_RO, JUDETE_NUMERE


def preprocess_plate(plate_img):
    """Full preprocessing: deskew + CLAHE contrast enhancement."""
    img = deskew_plate(plate_img)
    # CLAHE for better contrast on low-quality streams
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(4, 4))
    l = clahe.apply(l)
    enhanced = cv2.merge([l, a, b])
    return cv2.cvtColor(enhanced, cv2.COLOR_LAB2BGR)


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


def get_best_result(readings, min_votes=3):
    if not readings:
        return ''
    valid = [x for x in readings if len(x) >= 5]
    if not valid:
        return ''
    ro_valid = [x for x in valid if clasifica_placuta(x)[0] == 'RO']
    pool = ro_valid if ro_valid else valid
    text, count = Counter(pool).most_common(1)[0]
    # Require minimum votes to avoid hallucinations from single reads
    if count < min_votes:
        return ''
    return text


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


def format_label(track_id, text):
    """Generate display label for a vehicle with plate text."""
    if not text:
        return f"ID:{track_id} [...]", (0, 140, 255)  # orange

    tip, judet, formatat = clasifica_placuta(text)

    if tip == 'RO':
        nume_judet = JUDETE_NUMERE.get(judet, judet)
        label = f"ID:{track_id} [{formatat}] ({nume_judet})"
        culoare = (0, 255, 0)  # green
    elif tip == 'STRAIN':
        label = f"ID:{track_id} [{formatat}] (STRAIN)"
        culoare = (0, 165, 255)  # orange
    else:
        label = f"ID:{track_id} [{formatat}]"
        culoare = (0, 220, 255)  # yellow

    return label, culoare
