"""
procesare.py — Pipeline LPR cu model CRNN propriu
===================================================
1. Detectează vehicule (YOLO tracking)
2. Detectează plăcuțe (YOLO custom)
3. Crop + preprocesare plăcuță (deskew)
4. OCR cu modelul CRNN antrenat
5. Voting pe mai multe frame-uri → cel mai frecvent rezultat
6. Clasificare: RO (41 județe + B) sau STRĂIN
7. Salvare crop-uri pentru debug
"""

import cv2
import numpy as np
from ultralytics import YOLO
import re
from collections import Counter
import os
import sys
import torch
import torch.nn as nn
from PIL import ImageFont, ImageDraw, Image

# Import model CRNN propriu (arhitectura din ocr_colab.py)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), 'ocr_model'))
from ocr_colab import CRNN, NUM_CLASSES, decode_batch

# ─── CONFIGURARE ──────────────────────────────────────────────
PATH_MODEL_PLACUTE = 'plate_detector_yolo26m/weights/best.pt'
NUME_VIDEO = 'video.mkv'
VIDEO_IESIRE = 'video22.mp4'
DIR_CROP = 'crop_debug22'

CRNN_MODEL_PATH = os.path.join(
    os.path.dirname(__file__), 'model_colab.pth'
)
CRNN_IMG_W = 320
CRNN_IMG_H = 96

# ─── 41 JUDEȚE + BUCUREȘTI ───────────────────────────────────
JUDETE_RO = {
    'AB', 'AR', 'AG', 'BC', 'BH', 'BN', 'BT', 'BV', 'BR', 'BZ',
    'CS', 'CL', 'CJ', 'CT', 'CV', 'DB', 'DJ', 'GL', 'GR', 'GJ',
    'HR', 'HD', 'IL', 'IS', 'IF', 'MM', 'MH', 'MS', 'NT', 'OT',
    'PH', 'SM', 'SJ', 'SB', 'SV', 'TR', 'TM', 'TL', 'VS', 'VL',
    'VN',
}

JUDETE_NUMERE = {
    'AB': 'Alba', 'AR': 'Arad', 'AG': 'Argeș', 'BC': 'Bacău',
    'BH': 'Bihor', 'BN': 'Bistrița-Năsăud', 'BT': 'Botoșani',
    'BV': 'Brașov', 'BR': 'Brăila', 'BZ': 'Buzău', 'CS': 'Caraș-Severin',
    'CL': 'Călărași', 'CJ': 'Cluj', 'CT': 'Constanța', 'CV': 'Covasna',
    'DB': 'Dâmbovița', 'DJ': 'Dolj', 'GL': 'Galați', 'GR': 'Giurgiu',
    'GJ': 'Gorj', 'HR': 'Harghita', 'HD': 'Hunedoara', 'IL': 'Ialomița',
    'IS': 'Iași', 'IF': 'Ilfov', 'MM': 'Maramureș', 'MH': 'Mehedinți',
    'MS': 'Mureș', 'NT': 'Neamț', 'OT': 'Olt', 'PH': 'Prahova',
    'SM': 'Satu Mare', 'SJ': 'Sălaj', 'SB': 'Sibiu', 'SV': 'Suceava',
    'TR': 'Teleorman', 'TM': 'Timiș', 'TL': 'Tulcea', 'VS': 'Vaslui',
    'VL': 'Vâlcea', 'VN': 'Vrancea', 'B': 'București',
}

# ─── FONT UNICODE (PIL) ──────────────────────────────────────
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
    """Desenează text Unicode pe o imagine OpenCV folosind PIL."""
    if font is None:
        font = PIL_FONT
    # OpenCV BGR → PIL RGB
    img_pil = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
    draw = ImageDraw.Draw(img_pil)
    color_rgb = (color_bgr[2], color_bgr[1], color_bgr[0])
    draw.text(org, text, font=font, fill=color_rgb)
    # PIL RGB → OpenCV BGR
    return cv2.cvtColor(np.array(img_pil), cv2.COLOR_RGB2BGR)


