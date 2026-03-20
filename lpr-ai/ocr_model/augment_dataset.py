"""
ETAPA 2 — Augmentare Dataset OCR
=================================
Generează ~12x variante augmentate ale imaginilor din train set,
simulând condițiile reale: blur, iluminare, noise, perspectivă, compresie.

Utilizare:
    conda run -n lpr python ocr_model/augment_dataset.py
"""

import os
import cv2
import numpy as np
import albumentations as A
import random

# ─── CONFIGURARE ──────────────────────────────────────────────
DATASET_DIR = os.path.join(os.path.dirname(__file__), "dataset")
IMAGES_DIR = os.path.join(DATASET_DIR, "images")
TRAIN_FILE = os.path.join(DATASET_DIR, "train.txt")
OUTPUT_FILE = os.path.join(DATASET_DIR, "train_augmented.txt")
AUG_IMAGES_DIR = os.path.join(DATASET_DIR, "images_aug")

AUGMENTATIONS_PER_IMAGE = 12  # ~1961 × 12 ≈ 23.500 + 1961 original = ~25.400
RANDOM_SEED = 42

TARGET_W, TARGET_H = 320, 96


def build_augmentation_pipelines():
    """
    Construiește 6 pipeline-uri de augmentare diferite,
    fiecare simulând un tip diferit de degradare reală.
    """
    pipelines = []

    # 1. Blur ușor + noise
    pipelines.append(A.Compose([
        A.OneOf([
            A.MotionBlur(blur_limit=(3, 7), p=0.7),
            A.GaussianBlur(blur_limit=(3, 7), p=0.7),
            A.MedianBlur(blur_limit=5, p=0.3),
        ], p=0.9),
        A.GaussNoise(std_range=(5/255, 25/255), p=0.5),
    ]))

    # 2. Iluminare agresivă
    pipelines.append(A.Compose([
        A.RandomBrightnessContrast(brightness_limit=0.4, contrast_limit=0.4, p=0.9),
        A.OneOf([
            A.RandomGamma(gamma_limit=(60, 150), p=0.5),
            A.CLAHE(clip_limit=4.0, p=0.5),
        ], p=0.7),
    ]))

    # 3. Perspectivă + rotație (camera realism)
    pipelines.append(A.Compose([
        A.Affine(
            rotate=(-7, 7),
            shear=(-5, 5),
            scale=(0.9, 1.1),
            border_mode=cv2.BORDER_CONSTANT,
            fill=0,
            p=0.9,
        ),
        A.Perspective(scale=(0.02, 0.06), p=0.5),
    ]))

    # 4. Compresie JPEG (simulează stream video)
    pipelines.append(A.Compose([
        A.ImageCompression(quality_range=(30, 80), p=0.9),
        A.Downscale(scale_range=(0.5, 0.8), p=0.5),
    ]))

    # 5. Combinat ușor (cel mai realist)
    pipelines.append(A.Compose([
        A.OneOf([
            A.MotionBlur(blur_limit=(3, 5), p=0.5),
            A.GaussianBlur(blur_limit=(3, 5), p=0.5),
        ], p=0.6),
        A.RandomBrightnessContrast(brightness_limit=0.25, contrast_limit=0.25, p=0.7),
        A.GaussNoise(std_range=(3/255, 15/255), p=0.4),
        A.Affine(
            rotate=(-4, 4),
            scale=(0.95, 1.05),
            border_mode=cv2.BORDER_CONSTANT,
            fill=0,
            p=0.5,
        ),
    ]))

    # 6. Combinat agresiv (worst case)
    pipelines.append(A.Compose([
        A.MotionBlur(blur_limit=(5, 9), p=0.7),
        A.RandomBrightnessContrast(brightness_limit=0.35, contrast_limit=0.35, p=0.8),
        A.GaussNoise(std_range=(10/255, 30/255), p=0.6),
        A.ImageCompression(quality_range=(30, 60), p=0.5),
        A.Affine(
            rotate=(-6, 6),
            shear=(-4, 4),
            scale=(0.85, 1.1),
            border_mode=cv2.BORDER_CONSTANT,
            fill=0,
            p=0.7,
        ),
    ]))

    return pipelines


