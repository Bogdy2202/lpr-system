"""
═══════════════════════════════════════════════════════════════
  OCR COLAB — Pipeline complet CRNN pentru plăcuțe românești
═══════════════════════════════════════════════════════════════
  Fișier unic cu totul:
    1. Prepare dataset (din dataset_complet_crop/)
    2. Augmentare HEAVY (29 degradări)
    3. Model CRNN (CNN + BiLSTM + CTC)
    4. Dataset loader (PyTorch)
    5. Training
    6. Evaluare

  UTILIZARE PE COLAB:
    1. Urcă dataset_complet_crop.zip pe Google Drive
    2. Urcă ocr_colab.py pe Google Drive
    3. În Colab: mount Drive, unzip, rulează etapele

  UTILIZARE LOCALĂ:
    conda run -n lpr python ocr_model/ocr_colab.py prepare
    conda run -n lpr python ocr_model/ocr_colab.py augment
    conda run -n lpr python ocr_model/ocr_colab.py train --epochs 50
    conda run -n lpr python ocr_model/ocr_colab.py evaluate
    conda run -n lpr python ocr_model/ocr_colab.py all  # toate etapele
═══════════════════════════════════════════════════════════════
"""

import os
import sys
import cv2
import time
import random
import argparse
import numpy as np
from collections import Counter

import torch
import torch.nn as nn
import torch.optim as optim
from torch.optim.lr_scheduler import ReduceLROnPlateau
from torch.utils.data import Dataset, DataLoader


# ═══════════════════════════════════════════════════════════════
#  CONFIGURARE GLOBALĂ
# ═══════════════════════════════════════════════════════════════

TARGET_W, TARGET_H = 320, 96
VALID_CHARS = set("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
CHARSET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
BLANK_IDX = 0
NUM_CLASSES = len(CHARSET) + 1  # 37 (36 chars + blank CTC)

SINGLE_AUG = 10       # augmentări cu o singură degradare
COMBO_AUG = 10        # augmentări cu lanț de 2-4 degradări
AUGMENTATIONS_PER_IMAGE = SINGLE_AUG + COMBO_AUG  # 20 total
RANDOM_SEED = 42

# Paths — se setează automat în funcție de context (local / Colab)
BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def get_paths(base=None):
    """Returnează dicționar cu toate path-urile necesare."""
    if base is None:
        base = BASE_DIR
    return {
        "source": os.path.join(base, "dataset_complet_crop"),
        "dataset": os.path.join(base, "dataset"),
        "images": os.path.join(base, "dataset", "images"),
        "images_aug": os.path.join(base, "dataset", "images_aug"),
        "train_txt": os.path.join(base, "dataset", "train.txt"),
        "val_txt": os.path.join(base, "dataset", "val.txt"),
        "test_txt": os.path.join(base, "dataset", "test.txt"),
        "train_aug_txt": os.path.join(base, "dataset", "train_augmented.txt"),
        "checkpoints": os.path.join(base, "checkpoints"),
    }


# ═══════════════════════════════════════════════════════════════
#  ETAPA 1 — PREPARE DATASET
# ═══════════════════════════════════════════════════════════════

def extract_label(filename):
    """LABEL_idx.ext → LABEL  (ex: B525RRS_1.jpg → B525RRS)"""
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
    """Grayscale 320×96 cu aspect-ratio padding."""
    if len(img.shape) == 3:
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    else:
        gray = img
    h, w = gray.shape[:2]
    scale = min(TARGET_W / w, TARGET_H / h)
    new_w, new_h = int(w * scale), int(h * scale)
    interp = cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC
    resized = cv2.resize(gray, (new_w, new_h), interpolation=interp)
    canvas = np.zeros((TARGET_H, TARGET_W), dtype=np.uint8)
    y_off = (TARGET_H - new_h) // 2
    x_off = (TARGET_W - new_w) // 2
    canvas[y_off:y_off + new_h, x_off:x_off + new_w] = resized
    return canvas


def run_prepare(paths):
    """Etapa 1: citire din dataset_complet_crop → standardizare → split."""
    print("=" * 60)
    print("  ETAPA 1 — PREPARE DATASET")
    print("=" * 60)

    source = paths["source"]
    if not os.path.isdir(source):
        print(f"  [!] Director inexistent: {source}")
        return False

    os.makedirs(paths["images"], exist_ok=True)

    files = sorted([f for f in os.listdir(source) if f.lower().endswith((".jpg", ".jpeg", ".png"))])
    print(f"  Fișiere găsite: {len(files)}")

    entries = []
    parse_fail = 0
    label_lengths = Counter()
    char_counts = Counter()
    img_idx = 0

    for idx, fname in enumerate(files):
        label = extract_label(fname)
        if label is None:
            parse_fail += 1
            continue
        img = cv2.imread(os.path.join(source, fname))
        if img is None:
            parse_fail += 1
            continue
        std_img = standardize_image(img)
        out_name = f"img_{img_idx:05d}.png"
        cv2.imwrite(os.path.join(paths["images"], out_name), std_img)
        entries.append((out_name, label))
        label_lengths[len(label)] += 1
        for c in label:
            char_counts[c] += 1
        img_idx += 1
        if (idx + 1) % 500 == 0:
            print(f"    {idx + 1}/{len(files)} procesate...")

    print(f"\n  ✅ {len(entries)} imagini → {paths['images']}")
    if parse_fail:
        print(f"  ⚠️  Skip: {parse_fail}")

    # Split 80/10/10
    random.seed(RANDOM_SEED)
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
    for name, idxs in splits.items():
        path = os.path.join(paths["dataset"], name)
        with open(path, "w") as f:
            for i in sorted(idxs):
                f.write(f"{entries[i][0]} {entries[i][1]}\n")
        print(f"  {name}: {len(idxs)}")

    print(f"\n  Lungimi: {dict(sorted(label_lengths.items()))}")
    missing = VALID_CHARS - set(char_counts.keys())
    if missing:
        print(f"  ⚠️  Caractere lipsă: {sorted(missing)}")
    else:
        print("  ✅ Toate A-Z + 0-9 prezente!")
    return True


# ═══════════════════════════════════════════════════════════════
#  ETAPA 2 — AUGMENTARE HEAVY (29 degradări)
# ═══════════════════════════════════════════════════════════════

def u8(x):
    return np.clip(x, 0, 255).astype(np.uint8)

def to_rgb(gray):
    return cv2.cvtColor(gray, cv2.COLOR_GRAY2RGB)

def to_gray(rgb):
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)