def get_text_size_unicode(text, font=None):
    """Returnează (width, height) pentru text Unicode."""
    if font is None:
        font = PIL_FONT
    bbox = font.getbbox(text)
    return bbox[2] - bbox[0], bbox[3] - bbox[1]


# ═══════════════════════════════════════════════════════════════
# CRNN Reader — Inferență OCR
# ═══════════════════════════════════════════════════════════════

class CRNNReader:
    """Wrapper pentru inferență CRNN pe plăcuțe."""

    def __init__(self, model_path=CRNN_MODEL_PATH):
        self.device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
        self.model = CRNN(NUM_CLASSES).to(self.device)

        if not os.path.exists(model_path):
            raise FileNotFoundError(
                f"Modelul CRNN nu a fost găsit: {model_path}\n"
                "Rulează mai întâi: conda run -n lpr python ocr_model/train.py"
            )

        checkpoint = torch.load(model_path, map_location=self.device)
        self.model.load_state_dict(checkpoint['model_state_dict'])
        self.model.eval()
        print(f"✅ Model CRNN încărcat (epoch {checkpoint.get('epoch', '?')}, "
              f"device: {self.device})")

    def predict(self, img):
        """
        Rulează inferența pe o imagine (BGR sau grayscale).
        Returnează textul decodat (ex: 'CJ12ABC').
        """
        if img is None or img.size == 0:
            return ''

        # Grayscale
        if len(img.shape) == 3 and img.shape[2] == 3:
            gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        else:
            gray = img

        # Resize la dimensiunea CRNN
        resized = cv2.resize(gray, (CRNN_IMG_W, CRNN_IMG_H),
                             interpolation=cv2.INTER_CUBIC)

        # Normalizare [0, 1] — identic cu dataset_loader.py
        tensor = torch.from_numpy(resized.astype(np.float32)) / 255.0
        tensor = tensor.unsqueeze(0).unsqueeze(0)  # (1, 1, H, W)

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
# Preprocesare plăcuță
# ═══════════════════════════════════════════════════════════════

