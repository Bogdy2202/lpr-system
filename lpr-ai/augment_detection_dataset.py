"""
Augmentare Dataset Detecție YOLO cu Imagini Degradate
=====================================================
Generează variante degradate ale imaginilor din train set,
simulând condițiile reale care fac detecția dificilă:
  - blur de mișcare + defocus
  - compresie JPEG extremă + downscale
  - noise de senzor intens
  - distorsiune perspectivă
  - distorsiune optică (barrel/fisheye)
  - ceață / haze
  - low-light + ISO noise
  - chromatic aberration
  - ocluzie parțială (șuruburi, murdărie, etc.)
  - umbre
  - ploaie + murdărie

Formatul label-urilor: YOLO Segmentation (polygon)
  class_id x1 y1 x2 y2 ... xn yn   (coordonate normalizate 0-1)

Degradările la nivel de pixel NU modifică label-urile (se copiază 1:1).
Degradările geometrice (perspectivă, lens distortion) transformă
și coordonatele poligonului folosind albumentations cu KeypointParams.

Utilizare:
    conda run -n lpr python augment_detection_dataset.py
"""

import os
import shutil
import random
import cv2
import numpy as np
import albumentations as A
from pathlib import Path
from tqdm import tqdm
import yaml

# ─── CONFIGURARE ──────────────────────────────────────────────
DATASET_DIR = os.path.join(os.path.dirname(__file__), "romanian-lpr-detection-1")
TRAIN_IMG_DIR = os.path.join(DATASET_DIR, "train", "images")
TRAIN_LBL_DIR = os.path.join(DATASET_DIR, "train", "labels")

OUTPUT_IMG_DIR = os.path.join(DATASET_DIR, "train_degraded", "images")
OUTPUT_LBL_DIR = os.path.join(DATASET_DIR, "train_degraded", "labels")

COMBINED_IMG_DIR = os.path.join(DATASET_DIR, "train_combined", "images")
COMBINED_LBL_DIR = os.path.join(DATASET_DIR, "train_combined", "labels")

RANDOM_SEED = 42


# ═══════════════════════════════════════════════════════════════
#  FUNCȚII DE DEGRADARE CUSTOM (ce nu sunt în albumentations)
# ═══════════════════════════════════════════════════════════════

def apply_chromatic_aberration(image, shift_range=(1, 3)):
    """Deplasare canale RGB — efect comun la camere ieftine."""
    h, w = image.shape[:2]
    shift = random.randint(shift_range[0], shift_range[1])
    result = image.copy()
    # Shift red channel
    M_r = np.float32([[1, 0, shift], [0, 1, 0]])
    result[:, :, 2] = cv2.warpAffine(image[:, :, 2], M_r, (w, h),
                                      borderMode=cv2.BORDER_REFLECT)
    # Shift blue channel
    M_b = np.float32([[1, 0, -shift], [0, 1, 0]])
    result[:, :, 0] = cv2.warpAffine(image[:, :, 0], M_b, (w, h),
                                      borderMode=cv2.BORDER_REFLECT)
    return result


def apply_fog_haze(image, intensity=None):
    """Simulează ceață / haze simplu: blend cu alb."""
    if intensity is None:
        intensity = random.uniform(0.15, 0.45)
    white = np.ones_like(image, dtype=np.float32) * 255.0
    result = image.astype(np.float32) * (1 - intensity) + white * intensity
    return np.clip(result, 0, 255).astype(np.uint8)


def apply_low_light_iso(image):
    """Simulează condiții de noapte: întuneric + noise mare + color shift."""
    # Darkening
    dark_factor = random.uniform(0.2, 0.5)
    result = (image.astype(np.float32) * dark_factor)
    # ISO noise mare
    sigma = random.uniform(15, 40)
    noise = np.random.normal(0, sigma, image.shape).astype(np.float32)
    result = result + noise
    # Slight warm color shift (noapte cu lumină artificială)
    if random.random() > 0.5:
        result[:, :, 2] *= random.uniform(1.05, 1.15)  # red boost
        result[:, :, 1] *= random.uniform(0.95, 1.05)   # green slight
        result[:, :, 0] *= random.uniform(0.85, 0.95)   # blue reduce
    return np.clip(result, 0, 255).astype(np.uint8)


