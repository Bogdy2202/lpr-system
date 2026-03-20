"""
ETAPA 1 — Pregătirea dataset-ului OCR
=====================================
Parsează label-urile din numele fișierelor, curăță, standardizează (320×96 grayscale),
și creează split-urile train/val/test.

Utilizare:
    conda run -n lpr python ocr_model/prepare_dataset.py
"""

import os
import re
import cv2
import numpy as np
import random
from collections import Counter, defaultdict

# ─── CONFIGURARE ──────────────────────────────────────────────
SOURCES = [
    ("dataset_HR", "../dataset_HR"),
    ("plates_mania", "../plates_mania/poze"),
]

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "dataset")
IMAGES_DIR = os.path.join(OUTPUT_DIR, "images")

TARGET_W, TARGET_H = 320, 96  # dimensiune standard

# Pattern pentru parsarea numelor de fișiere
# Exemple:
#   poza_1000_RO_IF_48_PUF_crop_0.png  -> IF48PUF
#   poza_2000_RO_AG_27_CTT.png         -> AG27CTT
#   poza_1063_B_52_ATW_crop_0.png      -> B52ATW
FILENAME_PATTERNS = [
    # Cu RO_ prefix: poza_XXX_RO_JJ_NN_LLL_crop_N.png
    re.compile(r"poza_\d+_RO_([A-Z]{1,2})_(\d{1,3})_([A-Z]{3})(?:_crop_\d+)?\.png$"),
    # Fără RO_ prefix: poza_XXX_JJ_NN_LLL_crop_N.png  (ex: B_52_ATW)
    re.compile(r"poza_\d+_([A-Z]{1,2})_(\d{1,3})_([A-Z]{3})(?:_crop_\d+)?\.png$"),
    # Prefix alterat: poza_XXX_RO_AP_JJ_NN_LLL_crop_N.png
    re.compile(r"poza_\d+_RO_AP_([A-Z]{1,2})_(\d{1,3})_([A-Z]{3})(?:_crop_\d+)?\.png$"),
]

# Charset valid
VALID_CHARS = set("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")

# Județe valide România
VALID_JUDETE = {
    "AB", "AG", "AR", "B", "BC", "BH", "BN", "BR", "BT", "BV", "BZ",
    "CJ", "CL", "CS", "CT", "CV", "DB", "DJ", "GJ", "GL", "GR",
    "HD", "HR", "IF", "IL", "IS", "MH", "MM", "MS", "NT", "OT",
    "PH", "SB", "SJ", "SM", "SV", "TL", "TM", "TR", "VL", "VN", "VS",
}

# Dimensiuni minime pentru a păstra imaginea
MIN_W, MIN_H = 20, 10


def parse_filename(filename):
    """
    Extrage label-ul din numele fișierului.
    Returnează label-ul (ex: 'IF48PUF') sau None dacă nu e valid.
    """
    for pattern in FILENAME_PATTERNS:
        match = pattern.match(filename)
        if match:
            jud, nr, cod = match.group(1), match.group(2), match.group(3)
            label = f"{jud}{nr}{cod}"
            # Verificare charset
            if all(c in VALID_CHARS for c in label):
                return label
    return None


def assess_image_quality(img):
    """
    Evaluează calitatea imaginii.
    Returnează (is_ok, reason) - un tuplu cu bool și motivul refuzului.
    """
    if img is None:
        return False, "corupt"

    h, w = img.shape[:2]

    if w < MIN_W or h < MIN_H:
        return False, f"prea_mic ({w}x{h})"

    # Aspect ratio check — plăcuțele au de obicei ratio 2:1 - 6:1
    ratio = w / max(h, 1)
    if ratio < 1.2 or ratio > 8.0:
        return False, f"ratio_invalid ({ratio:.1f})"

    # Verificare imagine aproape complet neagră sau albă
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img
    mean_val = np.mean(gray)
    if mean_val < 10 or mean_val > 245:
        return False, f"expunere_extrema (mean={mean_val:.0f})"

    # Verificare contrast minim (std dev)
    std_val = np.std(gray)
    if std_val < 8:
        return False, f"contrast_zero (std={std_val:.1f})"

    return True, "ok"


def standardize_image(img):
    """
    Convertește la grayscale și resize la TARGET_W × TARGET_H.
    Păstrează aspect ratio cu padding negru dacă e nevoie.
    """
    # Grayscale
    if len(img.shape) == 3:
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    else:
        gray = img

    h, w = gray.shape[:2]

    # Calculăm scala pentru a umple cât mai mult din target
    scale_w = TARGET_W / w
    scale_h = TARGET_H / h
    scale = min(scale_w, scale_h)

    new_w = int(w * scale)
    new_h = int(h * scale)

    # Resize cu interpolare de calitate
    resized = cv2.resize(gray, (new_w, new_h), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)

    # Padding centrat
    canvas = np.zeros((TARGET_H, TARGET_W), dtype=np.uint8)
    y_off = (TARGET_H - new_h) // 2
    x_off = (TARGET_W - new_w) // 2
    canvas[y_off:y_off + new_h, x_off:x_off + new_w] = resized

    return canvas


