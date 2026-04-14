"""
prepare_dataset_complet.py
==========================
Combină crop-urile din 3 surse într-un dataset etichetat:

1. final_poze/             → poze full → DECUPARE cu YOLO plate detector
2. plates_mania/poze/      → crop-uri plate (50x235) → direct
3. plates_mania/poze_crop/ → crop-uri plate (mici)   → direct

Rezultat:
  dataset_complet_crop/ → imagini valide: LABEL_idx.jpg
  verificare_dataset/   → imagini dubioase (de verificat manual)
"""

import os
import re
import shutil
import cv2
from ultralytics import YOLO
from collections import Counter

# ── Directoare ──────────────────────────────────
BASE = os.path.dirname(os.path.abspath(__file__))

# Surse care necesită decupare YOLO (poze full)
SRC_FULL = [
    os.path.join(BASE, 'final_poze'),
]

# Surse deja decupate (crop-uri plate)
SRC_CROP = [
    os.path.join(BASE, 'plates_mania', 'poze'),
    os.path.join(BASE, 'plates_mania', 'poze_crop'),
]

DST_VALID = os.path.join(BASE, 'dataset_complet_crop')
DST_VERIF = os.path.join(BASE, 'verificare_dataset')

# Model YOLO detector plăcuțe
PLATE_MODEL_PATH = os.path.join(
    BASE, 'runs', 'detect', 'Proiect_LPR',
    'model_placute_v13', 'weights', 'best.pt'
)

# ── Județe valide ───────────────────────────────
JUDETE_RO = {
    'AB', 'AR', 'AG', 'BC', 'BH', 'BN', 'BT', 'BV', 'BR', 'BZ',
    'CS', 'CL', 'CJ', 'CT', 'CV', 'DB', 'DJ', 'GL', 'GR', 'GJ',
    'HR', 'HD', 'IL', 'IS', 'IF', 'MM', 'MH', 'MS', 'NT', 'OT',
    'PH', 'SM', 'SJ', 'SB', 'SV', 'TR', 'TM', 'TL', 'VS', 'VL',
    'VN',
}

RE_PLATE_STANDARD = re.compile(r'^([A-Z]{1,2})(\d{2,3})([A-Z]{3})$')


def extract_label(filename):
    """Extrage eticheta plăcuței din numele fișierului."""
    name = os.path.splitext(filename)[0]
    parts = name.split('_')

    if 'RO' in parts:
        ro_idx = parts.index('RO')
        plate_parts = parts[ro_idx + 1:]
    else:
        plate_parts = parts[2:]  # skip 'poza' și nr

    if len(plate_parts) < 3:
        return None, None

    judet = plate_parts[0]
    numere = plate_parts[1]
    litere = plate_parts[2]
    label = f"{judet}{numere}{litere}"
    return label, judet


def validate_plate(label, judet):
    """Validează formatul plăcuței RO."""
    if not label or not judet:
        return 'verify'
    m = RE_PLATE_STANDARD.match(label)
    if not m:
        return 'verify'
    prefix = m.group(1)
    if prefix == 'B' or prefix in JUDETE_RO:
        return 'valid'
    return 'verify'


def crop_plate_yolo(model, img_path, padding=5):
    """
    Detectează plăcuța cu YOLO și returnează crop-ul cel mai confident.
    """
    img = cv2.imread(img_path)
    if img is None:
        return None

    results = model(img, verbose=False, conf=0.3)

    best_crop = None
    best_conf = 0.0

    for r in results:
        for box in r.boxes:
            conf = float(box.conf[0])
            if conf > best_conf:
                x1, y1, x2, y2 = map(int, box.xyxy[0])
                h, w = img.shape[:2]
                x1 = max(0, x1 - padding)
                y1 = max(0, y1 - padding)
                x2 = min(w, x2 + padding)
                y2 = min(h, y2 + padding)
                crop = img[y1:y2, x1:x2]
                if crop.size > 0 and crop.shape[0] > 5 and crop.shape[1] > 10:
                    best_crop = crop
                    best_conf = conf

    return best_crop