# ── A. Video Stream ──

def degrade_downscale_compress(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    scale = random.uniform(0.3, 0.6)
    small = cv2.resize(rgb, (max(4, int(w * scale)), max(4, int(h * scale))), interpolation=cv2.INTER_AREA)
    back = cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR)
    q1, q2 = random.randint(30, 60), random.randint(20, 50)
    bgr = cv2.cvtColor(back, cv2.COLOR_RGB2BGR)
    _, enc = cv2.imencode('.jpg', bgr, [int(cv2.IMWRITE_JPEG_QUALITY), q1])
    dec = cv2.imdecode(enc, cv2.IMREAD_COLOR)
    _, enc2 = cv2.imencode('.jpg', dec, [int(cv2.IMWRITE_JPEG_QUALITY), q2])
    dec2 = cv2.imdecode(enc2, cv2.IMREAD_GRAYSCALE)
    return cv2.resize(dec2, (TARGET_W, TARGET_H)) if dec2.shape[:2] != (TARGET_H, TARGET_W) else dec2

def degrade_motion_blur(img):
    ks = random.choice([7, 9, 11, 13, 15])
    angle = random.uniform(-15, 15)
    kernel = np.zeros((ks, ks), dtype=np.float32)
    kernel[ks // 2, :] = 1.0
    center = (ks / 2 - 0.5, ks / 2 - 0.5)
    rot = cv2.getRotationMatrix2D(center, angle, 1.0)
    kernel = cv2.warpAffine(kernel, rot, (ks, ks))
    s = kernel.sum()
    if s > 0: kernel /= s
    return cv2.filter2D(img, -1, kernel)

def degrade_sensor_noise(img):
    sigma = random.uniform(10, 35)
    return u8(img.astype(np.float32) + np.random.normal(0, sigma, img.shape))

# ── B. Lighting ──

def degrade_harsh_sunlight(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    intensity = random.uniform(0.35, 0.65)
    bx, by = random.uniform(0.3, 0.9), random.uniform(0.1, 0.5)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.sqrt((xx - w * bx)**2 + (yy - h * by)**2)
    dist /= dist.max() + 1e-6
    glare = cv2.GaussianBlur(np.clip(1.0 - dist, 0, 1), (0, 0), sigmaX=w*0.08, sigmaY=h*0.08)[..., None]
    return to_gray(u8(rgb.astype(np.float32) + 255.0 * glare * intensity))

def degrade_red_light_cast(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    strength = random.uniform(0.4, 0.8)
    t = rgb.astype(np.float32)
    t[..., 0] *= 1.0 + strength
    t[..., 1] *= 1.0 - strength * 0.52
    t[..., 2] *= 1.0 - strength * 0.72
    t *= random.uniform(0.7, 0.9)
    t = u8(t)
    kx = cv2.getGaussianKernel(w, w * 0.42)
    ky = cv2.getGaussianKernel(h, h * 0.42)
    mask = (ky @ kx.T); mask = mask / mask.max(); mask = 0.7 + 0.3 * mask
    return to_gray(u8(t.astype(np.float32) * mask[..., None]))

def degrade_rain(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV).astype(np.float32)
    hsv[..., 1] *= 0.9
    hsv[..., 2] = np.power(hsv[..., 2] / 255.0, random.uniform(1.1, 1.3)) * 255.0
    wet = cv2.cvtColor(u8(hsv), cv2.COLOR_HSV2RGB)
    rain_mask = np.zeros((h, w), dtype=np.float32)
    for _ in range(random.randint(300, 700)):
        x, y = np.random.randint(0, w), np.random.randint(0, h)
        y2 = min(h-1, y + random.randint(10, 22))
        cv2.line(rain_mask, (x, y), (min(w-1, x + np.random.randint(-2, 3)), y2), 1.0, 1)
    rain_mask = cv2.GaussianBlur(rain_mask, (3, 3), 0)
    dark = wet.astype(np.float32) * random.uniform(0.8, 0.92)
    return to_gray(u8(dark + rain_mask[..., None] * 255 * random.uniform(0.12, 0.25)))

# ── C. Optical ──

def degrade_perspective(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    angle = random.uniform(6, 18) * random.choice([-1, 1])
    shift = int(abs(angle) * min(h, w) / 45)
    src = np.float32([[0,0],[w,0],[w,h],[0,h]])
    if angle > 0:
        dst = np.float32([[shift, shift//2],[w-shift//3,0],[w,h],[0,h-shift//2]])
    else:
        dst = np.float32([[0,0],[w-shift, shift//2],[w-shift//3,h-shift//2],[shift//3,h]])
    M = cv2.getPerspectiveTransform(src, dst)
    return to_gray(cv2.warpPerspective(rgb, M, (w, h), borderMode=cv2.BORDER_REPLICATE))

def degrade_lens_distortion(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    k1 = random.uniform(-0.5, -0.15)
    fx = fy = max(w, h)
    cam = np.array([[fx,0,w/2],[0,fy,h/2],[0,0,1]], dtype=np.float64)
    dist = np.array([k1, k1*0.3, 0, 0], dtype=np.float64)
    ncam, _ = cv2.getOptimalNewCameraMatrix(cam, dist, (w,h), 0.5)
    return to_gray(cv2.undistort(rgb, cam, dist, None, ncam))

def degrade_defocus(img):
    sigma = random.uniform(3, 8)
    k = int(sigma * 4) | 1
    return cv2.GaussianBlur(img, (k, k), sigmaX=sigma, sigmaY=sigma)

def degrade_chromatic_aberration(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    shift = random.randint(2, 5)
    result = rgb.copy()
    result[:,:,0] = cv2.warpAffine(rgb[:,:,0], np.float32([[1,0,shift],[0,1,shift*0.3]]), (w,h), borderMode=cv2.BORDER_REFLECT)
    result[:,:,2] = cv2.warpAffine(rgb[:,:,2], np.float32([[1,0,-shift],[0,1,-shift*0.3]]), (w,h), borderMode=cv2.BORDER_REFLECT)
    return to_gray(result)

# ── D. Obstructions ──

def degrade_partial_occlusion(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    result = rgb.copy()
    for _ in range(random.randint(1, 4)):
        rw, rh = random.randint(w//15, w//5), random.randint(h//10, h//3)
        rx, ry = random.randint(0, max(1,w-rw)), random.randint(0, max(1,h-rh))
        cv2.rectangle(result, (rx,ry), (rx+rw,ry+rh), tuple([random.randint(10,120)]*3), -1)
    return to_gray(result)

def degrade_dirt_mud(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    overlay = np.zeros((h, w), dtype=np.float32)
    for _ in range(random.randint(4, 15)):
        r = random.randint(max(3, min(h,w)//20), max(5, min(h,w)//4))
        cv2.circle(overlay, (random.randint(0,w), random.randint(0,h)), r, 1.0, -1)
    overlay = cv2.GaussianBlur(overlay, (0,0), sigmaX=max(3, min(h,w)//10))
    overlay /= (overlay.max() + 1e-6)
    intensity = random.uniform(0.3, 0.6)
    dirt = np.array([60, 80, 50], dtype=np.float32)
    result = rgb.astype(np.float32)
    for c in range(3):
        result[:,:,c] = result[:,:,c] * (1-overlay*intensity) + dirt[c]*overlay*intensity
    return to_gray(u8(result))

def degrade_shadow(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    result = rgb.astype(np.float32)
    for _ in range(random.randint(1, 4)):
        pts = np.array([[random.randint(0,w), random.randint(0,h)] for _ in range(random.randint(3,6))], dtype=np.int32)
        mask = np.zeros((h,w), dtype=np.float32)
        cv2.fillConvexPoly(mask, cv2.convexHull(pts), 1.0)
        mask = cv2.GaussianBlur(mask, (21,21), 7)
        darkness = random.uniform(0.35, 0.65)
        for c in range(3): result[:,:,c] *= (1 - mask * darkness)
    return to_gray(u8(result))

# ── E. Environmental ──

def degrade_fog_haze(img):
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    intensity = random.uniform(0.2, 0.5)
    grad = np.tile(np.linspace(0.3, 1.0, h).reshape(-1, 1), (1, w))
    fog = grad[:, :, None] * 255 * intensity
    result = rgb.astype(np.float32) * (1 - intensity * grad[:, :, None]) + fog
    return to_gray(u8(result))

def degrade_low_light_iso(img):
    rgb = to_rgb(img)
    darkness = random.uniform(0.15, 0.35)
    result = rgb.astype(np.float32) * darkness
    result += np.random.normal(0, random.uniform(15, 35), rgb.shape)
    result[:,:,0] *= random.uniform(1.0, 1.2)
    result[:,:,2] *= random.uniform(0.75, 0.95)
    return to_gray(u8(result))

# ── F. Distance ──

def degrade_distance(img):
    h, w = img.shape[:2]
    scale = random.uniform(0.08, 0.25)
    small = cv2.resize(img, (max(4, int(w*scale)), max(4, int(h*scale))), interpolation=cv2.INTER_AREA)
    result = cv2.GaussianBlur(cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR), (3,3), 1.0)
    return u8(result.astype(np.float32) + np.random.normal(0, 5, result.shape))

# ── G. Classic ──

def degrade_brightness_contrast(img):
    return u8(img.astype(np.float32) * random.uniform(0.5, 1.8) + random.uniform(-60, 60))

def degrade_gamma(img):
    gamma = random.uniform(0.3, 2.5)
    table = np.array([((i/255.0)**gamma)*255 for i in range(256)]).astype(np.uint8)
    return cv2.LUT(img, table)

def degrade_affine(img):
    h, w = img.shape[:2]
    angle, scale = random.uniform(-8, 8), random.uniform(0.85, 1.15)
    M = cv2.getRotationMatrix2D((w//2, h//2), angle, scale)
    M[0, 1] += random.uniform(-0.06, 0.06)
    return cv2.warpAffine(img, M, (w, h), borderMode=cv2.BORDER_CONSTANT, borderValue=0)

def degrade_jpeg_compress(img):
    quality = random.randint(10, 45)
    _, enc = cv2.imencode('.jpg', img, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    return cv2.imdecode(enc, cv2.IMREAD_GRAYSCALE)

def degrade_salt_pepper(img):
    result = img.copy()
    amount = random.uniform(0.02, 0.08)
    n_salt = int(amount * img.size)
    coords = [np.random.randint(0, i, n_salt) for i in img.shape]
    result[coords[0], coords[1]] = 255
    coords = [np.random.randint(0, i, n_salt) for i in img.shape]
    result[coords[0], coords[1]] = 0
    return result

def degrade_erosion_dilation(img):
    k = random.randint(2, 4)
    kernel = np.ones((k, k), np.uint8)
    return cv2.erode(img, kernel, 1) if random.random() > 0.5 else cv2.dilate(img, kernel, 1)

# ── H. Combos Extreme ──

def combo_night_rain_blur(img):
    result = to_rgb(degrade_low_light_iso(img))
    h, w = result.shape[:2]
    rain_mask = np.zeros((h, w), dtype=np.float32)
    for _ in range(random.randint(400, 600)):
        x, y = np.random.randint(0, w), np.random.randint(0, h)
        cv2.line(rain_mask, (x, y), (x+random.randint(-1,1), min(h-1, y+random.randint(8,20))), 1.0, 1)
    rain_mask = cv2.GaussianBlur(rain_mask, (3,3), 0)
    result = u8(result.astype(np.float32)*0.9 + rain_mask[...,None]*255*0.15)
    return cv2.GaussianBlur(to_gray(result), (5,5), 2)

def combo_fog_perspective_noise(img):
    return degrade_sensor_noise(degrade_perspective(degrade_fog_haze(img)))

def combo_distance_compress_ca(img):
    return degrade_jpeg_compress(degrade_chromatic_aberration(degrade_distance(img)))

def combo_dirt_shadow_defocus(img):
    return degrade_defocus(degrade_shadow(degrade_dirt_mud(img)))

def combo_lens_red_motion(img):
    return degrade_motion_blur(degrade_red_light_cast(degrade_lens_distortion(img)))

def combo_full_extreme(img):
    x = degrade_perspective(img)
    x = degrade_fog_haze(x)
    x = degrade_partial_occlusion(x)
    x = degrade_motion_blur(x)
    x = degrade_sensor_noise(x)
    return u8(x.astype(np.float32) * random.uniform(0.4, 0.6))

def combo_sun_occlusion_jpeg(img):
    return degrade_jpeg_compress(degrade_partial_occlusion(degrade_harsh_sunlight(img)))


SINGLE_DEGRADATIONS = [
    degrade_downscale_compress, degrade_motion_blur, degrade_sensor_noise,
    degrade_harsh_sunlight, degrade_red_light_cast, degrade_rain,
    degrade_perspective, degrade_lens_distortion, degrade_defocus, degrade_chromatic_aberration,
    degrade_partial_occlusion, degrade_dirt_mud, degrade_shadow,
    degrade_fog_haze, degrade_low_light_iso,
    degrade_distance,
    degrade_brightness_contrast, degrade_gamma, degrade_affine, degrade_jpeg_compress,
    degrade_salt_pepper, degrade_erosion_dilation,
]


def apply_degradation(img, deg_func):
    result = deg_func(img.copy())
    if len(result.shape) == 3:
        result = cv2.cvtColor(result, cv2.COLOR_BGR2GRAY) if result.shape[2] == 3 else result[:,:,0]
    if result.shape[:2] != (TARGET_H, TARGET_W):
        result = cv2.resize(result, (TARGET_W, TARGET_H))
    return result


def run_augment(paths):
    """Etapa 2: augmentare heavy cu 29 degradări."""
    print("\n" + "=" * 60)
    print("  ETAPA 2 — AUGMENTARE HEAVY (29 degradări)")
    print("=" * 60)

    random.seed(RANDOM_SEED)
    np.random.seed(RANDOM_SEED)
    os.makedirs(paths["images_aug"], exist_ok=True)

    if not os.path.exists(paths["train_txt"]):
        print(f"  [!] Nu există {paths['train_txt']}. Rulează prepare mai întâi!")
        return False

    with open(paths["train_txt"], "r") as f:
        train_entries = [line.strip().split(" ", 1) for line in f if line.strip()]

    n_single = len(SINGLE_DEGRADATIONS)
    print(f"  Imagini train: {len(train_entries)}")
    print(f"  Degradări disponibile: {n_single}")
    print(f"  Aug/imagine: {AUGMENTATIONS_PER_IMAGE} ({SINGLE_AUG} single + {COMBO_AUG} combo)")
    print(f"  Target: ~{len(train_entries) * AUGMENTATIONS_PER_IMAGE:,} augmentate\n")

    aug_entries = []
    errors = 0
    total = len(train_entries) * AUGMENTATIONS_PER_IMAGE

    for ei, (img_name, label) in enumerate(train_entries):
        img = cv2.imread(os.path.join(paths["images"], img_name), cv2.IMREAD_GRAYSCALE)
        if img is None:
            errors += 1
            continue
        if img.shape[:2] != (TARGET_H, TARGET_W):
            img = cv2.resize(img, (TARGET_W, TARGET_H))

        # 10 single random (fără repetiție) + 10 combo random (lanț 2-4)
        single_picks = random.sample(SINGLE_DEGRADATIONS, SINGLE_AUG)
        for ai in range(AUGMENTATIONS_PER_IMAGE):
            try:
                if ai < SINGLE_AUG:
                    aug_img = apply_degradation(img, single_picks[ai])
                else:
                    n_chain = random.randint(2, 4)
                    chain = random.sample(SINGLE_DEGRADATIONS, n_chain)
                    result = img.copy()
                    for deg_func in chain:
                        result = apply_degradation(result, deg_func)
                    aug_img = result
                aug_name = f"aug_{ei:05d}_{ai:02d}.png"
                cv2.imwrite(os.path.join(paths["images_aug"], aug_name), aug_img)
                aug_entries.append((aug_name, label))
            except Exception:
                errors += 1

        if (ei + 1) % 200 == 0:
            done = (ei + 1) * AUGMENTATIONS_PER_IMAGE
            print(f"    {done:,}/{total:,} ({done*100//total}%)...")

    with open(paths["train_aug_txt"], "w") as f:
        for img_name, label in train_entries:
            f.write(f"{img_name} {label}\n")
        for aug_name, label in aug_entries:
            f.write(f"images_aug/{aug_name} {label}\n")

    print(f"\n  ✅ Originale: {len(train_entries):,}")
    print(f"  ✅ Augmentate: {len(aug_entries):,}")
    print(f"  ✅ Total train: {len(train_entries) + len(aug_entries):,}")
    print(f"  Erori: {errors}")
    return True


# ═══════════════════════════════════════════════════════════════
#  MODEL CRNN (CNN + BiLSTM + CTC)
# ═══════════════════════════════════════════════════════════════

class BidirectionalLSTM(nn.Module):
    def __init__(self, input_size, hidden_size, output_size):
        super().__init__()
        self.rnn = nn.LSTM(input_size, hidden_size, bidirectional=True, batch_first=False)
        self.linear = nn.Linear(hidden_size * 2, output_size)

    def forward(self, x):
        recurrent, _ = self.rnn(x)
        T, B, H = recurrent.size()
        return self.linear(recurrent.view(T * B, H)).view(T, B, -1)


class CRNN(nn.Module):
    """
    Input:  (B, 1, 96, 320) grayscale
    Output: (T=80, B, 37)   log-probs per timestep
    Full version (~10M params) — arhitectură VGG-like completă
    """
    def __init__(self, num_classes=NUM_CLASSES, input_channels=1):
        super().__init__()
        self.cnn = nn.Sequential(
            # Block 1: 96×320 → 48×160
            nn.Conv2d(input_channels, 64, 3, padding=1), nn.BatchNorm2d(64), nn.ReLU(True), nn.MaxPool2d(2, 2),
            # Block 2: 48×160 → 24×80
            nn.Conv2d(64, 128, 3, padding=1), nn.BatchNorm2d(128), nn.ReLU(True), nn.MaxPool2d(2, 2),
            # Block 3: 24×80 → 12×80
            nn.Conv2d(128, 256, 3, padding=1), nn.BatchNorm2d(256), nn.ReLU(True),
            nn.Conv2d(256, 256, 3, padding=1), nn.BatchNorm2d(256), nn.ReLU(True),
            nn.MaxPool2d((2, 1), (2, 1)),
            # Block 4: 12×80 → 6×80
            nn.Conv2d(256, 512, 3, padding=1), nn.BatchNorm2d(512), nn.ReLU(True),
            nn.Conv2d(512, 512, 3, padding=1), nn.BatchNorm2d(512), nn.ReLU(True),
            nn.MaxPool2d((2, 1), (2, 1)),
            nn.Dropout2d(0.25),
            # Block 5: 6×80 → 2×80
            nn.Conv2d(512, 512, 3, padding=1), nn.BatchNorm2d(512), nn.ReLU(True),
            nn.MaxPool2d((3, 1), (3, 1)),
            nn.Dropout2d(0.25),
            # Block 6: 2×80 → 1×80
            nn.Conv2d(512, 512, (2, 1)), nn.BatchNorm2d(512), nn.ReLU(True),
        )
        self.cnn_dropout = nn.Dropout(0.3)
        self.rnn = nn.Sequential(
            BidirectionalLSTM(512, 256, 256),
            BidirectionalLSTM(256, 256, num_classes),
        )
        self._init_weights()

    def _init_weights(self):
        for m in self.modules():
            if isinstance(m, nn.Conv2d):
                nn.init.kaiming_normal_(m.weight, mode='fan_out', nonlinearity='relu')
                if m.bias is not None:
                    nn.init.zeros_(m.bias)
            elif isinstance(m, nn.BatchNorm2d):
                nn.init.ones_(m.weight)
                nn.init.zeros_(m.bias)
            elif isinstance(m, nn.Linear):
                nn.init.xavier_normal_(m.weight)
                if m.bias is not None:
                    nn.init.zeros_(m.bias)
            elif isinstance(m, nn.LSTM):
                for name, param in m.named_parameters():
                    if 'weight_ih' in name:
                        nn.init.xavier_uniform_(param.data)
                    elif 'weight_hh' in name:
                        nn.init.orthogonal_(param.data)
                    elif 'bias' in name:
                        nn.init.zeros_(param.data)
                        # Forget gate bias = 1 pentru gradient flow mai bun
                        n = param.size(0)
                        param.data[n // 4:n // 2].fill_(1.0)

    def forward(self, x):
        conv = self.cnn(x)          # (B, 512, 1, 80)
        conv = conv.squeeze(2)       # (B, 512, 80)
        conv = conv.permute(2, 0, 1) # (80, B, 512)
        conv = self.cnn_dropout(conv)
        return self.rnn(conv)        # (80, B, num_classes)


def encode_label(text):
    return [CHARSET.index(c) + 1 for c in text if c in CHARSET]

def decode_prediction(indices):
    chars = []
    prev = BLANK_IDX
    for idx in indices:
        if idx != BLANK_IDX and idx != prev:
            if 0 < idx <= len(CHARSET):
                chars.append(CHARSET[idx - 1])
        prev = idx
    return "".join(chars)

def decode_batch(log_probs):
    _, max_idx = log_probs.max(2)
    return [decode_prediction(seq.cpu().numpy()) for seq in max_idx.permute(1, 0)]


# ═══════════════════════════════════════════════════════════════
#  DATASET LOADER
# ═══════════════════════════════════════════════════════════════

class PlateDataset(Dataset):
    def __init__(self, labels_file, images_dir=None):
        self.base_dir = os.path.dirname(labels_file)
        self.images_dir = images_dir or os.path.join(self.base_dir, "images")
        self.entries = []
        with open(labels_file, "r") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                parts = line.split(" ", 1)
                if len(parts) != 2:
                    continue
                img_name, label = parts
                if all(c in CHARSET for c in label) and len(label) >= 4:
                    self.entries.append((img_name, label))
        print(f"  [{os.path.basename(labels_file)}] {len(self.entries)} samples")

    def __len__(self):
        return len(self.entries)

    def __getitem__(self, idx):
        img_name, label = self.entries[idx]
        if img_name.startswith("../") or img_name.startswith("images_aug/"):
            img_path = os.path.join(self.base_dir, img_name)
        else:
            img_path = os.path.join(self.images_dir, img_name)

        img = cv2.imread(img_path, cv2.IMREAD_GRAYSCALE)
        if img is None:
            img = np.zeros((TARGET_H, TARGET_W), dtype=np.uint8)
            label = CHARSET[0] * 4

        if img.shape[:2] != (TARGET_H, TARGET_W):
            img = cv2.resize(img, (TARGET_W, TARGET_H))

        img_tensor = torch.FloatTensor(img.astype(np.float32) / 255.0).unsqueeze(0)
        label_tensor = torch.IntTensor(encode_label(label))
        return img_tensor, label_tensor, len(label_tensor), label


def collate_fn(batch):
    images, labels, lengths, raw = zip(*batch)
    return torch.stack(images, 0), torch.cat(labels, 0), torch.IntTensor(lengths), raw


def get_dataloaders(paths, batch_size=32, num_workers=2, use_augmented=True):
    train_file = paths["train_aug_txt"] if use_augmented and os.path.exists(paths["train_aug_txt"]) else paths["train_txt"]
    if use_augmented and not os.path.exists(paths["train_aug_txt"]):
        print("  [!] train_augmented.txt nu există, folosesc train.txt")

    print("  Încărcare date...")
    train_set = PlateDataset(train_file)
    val_set = PlateDataset(paths["val_txt"])
    test_set = PlateDataset(paths["test_txt"])

    use_cuda = torch.cuda.is_available()
    kw = dict(collate_fn=collate_fn, pin_memory=use_cuda, persistent_workers=num_workers > 0)
    train_loader = DataLoader(train_set, batch_size=batch_size, shuffle=True, num_workers=num_workers, drop_last=True, **kw)
    val_loader = DataLoader(val_set, batch_size=batch_size, shuffle=False, num_workers=num_workers, **kw)
    test_loader = DataLoader(test_set, batch_size=batch_size, shuffle=False, num_workers=num_workers, **kw)
    return train_loader, val_loader, test_loader


# ═══════════════════════════════════════════════════════════════
#  ETAPA 3 — TRAINING
# ═══════════════════════════════════════════════════════════════

def compute_metrics(preds, targets):
    correct_plates = sum(1 for p, t in zip(preds, targets) if p == t)
    total_chars = correct_chars = 0
    for p, t in zip(preds, targets):
        for i in range(max(len(p), len(t))):
            total_chars += 1
            if i < len(p) and i < len(t) and p[i] == t[i]:
                correct_chars += 1
    return correct_chars / max(total_chars, 1) * 100, correct_plates / max(len(preds), 1) * 100


def train_one_epoch(model, loader, criterion, optimizer, device):
    model.train()
    total_loss, n = 0, 0
    all_preds, all_targets = [], []
    for images, labels, lengths, raw in loader:
        images, labels, lengths = images.to(device), labels.to(device), lengths.to(device)
        log_probs = nn.functional.log_softmax(model(images), dim=2)
        T, B, C = log_probs.shape
        loss = criterion(log_probs, labels, torch.IntTensor([T]*B).to(device), lengths)
        optimizer.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=5.0)
        optimizer.step()
        total_loss += loss.item(); n += 1
        all_preds.extend(decode_batch(log_probs.detach()))
        all_targets.extend(raw)
    char_acc, plate_acc = compute_metrics(all_preds, all_targets)
    return total_loss / max(n, 1), char_acc, plate_acc


def validate(model, loader, criterion, device):
    model.eval()
    total_loss, n = 0, 0
    all_preds, all_targets = [], []
    with torch.no_grad():
        for images, labels, lengths, raw in loader:
            images, labels, lengths = images.to(device), labels.to(device), lengths.to(device)
            log_probs = nn.functional.log_softmax(model(images), dim=2)
            T, B, C = log_probs.shape
            loss = criterion(log_probs, labels, torch.IntTensor([T]*B).to(device), lengths)
            total_loss += loss.item(); n += 1
            all_preds.extend(decode_batch(log_probs))
            all_targets.extend(raw)
    char_acc, plate_acc = compute_metrics(all_preds, all_targets)
    return total_loss / max(n, 1), char_acc, plate_acc


def run_train(paths, epochs=50, batch_size=32, lr=1.0, patience=10, use_augmented=True, num_workers=4, resume=None, warmup_epochs=0):
    """Etapa 3: antrenare CRNN cu curriculum learning opțional."""
    print("\n" + "=" * 60)
    print("  ETAPA 3 — TRAINING CRNN")
    print("=" * 60)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"  Device: {device}")
    if device.type == "cuda":
        print(f"  GPU: {torch.cuda.get_device_name(0)}")
        print(f"  VRAM: {torch.cuda.get_device_properties(0).total_mem / 1e9:.1f} GB" if hasattr(torch.cuda.get_device_properties(0), 'total_mem') else "")

    # Curriculum learning: warmup pe date curate, apoi augmented
    if use_augmented and warmup_epochs > 0:
        print(f"  Curriculum learning: {warmup_epochs} ep clean + {epochs - warmup_epochs} ep augmented")
    print(f"  Epochs: {epochs} | Batch: {batch_size} | LR: {lr} | Augmented: {use_augmented}\n")

    # Încarcă dataloaders pentru faza inițială
    if use_augmented and warmup_epochs > 0:
        print("  📚 Faza 1: Încărcare date CURATE (warmup)...")
        train_loader, val_loader, test_loader = get_dataloaders(paths, batch_size, num_workers, use_augmented=False)
    else:
        train_loader, val_loader, test_loader = get_dataloaders(paths, batch_size, num_workers, use_augmented)

    model = CRNN(NUM_CLASSES).to(device)
    print(f"\n  Model: {sum(p.numel() for p in model.parameters()):,} parametri")

    criterion = nn.CTCLoss(blank=0, zero_infinity=True)
    optimizer = optim.Adadelta(model.parameters(), lr=lr, rho=0.9, weight_decay=1e-5)
    scheduler = ReduceLROnPlateau(optimizer, mode="min", factor=0.5, patience=5)

    ckpt_dir = paths["checkpoints"]
    os.makedirs(ckpt_dir, exist_ok=True)

    start_epoch = 0
    best_val_loss = float("inf")
    best_plate_acc = 0

    if resume and os.path.exists(resume):
        ckpt = torch.load(resume, map_location=device)
        model.load_state_dict(ckpt["model_state_dict"])
        start_epoch = ckpt.get("epoch", 0)
        best_val_loss = ckpt.get("best_val_loss", float("inf"))
        print(f"  Resumed epoch {start_epoch}, best val loss {best_val_loss:.4f}")

    no_improve = 0
    phase_switched = False
    header = f"  {'Ep':>4} | {'TrLoss':>8} | {'VLoss':>8} | {'TrChar%':>7} | {'VChar%':>7} | {'TrPlate%':>8} | {'VPlate%':>8} | {'LR':>8} | {'T':>5}"
    print(f"\n{header}\n  {'-' * len(header)}")

    for epoch in range(start_epoch, epochs):
        # Curriculum: switch la augmented după warmup
        if use_augmented and warmup_epochs > 0 and epoch == warmup_epochs and not phase_switched:
            phase_switched = True
            print(f"\n  🔄 Faza 2: Switch la date AUGMENTED (epoch {epoch + 1})")
            train_loader, val_loader, test_loader = get_dataloaders(paths, batch_size, num_workers, use_augmented=True)
            # Reset optimizer cu LR mai mic pentru fine-tuning
            fine_tune_lr = lr * 0.5
            optimizer = optim.Adadelta(model.parameters(), lr=fine_tune_lr, rho=0.9, weight_decay=1e-5)
            scheduler = ReduceLROnPlateau(optimizer, mode="min", factor=0.5, patience=5)
            no_improve = 0
            print(f"  LR reset: {fine_tune_lr} | Patience reset\n{header}\n  {'-' * len(header)}")

        t0 = time.time()
        tr_loss, tr_char, tr_plate = train_one_epoch(model, train_loader, criterion, optimizer, device)
        v_loss, v_char, v_plate = validate(model, val_loader, criterion, device)
        scheduler.step(v_loss)
        cur_lr = optimizer.param_groups[0]["lr"]
        elapsed = time.time() - t0

        print(f"  {epoch+1:>4} | {tr_loss:>8.4f} | {v_loss:>8.4f} | {tr_char:>6.1f}% | {v_char:>6.1f}% | {tr_plate:>7.1f}% | {v_plate:>7.1f}% | {cur_lr:>8.6f} | {elapsed:>4.0f}s")

        if v_loss < best_val_loss:
            best_val_loss = v_loss
            best_plate_acc = v_plate
            no_improve = 0
            torch.save({
                "epoch": epoch + 1,
                "model_state_dict": model.state_dict(),
                "optimizer_state_dict": optimizer.state_dict(),
                "best_val_loss": best_val_loss,
                "val_char_acc": v_char, "val_plate_acc": v_plate,
            }, os.path.join(ckpt_dir, "best_model.pth"))
        else:
            no_improve += 1

        if (epoch + 1) % 10 == 0:
            torch.save({
                "epoch": epoch + 1,
                "model_state_dict": model.state_dict(),
                "optimizer_state_dict": optimizer.state_dict(),
                "best_val_loss": best_val_loss,
            }, os.path.join(ckpt_dir, f"checkpoint_epoch_{epoch+1}.pth"))

        if no_improve >= patience:
            print(f"\n  ⚠️  Early stopping ({patience} ep fără îmbunătățire)")
            break

    print(f"\n  ✅ Best val loss: {best_val_loss:.4f} | Best plate acc: {best_plate_acc:.1f}%")

    # Test
    print("\n  Evaluare TEST set...")
    best = torch.load(os.path.join(ckpt_dir, "best_model.pth"), map_location=device)
    model.load_state_dict(best["model_state_dict"])
    t_loss, t_char, t_plate = validate(model, test_loader, criterion, device)
    print(f"  Test Loss: {t_loss:.4f} | Char Acc: {t_char:.1f}% | Plate Acc: {t_plate:.1f}%")
    return True


# ═══════════════════════════════════════════════════════════════
#  ETAPA 4 — EVALUARE
# ═══════════════════════════════════════════════════════════════

def levenshtein(s1, s2):
    if len(s1) < len(s2): return levenshtein(s2, s1)
    if not s2: return len(s1)
    prev = range(len(s2) + 1)
    for c1 in s1:
        curr = [prev[0] + 1]
        for j, c2 in enumerate(s2):
            curr.append(min(prev[j+1]+1, curr[j]+1, prev[j]+(c1 != c2)))
        prev = curr
    return prev[-1]


def run_evaluate(paths, show_errors=10):
    """Etapa 4: evaluare detaliată pe test set."""
    print("\n" + "=" * 60)
    print("  ETAPA 4 — EVALUARE MODEL")
    print("=" * 60)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt_path = os.path.join(paths["checkpoints"], "best_model.pth")
    if not os.path.exists(ckpt_path):
        print(f"  [!] Model inexistent: {ckpt_path}")
        return False

    model = CRNN(NUM_CLASSES).to(device)
    ckpt = torch.load(ckpt_path, map_location=device)
    model.load_state_dict(ckpt["model_state_dict"])
    model.eval()

    test_set = PlateDataset(paths["test_txt"])
    test_loader = DataLoader(test_set, batch_size=32, shuffle=False, num_workers=0, collate_fn=collate_fn)

    all_preds, all_targets = [], []
    with torch.no_grad():
        for images, labels, lengths, raw in test_loader:
            images = images.to(device)
            log_probs = nn.functional.log_softmax(model(images), dim=2)
            all_preds.extend(decode_batch(log_probs))
            all_targets.extend(raw)

    # Metrici
    exact = sum(1 for p, t in zip(all_preds, all_targets) if p == t)
    total_lev = sum(levenshtein(p, t) for p, t in zip(all_preds, all_targets))
    char_acc, plate_acc = compute_metrics(all_preds, all_targets)

    print(f"\n  Total test: {len(all_targets)}")
    print(f"  Plate Accuracy (exact): {exact}/{len(all_targets)} = {plate_acc:.1f}%")
    print(f"  Character Accuracy: {char_acc:.1f}%")
    print(f"  Avg Levenshtein: {total_lev / max(len(all_targets), 1):.2f}")

    # Erori
    errors = [(p, t) for p, t in zip(all_preds, all_targets) if p != t]
    if errors and show_errors:
        print(f"\n  Primele {min(show_errors, len(errors))} erori:")
        for pred, target in errors[:show_errors]:
            print(f"    {target} → {pred}  (lev={levenshtein(pred, target)})")

    # Confuzie per caracter
    conf = Counter()
    for p, t in zip(all_preds, all_targets):
        for i in range(min(len(p), len(t))):
            if p[i] != t[i]:
                conf[(t[i], p[i])] += 1
    if conf:
        print(f"\n  Top confuzii caracter:")
        for (real, pred), cnt in conf.most_common(15):
            print(f"    '{real}' → '{pred}': {cnt}")

    return True


# ═══════════════════════════════════════════════════════════════
#  MAIN — CLI
# ═══════════════════════════════════════════════════════════════

def main():
    parser = argparse.ArgumentParser(description="OCR Colab — Pipeline complet CRNN")
    parser.add_argument("command", choices=["prepare", "augment", "train", "evaluate", "all"],
                        help="Etapa de rulat")
    parser.add_argument("--base-dir", type=str, default=None, help="Director bază (default: directorul scriptului)")
    parser.add_argument("--epochs", type=int, default=50)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--lr", type=float, default=1.0)
    parser.add_argument("--patience", type=int, default=10)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--no-augmented", action="store_true", help="Train fără augmentare")
    parser.add_argument("--warmup-epochs", type=int, default=15, help="Epoci warmup pe date curate (curriculum learning, 0=dezactivat)")
    parser.add_argument("--resume", type=str, default=None, help="Checkpoint pentru resume")
    parser.add_argument("--show-errors", type=int, default=10)
    args = parser.parse_args()

    paths = get_paths(args.base_dir)

    if args.command == "prepare":
        run_prepare(paths)
    elif args.command == "augment":
        run_augment(paths)
    elif args.command == "train":
        run_train(paths, args.epochs, args.batch_size, args.lr, args.patience,
                  not args.no_augmented, args.workers, args.resume, args.warmup_epochs)
    elif args.command == "evaluate":
        run_evaluate(paths, args.show_errors)
    elif args.command == "all":
        if run_prepare(paths):
            if run_augment(paths):
                run_train(paths, args.epochs, args.batch_size, args.lr, args.patience,
                          not args.no_augmented, args.workers, args.resume, args.warmup_epochs)
                run_evaluate(paths, args.show_errors)


if __name__ == "__main__":
    main()