def main():
    print("=" * 60)
    print("  ETAPA 1 — Pregătirea dataset-ului OCR")
    print("=" * 60)

    os.makedirs(IMAGES_DIR, exist_ok=True)

    # ─── PARSARE + CURĂȚARE ───────────────────────────────────
    all_entries = []  # [(img_path, label, source)]
    stats = {
        "total_files": 0,
        "parse_fail": 0,
        "quality_fail": defaultdict(int),
        "duplicates": 0,
        "accepted": 0,
    }

    for source_name, source_rel in SOURCES:
        source_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), source_rel))
        if not os.path.isdir(source_dir):
            print(f"  [!] Director inexistent: {source_dir}")
            continue

        files = sorted([f for f in os.listdir(source_dir) if f.lower().endswith(".png")])
        print(f"\n  [{source_name}] {len(files)} fișiere găsite")
        stats["total_files"] += len(files)

        for fname in files:
            # 1. Parsare label
            label = parse_filename(fname)
            if label is None:
                stats["parse_fail"] += 1
                continue

            img_path = os.path.join(source_dir, fname)

            # 2. Citire + verificare calitate
            img = cv2.imread(img_path)
            is_ok, reason = assess_image_quality(img)
            if not is_ok:
                stats["quality_fail"][reason] += 1
                continue

            all_entries.append((img_path, label, source_name))

    print(f"\n  Total fișiere scanate: {stats['total_files']}")
    print(f"  Parse fail (label invalid): {stats['parse_fail']}")
    print(f"  Quality fail: {sum(stats['quality_fail'].values())}")
    for reason, count in sorted(stats["quality_fail"].items(), key=lambda x: -x[1]):
        print(f"    - {reason}: {count}")
    print(f"  Candidați valizi: {len(all_entries)}")

    # ─── DEDUPLICARE PE LABEL (păstrăm cele mai bune) ─────────
    # Dacă avem mai multe imagini cu același label, le păstrăm pe toate
    # (sunt cadre diferite ale aceleiași plăcuțe = augmentare naturală)

    # ─── STANDARDIZARE + SALVARE ──────────────────────────────
    print(f"\n  Standardizare {len(all_entries)} imagini → {TARGET_W}×{TARGET_H} grayscale...")

    saved_entries = []  # [(filename, label)]
    label_lengths = Counter()
    char_counts = Counter()
    source_counts = Counter()

    for idx, (img_path, label, source_name) in enumerate(all_entries):
        img = cv2.imread(img_path)
        std_img = standardize_image(img)

        # Nume unic
        out_name = f"img_{idx:05d}.png"
        out_path = os.path.join(IMAGES_DIR, out_name)
        cv2.imwrite(out_path, std_img)

        saved_entries.append((out_name, label))
        label_lengths[len(label)] += 1
        for c in label:
            char_counts[c] += 1
        source_counts[source_name] += 1

        if (idx + 1) % 500 == 0:
            print(f"    {idx + 1}/{len(all_entries)} procesate...")

    stats["accepted"] = len(saved_entries)
    print(f"  ✅ {stats['accepted']} imagini salvate în {IMAGES_DIR}")

    # ─── SPLIT TRAIN / VAL / TEST ─────────────────────────────
    random.seed(42)
    indices = list(range(len(saved_entries)))
    random.shuffle(indices)

    n = len(indices)
    n_train = int(n * 0.80)
    n_val = int(n * 0.10)

    train_idx = indices[:n_train]
    val_idx = indices[n_train:n_train + n_val]
    test_idx = indices[n_train + n_val:]

    splits = {
        "train.txt": train_idx,
        "val.txt": val_idx,
        "test.txt": test_idx,
    }

    for split_name, split_indices in splits.items():
        split_path = os.path.join(OUTPUT_DIR, split_name)
        with open(split_path, "w") as f:
            for idx in sorted(split_indices):
                fname, label = saved_entries[idx]
                f.write(f"{fname} {label}\n")
        print(f"  {split_name}: {len(split_indices)} samples")

    # ─── RAPORT STATISTICI ────────────────────────────────────
    print(f"\n{'=' * 60}")
    print("  RAPORT DATASET")
    print(f"{'=' * 60}")
    print(f"  Total imagini acceptate: {stats['accepted']}")
    print(f"  Train: {len(train_idx)} | Val: {len(val_idx)} | Test: {len(test_idx)}")

    print(f"\n  Surse:")
    for src, cnt in source_counts.most_common():
        print(f"    {src}: {cnt}")

    print(f"\n  Lungimi label-uri:")
    for length, cnt in sorted(label_lengths.items()):
        print(f"    {length} caractere: {cnt} ({cnt * 100 / stats['accepted']:.1f}%)")

    print(f"\n  Distribuție caractere (top 20):")
    for char, cnt in char_counts.most_common(20):
        print(f"    '{char}': {cnt}")

    print(f"\n  Charset total: {len(char_counts)} caractere unice")
    all_chars = set(char_counts.keys())
    missing = VALID_CHARS - all_chars
    if missing:
        print(f"  ⚠️  Caractere lipsă din dataset: {sorted(missing)}")
    else:
        print(f"  ✅ Toate caracterele A-Z + 0-9 sunt prezente!")

    print(f"\n{'=' * 60}")
    print("  GATA! Dataset pregătit.")
    print(f"  Imagini: {IMAGES_DIR}")
    print(f"  Split-uri: {OUTPUT_DIR}/{{train,val,test}}.txt")
    print(f"{'=' * 60}")


if __name__ == "__main__":
    main()