def apply_shadow_occlusion(image, num_shadows=None):
    """Simulează umbre de la copaci, stâlpi, mașini — poligoane întunecate."""
    h, w = image.shape[:2]
    if num_shadows is None:
        num_shadows = random.randint(1, 4)
    result = image.astype(np.float32)
    for _ in range(num_shadows):
        n_pts = random.randint(3, 6)
        pts = np.array([[random.randint(0, w), random.randint(0, h)]
                        for _ in range(n_pts)], dtype=np.int32)
        hull = cv2.convexHull(pts)
        mask = np.zeros((h, w), dtype=np.float32)
        cv2.fillConvexPoly(mask, hull, 1.0)
        # Blur mask edges
        mask = cv2.GaussianBlur(mask, (21, 21), 7)
        dark_factor = random.uniform(0.3, 0.7)
        for c in range(3):
            result[:, :, c] = result[:, :, c] * (1 - mask * (1 - dark_factor))
    return np.clip(result, 0, 255).astype(np.uint8)


def apply_partial_occlusion(image, num_rects=None):
    """Simulează ocluzie parțială: dreptunghiuri/forme care acoperă 5-20% din imagine."""
    h, w = image.shape[:2]
    if num_rects is None:
        num_rects = random.randint(1, 4)
    result = image.copy()
    for _ in range(num_rects):
        # Random rectangle covrând 2-8% din suprafață
        rw = random.randint(w // 15, w // 5)
        rh = random.randint(h // 10, h // 4)
        rx = random.randint(0, w - rw)
        ry = random.randint(0, h - rh)
        # Culoare: gri/negru (șurub metalic, cadru plăcuță, murdărie)
        color = tuple([random.randint(20, 100)] * 3)
        cv2.rectangle(result, (rx, ry), (rx + rw, ry + rh), color, -1)
    return result


def apply_dirt_mud(image):
    """Simulează murdărie / noroi cu blob-uri gaussiene."""
    h, w = image.shape[:2]
    n_blobs = random.randint(3, 10)
    overlay = np.zeros((h, w), dtype=np.float32)
    for _ in range(n_blobs):
        cx = random.randint(0, w)
        cy = random.randint(0, h)
        radius = random.randint(min(h, w) // 20, min(h, w) // 5)
        cv2.circle(overlay, (cx, cy), radius, 1.0, -1)
    overlay = cv2.GaussianBlur(overlay, (0, 0), sigmaX=max(3, min(h, w) // 10))
    overlay = overlay / (overlay.max() + 1e-6)
    intensity = random.uniform(0.2, 0.5)
    # Culoare murdărie: maro
    dirt_color = np.array([50, 80, 60], dtype=np.float32)  # BGR brownish
    result = image.astype(np.float32)
    for c in range(3):
        result[:, :, c] = result[:, :, c] * (1 - overlay * intensity) + \
                          dirt_color[c] * overlay * intensity
    return np.clip(result, 0, 255).astype(np.uint8)


def apply_rain_overlay(image, drop_count=None):
    """Simulează ploaie cu linii semi-transparente."""
    h, w = image.shape[:2]
    if drop_count is None:
        drop_count = random.randint(200, 600)
    rain = np.zeros((h, w), dtype=np.float32)
    streak = random.randint(max(5, h // 30), max(10, h // 10))
    for _ in range(drop_count):
        x = random.randint(0, w - 1)
        y = random.randint(0, h - 1)
        x2 = min(w - 1, x + random.randint(-2, 2))
        y2 = min(h - 1, y + streak + random.randint(-3, 3))
        cv2.line(rain, (x, y), (x2, y2), 1.0, 1)
    rain = cv2.GaussianBlur(rain, (3, 3), 0)
    alpha = random.uniform(0.1, 0.25)
    dark = random.uniform(0.82, 0.92)
    result = image.astype(np.float32) * dark + rain[:, :, None] * 255 * alpha
    return np.clip(result, 0, 255).astype(np.uint8)


# ═══════════════════════════════════════════════════════════════
#  CUSTOM ALBUMENTATIONS TRANSFORM WRAPPERS
# ═══════════════════════════════════════════════════════════════

class ChromaticAberration(A.ImageOnlyTransform):
    def __init__(self, shift_range=(1, 3), p=0.5):
        super().__init__(p=p)
        self.shift_range = shift_range

    def apply(self, img, **params):
        return apply_chromatic_aberration(img, self.shift_range)

class FogHaze(A.ImageOnlyTransform):
    def __init__(self, intensity_range=(0.15, 0.45), p=0.5):
        super().__init__(p=p)
        self.intensity_range = intensity_range

    def apply(self, img, **params):
        intensity = random.uniform(*self.intensity_range)
        return apply_fog_haze(img, intensity)

class LowLightISO(A.ImageOnlyTransform):
    def __init__(self, p=0.5):
        super().__init__(p=p)

    def apply(self, img, **params):
        return apply_low_light_iso(img)

class ShadowOcclusion(A.ImageOnlyTransform):
    def __init__(self, num_shadows_range=(1, 4), p=0.5):
        super().__init__(p=p)
        self.num_shadows_range = num_shadows_range

    def apply(self, img, **params):
        n = random.randint(*self.num_shadows_range)
        return apply_shadow_occlusion(img, n)

class PartialOcclusion(A.ImageOnlyTransform):
    def __init__(self, num_rects_range=(1, 4), p=0.5):
        super().__init__(p=p)
        self.num_rects_range = num_rects_range

    def apply(self, img, **params):
        n = random.randint(*self.num_rects_range)
        return apply_partial_occlusion(img, n)

class DirtMud(A.ImageOnlyTransform):
    def __init__(self, p=0.5):
        super().__init__(p=p)

    def apply(self, img, **params):
        return apply_dirt_mud(img)

class RainOverlay(A.ImageOnlyTransform):
    def __init__(self, p=0.5):
        super().__init__(p=p)

    def apply(self, img, **params):
        return apply_rain_overlay(img)


# ═══════════════════════════════════════════════════════════════
#  PIPELINE-URI DE AUGMENTARE
# ═══════════════════════════════════════════════════════════════

def build_pixel_only_pipelines():
    """
    Pipeline-uri care afectează doar pixelii (NU geometria).
    Label-urile se copiază 1:1.
    """
    pipelines = []

    # 1. Motion blur agresiv + defocus
    pipelines.append(("blur_agresiv", A.Compose([
        A.OneOf([
            A.MotionBlur(blur_limit=(9, 21), p=0.8),
            A.GaussianBlur(blur_limit=(7, 15), sigma_limit=(3, 7), p=0.6),
        ], p=1.0),
        A.GaussNoise(std_range=(5/255, 20/255), p=0.4),
    ])))

    # 2. Compresie JPEG extremă + downscale agresiv
    pipelines.append(("compresie_extrema", A.Compose([
        A.ImageCompression(quality_range=(10, 40), p=1.0),
        A.Downscale(scale_range=(0.25, 0.5), p=0.8),
    ])))

    # 3. Noise intens (sensor noise mare)
    pipelines.append(("noise_intens", A.Compose([
        A.GaussNoise(std_range=(15/255, 40/255), p=1.0),
        A.OneOf([
            A.ISONoise(intensity=(0.3, 0.8), p=0.6),
            A.MultiplicativeNoise(multiplier=(0.7, 1.3), p=0.4),
        ], p=0.7),
    ])))

    # 4. Ceață / haze
    pipelines.append(("ceata_haze", A.Compose([
        FogHaze(intensity_range=(0.2, 0.5), p=1.0),
        A.GaussianBlur(blur_limit=(3, 7), p=0.4),
    ])))

    # 5. Low-light + ISO noise (noapte)
    pipelines.append(("low_light_noapte", A.Compose([
        LowLightISO(p=1.0),
    ])))

    # 6. Chromatic aberration + ușor blur
    pipelines.append(("chromatic_aberration", A.Compose([
        ChromaticAberration(shift_range=(1, 4), p=1.0),
        A.GaussianBlur(blur_limit=(3, 5), p=0.3),
    ])))

    # 7. Shadow occlusion (umbre)
    pipelines.append(("umbre", A.Compose([
        ShadowOcclusion(num_shadows_range=(1, 5), p=1.0),
        A.RandomBrightnessContrast(brightness_limit=(-0.2, 0.1),
                                   contrast_limit=(-0.2, 0.1), p=0.5),
    ])))

    # 8. Ocluzie parțială (cadru, murdărie, șuruburi)
    pipelines.append(("ocluzie_partiala", A.Compose([
        PartialOcclusion(num_rects_range=(1, 4), p=1.0),
    ])))

    # 9. Dirt / mud / ploaie
    pipelines.append(("murdarie_ploaie", A.Compose([
        A.OneOf([
            DirtMud(p=1.0),
            RainOverlay(p=1.0),
        ], p=1.0),
    ])))

    # 10. Combinat realist (cel mai comun)
    pipelines.append(("combinat_realist", A.Compose([
        A.OneOf([
            A.MotionBlur(blur_limit=(5, 11), p=0.6),
            A.GaussianBlur(blur_limit=(3, 7), p=0.4),
        ], p=0.7),
        A.RandomBrightnessContrast(brightness_limit=0.3,
                                   contrast_limit=0.3, p=0.7),
        A.GaussNoise(std_range=(5/255, 20/255), p=0.5),
        A.ImageCompression(quality_range=(25, 60), p=0.5),
    ])))

    # 11. Combinat extrem (worst case)
    pipelines.append(("combinat_extrem", A.Compose([
        A.MotionBlur(blur_limit=(9, 17), p=0.8),
        LowLightISO(p=0.5),
        A.GaussNoise(std_range=(10/255, 30/255), p=0.7),
        A.ImageCompression(quality_range=(10, 35), p=0.7),
        FogHaze(intensity_range=(0.1, 0.25), p=0.3),
        ShadowOcclusion(num_shadows_range=(1, 3), p=0.4),
    ])))

    return pipelines


def build_geometric_pipeline():
    """
    Pipeline geometric: perspectivă + distorsiune lens.
    Necesită transformarea coordonatelor polygon.
    """
    return ("perspectiva_lens", A.Compose([
        A.OneOf([
            A.Perspective(scale=(0.03, 0.10), p=0.8),
            A.Affine(
                rotate=(-10, 10),
                shear=(-8, 8),
                scale=(0.85, 1.1),
                border_mode=cv2.BORDER_CONSTANT,
                fill=0,
                p=0.7,
            ),
        ], p=0.9),
        A.OneOf([
            # Barrel / pincushion distortion (simulează lentile wide)
            A.OpticalDistortion(distort_limit=(-0.3, 0.3), p=0.5),
            A.GridDistortion(num_steps=5, distort_limit=(-0.2, 0.2), p=0.5),
        ], p=0.6),
        # Adaugă și puțin pixel noise pentru realism
        A.GaussNoise(std_range=(3/255, 12/255), p=0.3),
        A.RandomBrightnessContrast(brightness_limit=0.2,
                                   contrast_limit=0.2, p=0.4),
    ], keypoint_params=A.KeypointParams(
        format='xy',
        remove_invisible=False
    )))


# ═══════════════════════════════════════════════════════════════
#  GESTIONARE LABEL-URI YOLO SEGMENTATION
# ═══════════════════════════════════════════════════════════════

def parse_yolo_polygon_label(label_path):
    """Parsează fișier label YOLO segmentation.
    Returnează listă de (class_id, [(x1,y1), (x2,y2), ...])
    Coordonatele sunt normalizate 0-1.
    """
    entries = []
    if not os.path.exists(label_path):
        return entries
    with open(label_path, 'r') as f:
        for line in f:
            parts = line.strip().split()
            if len(parts) < 5:
                continue
            class_id = int(parts[0])
            coords = [float(x) for x in parts[1:]]
            points = [(coords[i], coords[i+1])
                      for i in range(0, len(coords), 2)]
            entries.append((class_id, points))
    return entries


def write_yolo_polygon_label(label_path, entries):
    """Scrie fișier label YOLO segmentation."""
    with open(label_path, 'w') as f:
        for class_id, points in entries:
            coords_str = " ".join(
                f"{x:.6f} {y:.6f}" for x, y in points
            )
            f.write(f"{class_id} {coords_str}\n")


def polygon_to_keypoints(entries, img_w, img_h):
    """Convertește entries poligon în keypoints (pixel coords) pentru albumentations."""
    keypoints = []
    meta = []  # (class_id, start_idx, end_idx)
    idx = 0
    for class_id, points in entries:
        kps = [(x * img_w, y * img_h) for x, y in points]
        keypoints.extend(kps)
        meta.append((class_id, idx, idx + len(kps)))
        idx += len(kps)
    return keypoints, meta


def keypoints_to_entries(keypoints, meta, img_w, img_h):
    """Convertește keypoints înapoi în entries polygon (normalizate)."""
    entries = []
    for class_id, start, end in meta:
        points = []
        for i in range(start, end):
            if i < len(keypoints):
                x, y = keypoints[i]
                # Clip și normalizează
                x = max(0.0, min(1.0, x / img_w))
                y = max(0.0, min(1.0, y / img_h))
                points.append((x, y))
        if len(points) >= 3:  # minim 3 puncte pentru un poligon valid
            entries.append((class_id, points))
    return entries


# ═══════════════════════════════════════════════════════════════
#  MAIN
# ═══════════════════════════════════════════════════════════════

def main():
    print("=" * 65)
    print("  Augmentare Dataset Detecție YOLO — Imagini Degradate")
    print("=" * 65)

    random.seed(RANDOM_SEED)
    np.random.seed(RANDOM_SEED)

    os.makedirs(OUTPUT_IMG_DIR, exist_ok=True)
    os.makedirs(OUTPUT_LBL_DIR, exist_ok=True)

    # Listare fișiere
    img_files = sorted([f for f in os.listdir(TRAIN_IMG_DIR)
                        if f.lower().endswith(('.jpg', '.jpeg', '.png'))])
    print(f"  Imagini originale train: {len(img_files)}")

    # Build pipelines
    pixel_pipelines = build_pixel_only_pipelines()
    geo_pipeline_name, geo_pipeline = build_geometric_pipeline()

    n_pixel = len(pixel_pipelines)
    n_geo = 2  # 2 variante geometrice per imagine
    n_total_per_img = n_pixel + n_geo
    print(f"  Pipeline-uri pixel-only: {n_pixel}")
    print(f"  Variante geometrice:     {n_geo}")
    print(f"  Total per imagine:       {n_total_per_img}")
    print(f"  Total estimat:           ~{len(img_files) * n_total_per_img}")
    print()

    generated = 0
    errors = 0

    for img_idx, img_file in enumerate(tqdm(img_files, desc="  Augmentare")):
        # Citire imagine
        img_path = os.path.join(TRAIN_IMG_DIR, img_file)
        img = cv2.imread(img_path)
        if img is None:
            errors += 1
            continue

        img_h, img_w = img.shape[:2]
        stem = os.path.splitext(img_file)[0]
        ext = os.path.splitext(img_file)[1]

        # Citire label
        lbl_file = stem + ".txt"
        lbl_path = os.path.join(TRAIN_LBL_DIR, lbl_file)
        entries = parse_yolo_polygon_label(lbl_path)

        # ── Pipeline-uri pixel-only (label copiat identic) ──
        for p_idx, (p_name, pipeline) in enumerate(pixel_pipelines):
            try:
                result = pipeline(image=img)
                aug_img = result["image"]

                out_name = f"{stem}_deg_{p_name}{ext}"
                cv2.imwrite(os.path.join(OUTPUT_IMG_DIR, out_name), aug_img)

                # Label identic
                if entries:
                    out_lbl = f"{stem}_deg_{p_name}.txt"
                    shutil.copy2(lbl_path, os.path.join(OUTPUT_LBL_DIR, out_lbl))
                generated += 1
            except Exception as e:
                errors += 1

        # ── Pipeline geometric (label transformat) ──
        for g_idx in range(n_geo):
            try:
                keypoints, meta = polygon_to_keypoints(entries, img_w, img_h)

                result = geo_pipeline(
                    image=img,
                    keypoints=keypoints if keypoints else []
                )
                aug_img = result["image"]
                aug_kps = result.get("keypoints", [])

                out_name = f"{stem}_deg_{geo_pipeline_name}_{g_idx}{ext}"
                cv2.imwrite(os.path.join(OUTPUT_IMG_DIR, out_name), aug_img)

                # Transformare label
                aug_h, aug_w = aug_img.shape[:2]
                if aug_kps and meta:
                    new_entries = keypoints_to_entries(aug_kps, meta, aug_w, aug_h)
                else:
                    new_entries = entries  # fallback: copie identică

                out_lbl = f"{stem}_deg_{geo_pipeline_name}_{g_idx}.txt"
                if new_entries:
                    write_yolo_polygon_label(
                        os.path.join(OUTPUT_LBL_DIR, out_lbl), new_entries
                    )
                generated += 1
            except Exception as e:
                errors += 1

    print()
    print(f"  Generat: {generated} imagini degradate")
    print(f"  Erori:   {errors}")

    # ── Creare director combinat cu symlinks ──
    print()
    print("  Creare train_combined (original + degradat)...")
    os.makedirs(COMBINED_IMG_DIR, exist_ok=True)
    os.makedirs(COMBINED_LBL_DIR, exist_ok=True)

    n_links = 0
    # Symlink originale
    for f in os.listdir(TRAIN_IMG_DIR):
        src = os.path.abspath(os.path.join(TRAIN_IMG_DIR, f))
        dst = os.path.join(COMBINED_IMG_DIR, f)
        if not os.path.exists(dst):
            os.symlink(src, dst)
            n_links += 1
    for f in os.listdir(TRAIN_LBL_DIR):
        if f.endswith('.txt') and not f.endswith('.cache'):
            src = os.path.abspath(os.path.join(TRAIN_LBL_DIR, f))
            dst = os.path.join(COMBINED_LBL_DIR, f)
            if not os.path.exists(dst):
                os.symlink(src, dst)

    # Symlink degradate
    for f in os.listdir(OUTPUT_IMG_DIR):
        src = os.path.abspath(os.path.join(OUTPUT_IMG_DIR, f))
        dst = os.path.join(COMBINED_IMG_DIR, f)
        if not os.path.exists(dst):
            os.symlink(src, dst)
            n_links += 1
    for f in os.listdir(OUTPUT_LBL_DIR):
        if f.endswith('.txt'):
            src = os.path.abspath(os.path.join(OUTPUT_LBL_DIR, f))
            dst = os.path.join(COMBINED_LBL_DIR, f)
            if not os.path.exists(dst):
                os.symlink(src, dst)

    print(f"  Symlinks create: {n_links} imagini în train_combined/")

    # ── Generare data_augmented.yaml ──
    data_yaml_path = os.path.join(DATASET_DIR, "data_augmented.yaml")
    data = {
        'names': ['License_Plate'],
        'nc': 1,
        'train': '../train_combined/images',
        'val': '../valid/images',
        'test': '../test/images',
    }
    with open(data_yaml_path, 'w') as f:
        yaml.dump(data, f, default_flow_style=False)
    print(f"  Scris: {data_yaml_path}")

    # ── Raport final ──
    total_combined = len(os.listdir(COMBINED_IMG_DIR))
    print()
    print("=" * 65)
    print("  RAPORT FINAL")
    print("=" * 65)
    print(f"  Imagini originale:       {len(img_files)}")
    print(f"  Imagini degradate:       {generated}")
    print(f"  Total train combinat:    {total_combined}")
    print(f"  Erori:                   {errors}")
    print(f"  Config YOLO:             {data_yaml_path}")
    print(f"  Director combinat:       {os.path.join(DATASET_DIR, 'train_combined')}")
    print("=" * 65)
    print()
    print("  Pentru antrenare, folosește:")
    print(f"    yolo segment train data={data_yaml_path} model=yolo11n-seg.pt epochs=100")
    print()


if __name__ == "__main__":
    main()