def main():
    print("=" * 60)
    print("  ETAPA 2 — Augmentare Dataset OCR")
    print("=" * 60)

    random.seed(RANDOM_SEED)
    np.random.seed(RANDOM_SEED)

    os.makedirs(AUG_IMAGES_DIR, exist_ok=True)

    # Citire train set
    if not os.path.exists(TRAIN_FILE):
        print(f"  [!] Fișier inexistent: {TRAIN_FILE}")
        print("  Rulează mai întâi prepare_dataset.py!")
        return

    with open(TRAIN_FILE, "r") as f:
        train_entries = [line.strip().split(" ", 1) for line in f if line.strip()]

    print(f"  Imagini originale train: {len(train_entries)}")
    print(f"  Augmentări per imagine: {AUGMENTATIONS_PER_IMAGE}")
    print(f"  Target augmentat: ~{len(train_entries) * AUGMENTATIONS_PER_IMAGE}")

    pipelines = build_augmentation_pipelines()
    n_pipelines = len(pipelines)

    # Generare augmentări
    aug_entries = []  # [(filename, label)]
    errors = 0
    total_target = len(train_entries) * AUGMENTATIONS_PER_IMAGE

    for entry_idx, (img_name, label) in enumerate(train_entries):
        img_path = os.path.join(IMAGES_DIR, img_name)
        img = cv2.imread(img_path, cv2.IMREAD_GRAYSCALE)
        if img is None:
            errors += 1
            continue

        # Asigurăm dimensiunea corectă
        if img.shape[:2] != (TARGET_H, TARGET_W):
            img = cv2.resize(img, (TARGET_W, TARGET_H))

        for aug_idx in range(AUGMENTATIONS_PER_IMAGE):
            # Selectăm pipeline-ul (round-robin + variație)
            pipeline = pipelines[aug_idx % n_pipelines]

            try:
                # Albumentations lucrează cu imagini HWC
                img_3ch = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
                augmented = pipeline(image=img_3ch)
                aug_img = cv2.cvtColor(augmented["image"], cv2.COLOR_BGR2GRAY)

                # Asigurăm dimensiunea corectă
                if aug_img.shape[:2] != (TARGET_H, TARGET_W):
                    aug_img = cv2.resize(aug_img, (TARGET_W, TARGET_H))

                # Salvare
                aug_name = f"aug_{entry_idx:05d}_{aug_idx:02d}.png"
                aug_path = os.path.join(AUG_IMAGES_DIR, aug_name)
                cv2.imwrite(aug_path, aug_img)

                aug_entries.append((aug_name, label))

            except Exception as e:
                errors += 1

        if (entry_idx + 1) % 200 == 0:
            done = (entry_idx + 1) * AUGMENTATIONS_PER_IMAGE
            print(f"    {done}/{total_target} augmentări generate ({done * 100 // total_target}%)...")

    # Scriere train_augmented.txt (original + augmentat)
    with open(OUTPUT_FILE, "w") as f:
        # Mai întâi originalele
        for img_name, label in train_entries:
            f.write(f"{img_name} {label}\n")
        # Apoi augmentările (cu prefix path relativ)
        for aug_name, label in aug_entries:
            f.write(f"images_aug/{aug_name} {label}\n")

    total = len(train_entries) + len(aug_entries)

    print(f"\n{'=' * 60}")
    print("  RAPORT AUGMENTARE")
    print(f"{'=' * 60}")
    print(f"  Originale train:    {len(train_entries)}")
    print(f"  Augmentate:         {len(aug_entries)}")
    print(f"  Total train final:  {total}")
    print(f"  Erori:              {errors}")
    print(f"\n  Fișier: {OUTPUT_FILE}")
    print(f"  Imagini augmentate: {AUG_IMAGES_DIR}")
    print(f"{'=' * 60}")


if __name__ == "__main__":
    main()
