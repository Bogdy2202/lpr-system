"""
ETAPA 1 — Pregătirea dataset-ului OCR din dataset_complet_crop
===============================================================
Citește imaginile din dataset_complet_crop/ (3688 crop-uri etichetate),
extrage label-urile din nume, standardizează la 320×96 grayscale,
și creează split-urile train/val/test.

Format fișiere sursă: LABEL_idx.ext  (ex: B525RRS_1.jpg, AB10SXX_1.jpg)

Utilizare:
    conda run -n lpr python ocr_model/prepare_dataset_colab.py
"""

import os
import cv2
import numpy as np
import random
from collections import Counter

# ─── CONFIGURARE ──────────────────────────────────────────────
SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "dataset_complet_crop"))
OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "dataset")
IMAGES_DIR = os.path.join(OUTPUT_DIR, "images")

TARGET_W, TARGET_H = 320, 96

VALID_CHARS = set("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")

def extract_label(filename):
    """
    Extrage label-ul din numele fișierului.
    Format: LABEL_idx.ext → LABEL
    Ex: B525RRS_1.jpg → B525RRS, AB10SXX_1.jpg → AB10SXX
    """
    name = os.path.splitext(filename)[0]
    parts = name.rsplit("_", 1)
    if len(parts) != 2:
        return None

    label = parts[0].upper()

    if not all(c in VALID_CHARS for c in label):
        return None

    if len(label) < 4 or len(label) > 9:
        return None

    return label


def standardize_image(img):
    """
    Convertește la grayscale 320×96 cu aspect-ratio padding.
    """
    if len(img.shape) == 3:
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    else:
        gray = img

    h, w = gray.shape[:2]
    scale_w = TARGET_W / w
    scale_h = TARGET_H / h
    scale = min(scale_w, scale_h)

    new_w = int(w * scale)
    new_h = int(h * scale)

    interp = cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC
    resized = cv2.resize(gray, (new_w, new_h), interpolation=interp)

    # Padding centrat pe fundal negru
    canvas = np.zeros((TARGET_H, TARGET_W), dtype=np.uint8)
    y_off = (TARGET_H - new_h) // 2
    x_off = (TARGET_W - new_w) // 2
    canvas[y_off:y_off + new_h, x_off:x_off + new_w] = resized

    return canvas


def main():
    print("=" * 60)
    print("  PREGĂTIRE DATASET OCR — din dataset_complet_crop")
    print("=" * 60)

    if not os.path.isdir(SOURCE_DIR):
        print(f"  [!] Director inexistent: {SOURCE_DIR}")
        return

    os.makedirs(IMAGES_DIR, exist_ok=True)

    # Scanare fișiere
    files = sorted([
        f for f in os.listdir(SOURCE_DIR)
        if f.lower().endswith((".jpg", ".jpeg", ".png"))
    ])
    print(f"\n  Fișiere găsite: {len(files)}")

    # Procesare
    entries = []  # [(out_name, label)]
    parse_fail = 0
    label_lengths = Counter()
    char_counts = Counter()
    img_idx = 0

    for idx, fname in enumerate(files):
        label = extract_label(fname)
        if label is None:
            parse_fail += 1
            continue

        img_path = os.path.join(SOURCE_DIR, fname)
        img = cv2.imread(img_path)
        if img is None:
            parse_fail += 1
            continue

        std_img = standardize_image(img)
        out_name = f"img_{img_idx:05d}.png"
        cv2.imwrite(os.path.join(IMAGES_DIR, out_name), std_img)

        entries.append((out_name, label))
        label_lengths[len(label)] += 1
        for c in label:
            char_counts[c] += 1
        img_idx += 1

        if (idx + 1) % 500 == 0:
            print(f"    {idx + 1}/{len(files)} procesate...")

    print(f"\n  ✅ {len(entries)} imagini standardizate → {IMAGES_DIR}")
    if parse_fail:
        print(f"  ⚠️  Parse/citire fail: {parse_fail}")

    # ─── SPLIT TRAIN / VAL / TEST (80/10/10) ──────────────────
    random.seed(42)
    indices = list(range(len(entries)))
    random.shuffle(indices)

    n = len(indices)
    n_train = int(n * 0.80)
    n_val = int(n * 0.10)

    splits = {
        "train.txt": indices[:n_train],
        "val.txt": indices[n_train:n_train + n_val],
        "test.txt": indices[n_train + n_val:],
    }

    for split_name, split_idx in splits.items():
        path = os.path.join(OUTPUT_DIR, split_name)
        with open(path, "w") as f:
            for i in sorted(split_idx):
                fname, label = entries[i]
                f.write(f"{fname} {label}\n")
        print(f"  {split_name}: {len(split_idx)} samples")

    # ─── STATISTICI ───────────────────────────────────────────
    print(f"\n{'=' * 60}")
    print("  RAPORT DATASET")
    print(f"{'=' * 60}")
    print(f"  Total acceptate: {len(entries)}")
    print(f"  Train: {n_train} | Val: {n_val} | Test: {n - n_train - n_val}")

    print(f"\n  Lungimi label-uri:")
    for length, cnt in sorted(label_lengths.items()):
        print(f"    {length} caractere: {cnt} ({cnt * 100 / len(entries):.1f}%)")

    print(f"\n  Distribuție caractere (top 20):")
    for char, cnt in char_counts.most_common(20):
        print(f"    '{char}': {cnt}")

    all_chars = set(char_counts.keys())
    missing = VALID_CHARS - all_chars
    if missing:
        print(f"\n  ⚠️  Caractere lipsă: {sorted(missing)}")
    else:
        print(f"\n  ✅ Toate caracterele A-Z + 0-9 prezente!")

    print(f"\n{'=' * 60}")
    print("  GATA! Rulează apoi augment_dataset_heavy.py")
    print(f"{'=' * 60}")


if __name__ == "__main__":
    main()