def main():
    os.makedirs(DST_VALID, exist_ok=True)
    os.makedirs(DST_VERIF, exist_ok=True)

    stats = Counter()
    seen_labels = Counter()

    # Încarcă modelul YOLO
    print(f"🔧 Încarcă model plăcuțe: {PLATE_MODEL_PATH}")
    plate_model = YOLO(PLATE_MODEL_PATH)
    print("✅ Model încărcat\n")

    # ════════════════════════════════════════════════
    # 1. POZE FULL → DECUPARE CU YOLO
    # ════════════════════════════════════════════════
    for src_dir in SRC_FULL:
        if not os.path.isdir(src_dir):
            print(f"⚠️  Director inexistent: {src_dir}")
            continue

        files = sorted(os.listdir(src_dir))
        print(f"📁 {src_dir} — {len(files)} fișiere (decupare YOLO)")

        no_detect = 0
        for i, fname in enumerate(files):
            fpath = os.path.join(src_dir, fname)
            if not os.path.isfile(fpath):
                continue
            ext = os.path.splitext(fname)[1].lower()
            if ext not in ('.jpg', '.jpeg', '.png'):
                continue

            stats['total'] += 1

            label, judet = extract_label(fname)
            if not label:
                shutil.copy2(fpath, os.path.join(DST_VERIF, fname))
                stats['verify'] += 1
                continue

            # Decupare cu YOLO
            crop = crop_plate_yolo(plate_model, fpath)
            if crop is None:
                shutil.copy2(fpath, os.path.join(DST_VERIF, f"NO_DETECT_{fname}"))
                stats['no_detect'] += 1
                stats['verify'] += 1
                no_detect += 1
                continue

            validity = validate_plate(label, judet)
            seen_labels[label] += 1
            idx = seen_labels[label]
            new_name = f"{label}_{idx}.jpg"

            if validity == 'valid':
                cv2.imwrite(os.path.join(DST_VALID, new_name), crop)
                stats['valid'] += 1
            else:
                cv2.imwrite(os.path.join(DST_VERIF, new_name), crop)
                stats['verify'] += 1

            if (i + 1) % 200 == 0:
                print(f"  ▶ {i + 1}/{len(files)} procesate...")

        print(f"  ✅ {len(files)} poze procesate ({no_detect} fără detecție)")

    # ════════════════════════════════════════════════
    # 2. CROP-URI EXISTENTE → COPIERE DIRECTĂ
    # ════════════════════════════════════════════════
    for src_dir in SRC_CROP:
        if not os.path.isdir(src_dir):
            print(f"⚠️  Director inexistent: {src_dir}")
            continue

        files = sorted(os.listdir(src_dir))
        print(f"\n📁 {src_dir} — {len(files)} fișiere (crop-uri existente)")

        for fname in files:
            fpath = os.path.join(src_dir, fname)
            if not os.path.isfile(fpath):
                continue
            ext = os.path.splitext(fname)[1].lower()
            if ext not in ('.jpg', '.jpeg', '.png'):
                continue

            stats['total'] += 1

            label, judet = extract_label(fname)
            if not label:
                shutil.copy2(fpath, os.path.join(DST_VERIF, fname))
                stats['verify'] += 1
                continue

            validity = validate_plate(label, judet)
            seen_labels[label] += 1
            idx = seen_labels[label]
            new_name = f"{label}_{idx}{ext}"

            if validity == 'valid':
                shutil.copy2(fpath, os.path.join(DST_VALID, new_name))
                stats['valid'] += 1
            else:
                shutil.copy2(fpath, os.path.join(DST_VERIF, new_name))
                stats['verify'] += 1

    # ── Sumar ───────────────────────────────────
    print(f"\n{'='*50}")
    print(f"✅ SUMAR")
    print(f"{'='*50}")
    print(f"  Total procesate:     {stats['total']}")
    print(f"  Valide (dataset):    {stats['valid']}")
    print(f"  De verificat:        {stats['verify']}")
    print(f"  Fără detecție YOLO:  {stats['no_detect']}")
    print(f"  Label-uri unice:     {len(seen_labels)}")
    print(f"\n  📂 dataset_complet_crop/  → {stats['valid']} imagini")
    print(f"  📂 verificare_dataset/    → {stats['verify']} imagini")

    dupes = [(l, c) for l, c in seen_labels.most_common(20) if c > 3]
    if dupes:
        print(f"\n  🔄 Top duplicate (>3 imagini):")
        for label, count in dupes:
            print(f"     {label}: {count} imagini")


if __name__ == '__main__':
    main()