def deskew_plate(plate_img):
    """Corectează unghiul plăcuței folosind linii Hough."""
    gray = cv2.cvtColor(plate_img, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(gray, 50, 150)
    lines = cv2.HoughLinesP(edges, 1, np.pi / 180, 40,
                            minLineLength=30, maxLineGap=10)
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
    return cv2.warpAffine(plate_img, M, (w, h),
                          flags=cv2.INTER_CUBIC,
                          borderMode=cv2.BORDER_REPLICATE)


def compute_crop_quality(img):
    """
    Calculează un scor de calitate pentru un crop de plăcuță.
    Combină: sharpness (Laplacian), rezoluție, contrast.
    Returnează un float ≥ 0.
    """
    if img is None or img.size == 0:
        return 0.0

    h, w = img.shape[:2]

    # 1. Sharpness — varianța Laplacianului (cel mai bun indicator de claritate)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img
    laplacian_var = cv2.Laplacian(gray, cv2.CV_64F).var()

    # 2. Rezoluție — aria imaginii (normalizăm la un crop tipic ~150x40)
    resolution = w * h

    # 3. Contrast — deviația standard a pixelilor
    contrast = float(gray.std())

    # Normalizăm fiecare componentă la range-uri tipice
    sharpness_norm = min(laplacian_var / 500.0, 1.0)
    resolution_norm = min(resolution / 12000.0, 1.0)
    contrast_norm = min(contrast / 80.0, 1.0)

    score = sharpness_norm * 0.5 + resolution_norm * 0.3 + contrast_norm * 0.2
    return score


# ═══════════════════════════════════════════════════════════════
# Clasificare & Voting
# ═══════════════════════════════════════════════════════════════

def clasifica_placuta(text):
    """
    Clasifică plăcuța: RO (cu județul) sau STRĂIN.

    Returns:
        (tip, cod_judet, text_formatat)
        tip: 'RO', 'STRAIN', 'NECUNOSCUT'
    """
    clean = re.sub(r'[^A-Z0-9]', '', text.upper())

    # București: B + 2-3 cifre + 3 litere
    m = re.match(r'^(B)(\d{2,3})([A-Z]{3})$', clean)
    if m:
        return 'RO', 'B', f"{m.group(1)} {m.group(2)} {m.group(3)}"

    # Județe: XX + 2-3 cifre + 3 litere
    m = re.match(r'^([A-Z]{2})(\d{2,3})([A-Z]{3})$', clean)
    if m:
        judet_raw = m.group(1)
        if judet_raw in JUDETE_RO:
            return 'RO', judet_raw, f"{judet_raw} {m.group(2)} {m.group(3)}"

    # Nu se potrivește cu format RO → posibil număr străin
    if len(clean) >= 4:
        return 'STRAIN', '??', clean

    return 'NECUNOSCUT', '??', clean


def get_best_result(readings):
    """
    Sistem de voting: alege cel mai frecvent rezultat din citiri multiple.
    Prioritizează formatul RO valid.
    """
    if not readings:
        return ''

    valid = [x for x in readings if len(x) >= 5]
    if not valid:
        return ''

    # Prioritizăm citirile cu format RO valid
    ro_valid = [x for x in valid if clasifica_placuta(x)[0] == 'RO']
    pool = ro_valid if ro_valid else valid

    return Counter(pool).most_common(1)[0][0]


def format_label(track_id, text):
    """Generează eticheta de afișat pe video."""
    if not text:
        return f"ID:{track_id} [...]", (0, 140, 255)  # portocaliu

    tip, judet, formatat = clasifica_placuta(text)

    if tip == 'RO':
        nume_judet = JUDETE_NUMERE.get(judet, judet)
        label = f"ID:{track_id} [{formatat}] ({nume_judet})"
        culoare = (0, 255, 0)  # verde
    elif tip == 'STRAIN':
        label = f"ID:{track_id} [{formatat}] (STRAIN)"
        culoare = (0, 165, 255)  # portocaliu
    else:
        label = f"ID:{track_id} [{formatat}]"
        culoare = (0, 220, 255)  # galben

    return label, culoare


# ═══════════════════════════════════════════════════════════════
# MAIN
# ═══════════════════════════════════════════════════════════════

def main():
    print("⏳ Inițializare LPR cu model CRNN propriu...")

    # === 1. Încărcare modele ===
    model_vehicule = YOLO('yolo11n.pt')

    try:
        model_placute = YOLO(PATH_MODEL_PLACUTE)
    except Exception:
        fallback = 'model_final_placute.pt'
        if os.path.exists(fallback):
            model_placute = YOLO(fallback)
        else:
            print("❌ Nu găsesc modelul de plăcuțe!")
            return

    reader = CRNNReader(CRNN_MODEL_PATH)

    # Director pentru crop-uri debug
    os.makedirs(DIR_CROP, exist_ok=True)

    # === 2. Deschidere video ===
    cap = cv2.VideoCapture(NUME_VIDEO)
    if not cap.isOpened():
        print(f"❌ Nu pot deschide {NUME_VIDEO}")
        return

    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = max(int(cap.get(cv2.CAP_PROP_FPS)), 1)

    out = cv2.VideoWriter(VIDEO_IESIRE,
                          cv2.VideoWriter_fourcc(*'mp4v'),
                          fps, (width, height))
    print(f"🎬 Procesez {NUME_VIDEO} ({width}x{height} @ {fps}fps)")

    # Istoric per vehicul: citiri OCR + best crop tracking
    historic = {}  # track_id → {'readings': [], 'crop_count': 0,
                   #              'best_crop': None, 'best_score': 0.0}
    frame_count = 0

    while True:
        ret, frame = cap.read()
        if not ret:
            break
        frame_count += 1
        display = frame.copy()

        # === PASUL 1: Detectare & tracking vehicule ===
        results_veh = model_vehicule.track(
            frame,
            classes=[2, 3, 5, 7],  # car, motorcycle, bus, truck
            persist=True,
            verbose=False,
            tracker="bytetrack.yaml",
            device=0
        )

        # === PASUL 2 + 3: Detectare plăcuțe per vehicul detectat ===
        if results_veh[0].boxes.id is not None:
            boxes = results_veh[0].boxes.xyxy.cpu().numpy().astype(int)
            ids = results_veh[0].boxes.id.cpu().numpy().astype(int)

            for box, track_id in zip(boxes, ids):
                vx1, vy1, vx2, vy2 = box

                if track_id not in historic:
                    historic[track_id] = {
                        'readings': [], 'crop_count': 0,
                        'best_crop': None, 'best_score': 0.0
                    }

                # Cropăm zona mașinii din frame
                veh_crop = frame[vy1:vy2, vx1:vx2]
                if veh_crop.size == 0:
                    continue

                # Rulăm detectorul de plăcuțe DOAR pe cropul mașinii
                results_plate = model_placute(veh_crop, conf=0.30, verbose=False, device=0)

                plate_found = False

                for p_box in results_plate[0].boxes:
                    # Coordonate relative la cropul vehiculului
                    rx1, ry1, rx2, ry2 = map(int, p_box.xyxy[0])
                    pad = 6
                    rx1c = max(0, rx1 - pad)
                    ry1c = max(0, ry1 - pad)
                    rx2c = min(veh_crop.shape[1], rx2 + pad)
                    ry2c = min(veh_crop.shape[0], ry2 + pad)
                    crop_raw = veh_crop[ry1c:ry2c, rx1c:rx2c]
                    if crop_raw.size == 0 or crop_raw.shape[0] < 5 or crop_raw.shape[1] < 10:
                        continue

                    plate_found = True

                    # Coordonate absolute pentru desenare
                    px1, py1, px2, py2 = vx1 + rx1, vy1 + ry1, vx1 + rx2, vy1 + ry2

                    # PASUL 4a: Preprocesare — deskew
                    crop_clean = deskew_plate(crop_raw)

                    # PASUL 4b: OCR cu modelul CRNN
                    text = reader.predict(crop_clean)

                    if text and len(text) >= 5:
                        historic[track_id]['readings'].append(text)

                    # PASUL 4c: Tracking best crop (calitate maximă)
                    quality = compute_crop_quality(crop_raw)
                    if quality > historic[track_id]['best_score']:
                        historic[track_id]['best_score'] = quality
                        historic[track_id]['best_crop'] = crop_raw.copy()

                    # PASUL 4d: Salvare crop-uri pentru debug (max 5/vehicul)
                    cnt = historic[track_id]['crop_count']
                    if cnt < 5:
                        ocr_tag = text if text else 'NONE'
                        cv2.imwrite(
                            os.path.join(DIR_CROP,
                                         f"id{track_id}_f{frame_count}_{ocr_tag}_raw.jpg"),
                            crop_raw)
                        historic[track_id]['crop_count'] += 1

                    # Limităm memoria la 60 citiri
                    if len(historic[track_id]['readings']) > 60:
                        historic[track_id]['readings'] = \
                            historic[track_id]['readings'][-60:]

                    # Desenăm plăcuța (verde) în coordonate absolute
                    cv2.rectangle(display,
                                  (px1, py1), (px2, py2),
                                  (0, 255, 0), 2)
                    break

                # Fallback: detectorul nu a găsit plăcuță → crop din zona inferioară a vehiculului
                if not plate_found:
                    roi_y1 = vy1 + int((vy2 - vy1) * 0.60)
                    roi_x1 = vx1 + int((vx2 - vx1) * 0.15)
                    roi_x2 = vx2 - int((vx2 - vx1) * 0.15)
                    if vy2 > roi_y1 and roi_x2 > roi_x1:
                        crop_fb = frame[roi_y1:vy2, roi_x1:roi_x2]
                        if crop_fb.size > 0 and crop_fb.shape[0] > 5 and crop_fb.shape[1] > 10:
                            text_fb = reader.predict(deskew_plate(crop_fb))
                            if text_fb and len(text_fb) >= 5:
                                historic[track_id]['readings'].append(text_fb)
                                quality_fb = compute_crop_quality(crop_fb)
                                if quality_fb > historic[track_id]['best_score']:
                                    historic[track_id]['best_score'] = quality_fb
                                    historic[track_id]['best_crop'] = crop_fb.copy()

                # === PASUL 5: Afișare cu voting ===
                best = get_best_result(historic[track_id]['readings'])
                label, culoare = format_label(track_id, best)

                # Dreptunghi vehicul (albastru)
                cv2.rectangle(display,
                              (vx1, vy1), (vx2, vy2),
                              (255, 60, 60), 2)

                # Etichetă (PIL pentru diacritice)
                tw, th = get_text_size_unicode(label)
                cv2.rectangle(display,
                              (vx1, vy1 - th - 10),
                              (vx1 + tw + 8, vy1),
                              (0, 0, 0), -1)
                display = put_text_unicode(display, label,
                                           (vx1 + 4, vy1 - th - 6),
                                           culoare)

        out.write(display)

        if frame_count % 30 == 0:
            print(f"  ▶ Frame {frame_count}  |  Vehicule: {len(historic)}")

    cap.release()
    out.release()

    # ═══════════════════════════════════════════════════════════
    # SALVARE BEST CROPS + RE-OCR
    # ═══════════════════════════════════════════════════════════
    print(f"\n🔍 Re-OCR pe cele mai bune crop-uri...")
    for tid, data in historic.items():
        best_crop = data.get('best_crop')
        if best_crop is not None:
            # Salvăm cel mai bun crop
            best_clean = deskew_plate(best_crop)
            best_ocr = reader.predict(best_clean)
            ocr_tag = best_ocr if best_ocr else 'NONE'
            score = data['best_score']

            cv2.imwrite(
                os.path.join(DIR_CROP,
                             f"id{tid}_BEST_{ocr_tag}_q{score:.2f}.jpg"),
                best_crop)

            # Dacă OCR-ul pe best crop e valid, adaugă-l la readings
            # (are greutate mai mare ca citire finală)
            if best_ocr and len(best_ocr) >= 5:
                data['readings'].append(best_ocr)

    # ═══════════════════════════════════════════════════════════
    # SUMAR FINAL
    # ═══════════════════════════════════════════════════════════
    print(f"\n✅ Gata! Salvat în '{VIDEO_IESIRE}'")
    print(f"📁 Crop-uri debug + BEST salvate în '{DIR_CROP}/'")
    print(f"\n📋 Sumar plăcuțe identificate:")

    for tid, data in historic.items():
        best = get_best_result(data['readings'])
        n_citiri = len(data['readings'])
        score = data.get('best_score', 0)

        if best:
            tip, judet, formatat = clasifica_placuta(best)
            nume = JUDETE_NUMERE.get(judet, '')

            if tip == 'RO':
                print(f"  ✅ ID:{tid:>3} → {formatat:>12}  "
                      f"({nume})  [{n_citiri} citiri, q={score:.2f}]")
            elif tip == 'STRAIN':
                print(f"  🌍 ID:{tid:>3} → {formatat:>12}  "
                      f"(NUMĂR STRĂIN)  [{n_citiri} citiri, q={score:.2f}]")
            else:
                print(f"  ⚠️  ID:{tid:>3} → {formatat:>12}  "
                      f"[{n_citiri} citiri, q={score:.2f}]")
        else:
            print(f"  ❌ ID:{tid:>3} → neidentificat")


if __name__ == '__main__':
    main()