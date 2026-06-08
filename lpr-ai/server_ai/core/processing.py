"""
core/processing.py — Image preprocessing & plate classification utilities
"""
import re
import cv2
import numpy as np
import logging
from PIL import Image
from collections import Counter

from .config import JUDETE_RO, JUDETE_NUMERE
from . import models  # Accesam wpod_predictor la runtime

logger = logging.getLogger(__name__)

# Substitutii comune OCR cifra<->litera
_DIGIT_TO_LETTER = str.maketrans('0158', 'OISB')
_LETTER_TO_DIGIT = str.maketrans('OISB', '0158')

# Toate codurile de judet valide + B (Bucuresti)
_ALL_JUDETE = JUDETE_RO | {'B'}


def _fix_chars(s: str, want_digits: bool) -> str:
    """Forteaza caracterele sa fie cifre sau litere prin substitutii OCR comune."""
    if want_digits:
        return s.translate(_LETTER_TO_DIGIT)
    else:
        return s.translate(_DIGIT_TO_LETTER)


def normalize_plate_ro(raw: str) -> str:
    """
    Post-procesare OCR: incearca sa mapeze textul brut la formatul
    placutei romanesti:
      - Bucuresti: B + 2-3 cifre + 3 litere   (ex: B20TSG, B123ABC)
      - Judet:     2 litere + 2 cifre + 3 litere (ex: CJ25ABC, IS12DEF)
    Returneaza textul normalizat sau originalul daca nu se potriveste.
    """
    if not raw:
        return raw

    s = re.sub(r'[^A-Z0-9]', '', raw.upper())

    # ---- Incearca format Bucuresti: B + 2-3 cifre + 3 litere ----
    # lungime asteptata: 6 sau 7
    if len(s) in (6, 7) and s[0] in ('B', '8', '3'):
        candidate = 'B' + s[1:]
        # pozitia 1..len-3 = cifre, ultimele 3 = litere
        nr_len = len(candidate) - 4  # 2 sau 3
        if nr_len in (2, 3):
            nr_part  = _fix_chars(candidate[1:1+nr_len], want_digits=True)
            lit_part = _fix_chars(candidate[1+nr_len:], want_digits=False)
            if nr_part.isdigit() and lit_part.isalpha():
                result = 'B' + nr_part + lit_part
                logger.debug(f"normalize_plate_ro: {raw!r} -> {result!r} (Bucuresti)")
                return result

    # ---- Incearca format judet: 2 litere + 2 cifre + 3 litere ----
    # lungime asteptata: 7
    if len(s) == 7:
        jud_part = _fix_chars(s[:2], want_digits=False)
        nr_part  = _fix_chars(s[2:4], want_digits=True)
        lit_part = _fix_chars(s[4:], want_digits=False)
        if jud_part in _ALL_JUDETE and nr_part.isdigit() and lit_part.isalpha():
            result = jud_part + nr_part + lit_part
            logger.debug(f"normalize_plate_ro: {raw!r} -> {result!r} (judet)")
            return result

    # ---- Fallback: curata si returneaza ce a recunoscut modelul ----
    logger.debug(f"normalize_plate_ro: {raw!r} -> nu se potriveste formatul RO, returnam curatat")
    return s


def order_points(pts):
    rect = np.zeros((4, 2), dtype="float32")
    x_sorted = pts[np.argsort(pts[:, 0])]
    left_most = x_sorted[:2]
    right_most = x_sorted[2:]
    left_most = left_most[np.argsort(left_most[:, 1])]
    rect[0] = left_most[0]  # TL
    rect[3] = left_most[1]  # BL
    right_most = right_most[np.argsort(right_most[:, 1])]
    rect[1] = right_most[0]  # TR
    rect[2] = right_most[1]  # BR
    return rect


def align_plate_wpod(img_bgr, width=320, height=96):
    """
    Foloseste WPODNet pentru a detecta si decupa placuta din imaginea data.
    Returneaza (warped_image, bounds) sau (None, None) daca nu gaseste placuta.
    """
    if models.wpod_predictor is None:
        return None, None

    def _try_wpod(crop, conf_threshold=0.35):
        """Ruleaza WPODNet pe un crop. Returneaza (warped, bounds) sau (None, None)."""
        rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
        pil = Image.fromarray(rgb)
        try:
            pred = models.wpod_predictor.predict(pil, scaling_ratio=1)
            logger.info(f"  WPODNet confidence={pred.confidence:.4f} (threshold={conf_threshold}), crop={crop.shape}")
            if pred.confidence < conf_threshold:
                return None, None
                return None, None
            rect = order_points(np.array(pred.bounds))
            dst = np.array([[0, 0], [width - 1, 0], [width - 1, height - 1], [0, height - 1]], dtype="float32")
            M = cv2.getPerspectiveTransform(rect, dst)
            warped = cv2.warpPerspective(crop, M, (width, height))
            return warped, rect
        except Exception:
            return None, None

    # Normalize: resize so longest side ~ 600px for consistent WPODNet input
    h, w = img_bgr.shape[:2]
    max_side = max(h, w)
    if max_side > 700:
        scale = 600.0 / max_side
        img_resized = cv2.resize(img_bgr, (int(w * scale), int(h * scale)))
    else:
        img_resized = img_bgr

    # Try 1: full vehicle crop
    result, bounds = _try_wpod(img_resized)
    if result is not None:
        return result, bounds

    # Try 2: bottom half of vehicle (plates are usually at the bottom)
    rh, rw = img_resized.shape[:2]
    bottom_half = img_resized[rh // 2:, :]
    if bottom_half.shape[0] > 20 and bottom_half.shape[1] > 20:
        result, bounds = _try_wpod(bottom_half, conf_threshold=0.25)
        if result is not None:
            return result, bounds

    return None, None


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
