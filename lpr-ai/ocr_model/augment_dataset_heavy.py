"""
ETAPA 2 — Augmentare HEAVY Dataset OCR
========================================
Aplică degradări AGRESIVE pe imagini: 22+ tehnici de degradare reală
(ploaie, ceață, dirt, perspective, chromatic aberration, low light, etc.)
+ 6 pipeline-uri albumentations clasice.

Total: ~20 augmentări per imagine → ~3688 × 20 ≈ ~73.000 + original = ~77.000

Utilizare:
    conda run -n lpr python ocr_model/augment_dataset_heavy.py
"""

import os
import cv2
import numpy as np
import random

# ─── CONFIGURARE ──────────────────────────────────────────────
DATASET_DIR = os.path.join(os.path.dirname(__file__), "dataset")
IMAGES_DIR = os.path.join(DATASET_DIR, "images")
TRAIN_FILE = os.path.join(DATASET_DIR, "train.txt")
OUTPUT_FILE = os.path.join(DATASET_DIR, "train_augmented.txt")
AUG_IMAGES_DIR = os.path.join(DATASET_DIR, "images_aug")

AUGMENTATIONS_PER_IMAGE = 20
RANDOM_SEED = 42

TARGET_W, TARGET_H = 320, 96


# ═══════════════════════════════════════════════════════════════
#  FUNCȚII DE DEGRADARE (din advanced_degradation_preview)
# ═══════════════════════════════════════════════════════════════

def u8(x):
    return np.clip(x, 0, 255).astype(np.uint8)


def to_rgb(gray):
    """Grayscale → RGB (3 canale) pentru funcțiile care lucrează pe color."""
    return cv2.cvtColor(gray, cv2.COLOR_GRAY2RGB)


def to_gray(rgb):
    """RGB → Grayscale."""
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)


# ── A. Video Stream Degradation ──

def degrade_downscale_compress(img):
    """HD downscale + double JPEG compression."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    # Downscale agresiv
    scale = random.uniform(0.3, 0.6)
    small = cv2.resize(rgb, (max(4, int(w * scale)), max(4, int(h * scale))),
                        interpolation=cv2.INTER_AREA)
    back = cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR)
    # Double JPEG
    q1 = random.randint(30, 60)
    q2 = random.randint(20, 50)
    bgr = cv2.cvtColor(back, cv2.COLOR_RGB2BGR)
    _, enc = cv2.imencode('.jpg', bgr, [int(cv2.IMWRITE_JPEG_QUALITY), q1])
    dec = cv2.imdecode(enc, cv2.IMREAD_COLOR)
    _, enc2 = cv2.imencode('.jpg', dec, [int(cv2.IMWRITE_JPEG_QUALITY), q2])
    dec2 = cv2.imdecode(enc2, cv2.IMREAD_GRAYSCALE)
    return cv2.resize(dec2, (TARGET_W, TARGET_H)) if dec2.shape[:2] != (TARGET_H, TARGET_W) else dec2


def degrade_motion_blur(img):
    """Motion blur cu unghi aleatoriu."""
    ks = random.choice([7, 9, 11, 13, 15])
    angle = random.uniform(-15, 15)
    kernel = np.zeros((ks, ks), dtype=np.float32)
    kernel[ks // 2, :] = 1.0
    center = (ks / 2 - 0.5, ks / 2 - 0.5)
    rot = cv2.getRotationMatrix2D(center, angle, 1.0)
    kernel = cv2.warpAffine(kernel, rot, (ks, ks))
    s = kernel.sum()
    if s > 0:
        kernel /= s
    return cv2.filter2D(img, -1, kernel)


def degrade_sensor_noise(img):
    """Gaussian sensor noise."""
    sigma = random.uniform(10, 35)
    noise = np.random.normal(0, sigma, img.shape).astype(np.float32)
    return u8(img.astype(np.float32) + noise)


# ── B. Lighting Degradation ──

def degrade_harsh_sunlight(img):
    """Lumină puternică de soare cu glare spot."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    intensity = random.uniform(0.35, 0.65)
    bx, by = random.uniform(0.3, 0.9), random.uniform(0.1, 0.5)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.sqrt((xx - w * bx) ** 2 + (yy - h * by) ** 2)
    dist /= dist.max() + 1e-6
    glare = np.clip(1.0 - dist, 0, 1)
    glare = cv2.GaussianBlur(glare, (0, 0), sigmaX=w * 0.08, sigmaY=h * 0.08)[..., None]
    bright = rgb.astype(np.float32) + 255.0 * glare * intensity
    return to_gray(u8(bright))


def degrade_red_light_cast(img):
    """Lumină roșie (semafor, neon)."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    strength = random.uniform(0.4, 0.8)
    t = rgb.astype(np.float32).copy()
    t[..., 0] *= 1.0 + strength
    t[..., 1] *= 1.0 - strength * 0.52
    t[..., 2] *= 1.0 - strength * 0.72
    t *= random.uniform(0.7, 0.9)
    t = u8(t)
    # Vignette ușoară
    kx = cv2.getGaussianKernel(w, w * 0.42)
    ky = cv2.getGaussianKernel(h, h * 0.42)
    mask = ky @ kx.T
    mask = mask / mask.max()
    mask = 0.7 + 0.3 * mask
    t = u8(t.astype(np.float32) * mask[..., None])
    return to_gray(t)


def degrade_rain(img):
    """Ploaie + road contrast."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    # Wet road contrast
    gamma = random.uniform(1.1, 1.3)
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV).astype(np.float32)
    hsv[..., 1] *= 0.9
    hsv[..., 2] = np.power(hsv[..., 2] / 255.0, gamma) * 255.0
    wet = cv2.cvtColor(u8(hsv), cv2.COLOR_HSV2RGB)
    # Rain streaks
    drops = random.randint(300, 700)
    streak_len = random.randint(10, 22)
    rain_mask = np.zeros((h, w), dtype=np.float32)
    for _ in range(drops):
        x = np.random.randint(0, w)
        y = np.random.randint(0, h)
        x2 = min(w - 1, x + np.random.randint(-2, 3))
        y2 = min(h - 1, y + streak_len + np.random.randint(-2, 3))
        cv2.line(rain_mask, (x, y), (x2, y2), 1.0, 1)
    rain_mask = cv2.GaussianBlur(rain_mask, (3, 3), 0)
    alpha = random.uniform(0.12, 0.25)
    dark = wet.astype(np.float32) * random.uniform(0.8, 0.92)
    result = u8(dark + rain_mask[..., None] * 255 * alpha)
    return to_gray(result)


# ── C. Optical Degradation ──

def degrade_perspective(img):
    """Distorsiune perspectivă (lateral/opus)."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    angle = random.uniform(6, 18) * random.choice([-1, 1])
    shift = int(abs(angle) * min(h, w) / 45)
    pts_src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    if angle > 0:
        pts_dst = np.float32([
            [shift, shift // 2], [w - shift // 3, 0],
            [w, h], [0, h - shift // 2]
        ])
    else:
        pts_dst = np.float32([
            [0, 0], [w - shift, shift // 2],
            [w - shift // 3, h - shift // 2], [shift // 3, h]
        ])
    M = cv2.getPerspectiveTransform(pts_src, pts_dst)
    warped = cv2.warpPerspective(rgb, M, (w, h), borderMode=cv2.BORDER_REPLICATE)
    return to_gray(warped)


def degrade_lens_distortion(img):
    """Barrel/pincushion lens distortion."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    k1 = random.uniform(-0.5, -0.15)
    fx = fy = max(w, h)
    cam = np.array([[fx, 0, w / 2], [0, fy, h / 2], [0, 0, 1]], dtype=np.float64)
    dist = np.array([k1, k1 * 0.3, 0, 0], dtype=np.float64)
    ncam, _ = cv2.getOptimalNewCameraMatrix(cam, dist, (w, h), 0.5)
    result = cv2.undistort(rgb, cam, dist, None, ncam)
    return to_gray(result)


def degrade_defocus(img):
    """Defocus blur (out of focus camera)."""
    sigma = random.uniform(3, 8)
    k = int(sigma * 4) | 1
    return cv2.GaussianBlur(img, (k, k), sigmaX=sigma, sigmaY=sigma)


def degrade_chromatic_aberration(img):
    """Chromatic aberration (channel shift)."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    shift = random.randint(2, 5)
    result = rgb.copy()
    Mr = np.float32([[1, 0, shift], [0, 1, shift * 0.3]])
    Mb = np.float32([[1, 0, -shift], [0, 1, -shift * 0.3]])
    result[:, :, 0] = cv2.warpAffine(rgb[:, :, 0], Mr, (w, h), borderMode=cv2.BORDER_REFLECT)
    result[:, :, 2] = cv2.warpAffine(rgb[:, :, 2], Mb, (w, h), borderMode=cv2.BORDER_REFLECT)
    return to_gray(result)


# ── D. Obstructions ──

def degrade_partial_occlusion(img):
    """Ocluzie parțială cu dreptunghiuri."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    result = rgb.copy()
    n = random.randint(1, 4)
    for _ in range(n):
        rw = random.randint(w // 15, w // 5)
        rh = random.randint(h // 10, h // 3)
        rx = random.randint(0, max(1, w - rw))
        ry = random.randint(0, max(1, h - rh))
        color = tuple([random.randint(10, 120)] * 3)
        cv2.rectangle(result, (rx, ry), (rx + rw, ry + rh), color, -1)
    return to_gray(result)


def degrade_dirt_mud(img):
    """Murdărie / noroi pe plăcuță."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    overlay = np.zeros((h, w), dtype=np.float32)
    for _ in range(random.randint(4, 15)):
        r = random.randint(max(3, min(h, w) // 20), max(5, min(h, w) // 4))
        cv2.circle(overlay, (random.randint(0, w), random.randint(0, h)), r, 1.0, -1)
    overlay = cv2.GaussianBlur(overlay, (0, 0), sigmaX=max(3, min(h, w) // 10))
    overlay /= (overlay.max() + 1e-6)
    intensity = random.uniform(0.3, 0.6)
    dirt = np.array([60, 80, 50], dtype=np.float32)
    result = rgb.astype(np.float32)
    for c in range(3):
        result[:, :, c] = result[:, :, c] * (1 - overlay * intensity) + dirt[c] * overlay * intensity
    return to_gray(u8(result))


def degrade_shadow(img):
    """Umbre aleatorii pe imagine."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    result = rgb.astype(np.float32)
    n = random.randint(1, 4)
    for _ in range(n):
        pts = np.array([
            [random.randint(0, w), random.randint(0, h)]
            for _ in range(random.randint(3, 6))
        ], dtype=np.int32)
        hull = cv2.convexHull(pts)
        mask = np.zeros((h, w), dtype=np.float32)
        cv2.fillConvexPoly(mask, hull, 1.0)
        mask = cv2.GaussianBlur(mask, (21, 21), 7)
        darkness = random.uniform(0.35, 0.65)
        for c in range(3):
            result[:, :, c] *= (1 - mask * darkness)
    return to_gray(u8(result))


# ── E. Environmental ──

def degrade_fog_haze(img):
    """Ceață / haze."""
    rgb = to_rgb(img)
    h, w = rgb.shape[:2]
    intensity = random.uniform(0.2, 0.5)
    grad = np.linspace(0.3, 1.0, h).reshape(-1, 1)
    grad = np.tile(grad, (1, w))
    fog = grad * 255 * intensity
    result = rgb.astype(np.float32) * (1 - intensity * grad[:, :, None]) + fog[:, :, None]
    return to_gray(u8(result))


def degrade_low_light_iso(img):
    """Low light + ISO noise."""
    rgb = to_rgb(img)
    darkness = random.uniform(0.15, 0.35)
    result = rgb.astype(np.float32) * darkness
    noise_sigma = random.uniform(15, 35)
    result += np.random.normal(0, noise_sigma, rgb.shape).astype(np.float32)
    result[:, :, 0] *= random.uniform(1.0, 1.2)  # Color cast
    result[:, :, 2] *= random.uniform(0.75, 0.95)
    return to_gray(u8(result))


# ── F. Distance Simulation ──

def degrade_distance(img):
    """Simulare distanță (downscale agresiv + upsample)."""
    h, w = img.shape[:2]
    scale = random.uniform(0.08, 0.25)
    small = cv2.resize(img, (max(4, int(w * scale)), max(4, int(h * scale))),
                        interpolation=cv2.INTER_AREA)
    result = cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR)
    result = cv2.GaussianBlur(result, (3, 3), 1.0)
    return u8(result.astype(np.float32) + np.random.normal(0, 5, result.shape))


# ── G. Albumentations Clasice (simplificate fără dependință) ──

def degrade_brightness_contrast(img):
    """Brightness + contrast agresiv."""
    alpha = random.uniform(0.5, 1.8)  # contrast
    beta = random.uniform(-60, 60)    # brightness
    return u8(img.astype(np.float32) * alpha + beta)


def degrade_gamma(img):
    """Random gamma correction."""
    gamma = random.uniform(0.3, 2.5)
    table = np.array([((i / 255.0) ** gamma) * 255 for i in range(256)]).astype(np.uint8)
    return cv2.LUT(img, table)


def degrade_affine(img):
    """Rotație + shear + scale."""
    h, w = img.shape[:2]
    angle = random.uniform(-8, 8)
    scale = random.uniform(0.85, 1.15)
    center = (w // 2, h // 2)
    M = cv2.getRotationMatrix2D(center, angle, scale)
    # Shear
    shear = random.uniform(-0.06, 0.06)
    M[0, 1] += shear
    return cv2.warpAffine(img, M, (w, h), borderMode=cv2.BORDER_CONSTANT, borderValue=0)


def degrade_jpeg_compress(img):
    """JPEG compression agresivă."""
    quality = random.randint(10, 45)
    _, enc = cv2.imencode('.jpg', img, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    return cv2.imdecode(enc, cv2.IMREAD_GRAYSCALE)


def degrade_salt_pepper(img):
    """Salt & pepper noise."""
    result = img.copy()
    amount = random.uniform(0.02, 0.08)
    n_salt = int(amount * img.size)
    coords = [np.random.randint(0, i, n_salt) for i in img.shape]
    result[coords[0], coords[1]] = 255
    n_pepper = int(amount * img.size)
    coords = [np.random.randint(0, i, n_pepper) for i in img.shape]
    result[coords[0], coords[1]] = 0
    return result


def degrade_erosion_dilation(img):
    """Erosion sau dilation aleatorie (strică textul)."""
    k = random.randint(2, 4)
    kernel = np.ones((k, k), np.uint8)
    if random.random() > 0.5:
        return cv2.erode(img, kernel, iterations=1)
    else:
        return cv2.dilate(img, kernel, iterations=1)


# ═══════════════════════════════════════════════════════════════
#  COMBINAȚII EXTREME
# ═══════════════════════════════════════════════════════════════

def combo_night_rain_blur(img):
    """Noapte + ploaie + blur."""
    result = degrade_low_light_iso(img)
    result = to_rgb(result)
    h, w = result.shape[:2]
    drops = random.randint(400, 600)
    rain_mask = np.zeros((h, w), dtype=np.float32)
    for _ in range(drops):
        x, y = np.random.randint(0, w), np.random.randint(0, h)
        y2 = min(h - 1, y + random.randint(8, 20))
        cv2.line(rain_mask, (x, y), (x + random.randint(-1, 1), y2), 1.0, 1)
    rain_mask = cv2.GaussianBlur(rain_mask, (3, 3), 0)
    result = u8(result.astype(np.float32) * 0.9 + rain_mask[..., None] * 255 * 0.15)
    result = cv2.GaussianBlur(to_gray(result), (5, 5), 2)
    return result


def combo_fog_perspective_noise(img):
    """Ceață + perspectivă + noise."""
    result = degrade_fog_haze(img)
    result = degrade_perspective(result)
    return degrade_sensor_noise(result)


def combo_distance_compress_ca(img):
    """Distanță + compresie + chromatic aberration."""
    result = degrade_distance(img)
    result = degrade_chromatic_aberration(result)
    return degrade_jpeg_compress(result)


def combo_dirt_shadow_defocus(img):
    """Murdărie + umbre + defocus."""
    result = degrade_dirt_mud(img)
    result = degrade_shadow(result)
    return degrade_defocus(result)


def combo_lens_red_motion(img):
    """Lens distortion + lumină roșie + motion blur."""
    result = degrade_lens_distortion(img)
    result = degrade_red_light_cast(result)
    return degrade_motion_blur(result)


def combo_full_extreme(img):
    """EXTREM: perspective + fog + occlusion + motion + noise + darken."""
    result = degrade_perspective(img)
    result = degrade_fog_haze(result)
    result = degrade_partial_occlusion(result)
    result = degrade_motion_blur(result)
    result = degrade_sensor_noise(result)
    return u8(result.astype(np.float32) * random.uniform(0.4, 0.6))


def combo_sun_occlusion_jpeg(img):
    """Soare puternic + ocluzie + JPEG compression."""
    result = degrade_harsh_sunlight(img)
    result = degrade_partial_occlusion(result)
    return degrade_jpeg_compress(result)


# ═══════════════════════════════════════════════════════════════
#  PIPELINE REGISTRY
# ═══════════════════════════════════════════════════════════════

ALL_DEGRADATIONS = [
    # A. Video Stream (3)
    ("downscale_compress", degrade_downscale_compress),
    ("motion_blur", degrade_motion_blur),
    ("sensor_noise", degrade_sensor_noise),
    # B. Lighting (3)
    ("harsh_sunlight", degrade_harsh_sunlight),
    ("red_light", degrade_red_light_cast),
    ("rain", degrade_rain),
    # C. Optical (4)
    ("perspective", degrade_perspective),
    ("lens_distortion", degrade_lens_distortion),
    ("defocus", degrade_defocus),
    ("chromatic_aberration", degrade_chromatic_aberration),
    # D. Obstructions (3)
    ("partial_occlusion", degrade_partial_occlusion),
    ("dirt_mud", degrade_dirt_mud),
    ("shadow", degrade_shadow),
    # E. Environmental (2)
    ("fog_haze", degrade_fog_haze),
    ("low_light_iso", degrade_low_light_iso),
    # F. Distance (1)
    ("distance", degrade_distance),
    # G. Classic (6)
    ("brightness_contrast", degrade_brightness_contrast),
    ("gamma", degrade_gamma),
    ("affine", degrade_affine),
    ("jpeg_compress", degrade_jpeg_compress),
    ("salt_pepper", degrade_salt_pepper),
    ("erosion_dilation", degrade_erosion_dilation),
    # H. Combos Extreme (7)
    ("combo_night_rain", combo_night_rain_blur),
    ("combo_fog_persp", combo_fog_perspective_noise),
    ("combo_dist_ca", combo_distance_compress_ca),
    ("combo_dirt_shadow", combo_dirt_shadow_defocus),
    ("combo_lens_red", combo_lens_red_motion),
    ("combo_extreme", combo_full_extreme),
    ("combo_sun_occlusion", combo_sun_occlusion_jpeg),
]

# Total: 29 degradări disponibile


def apply_degradation(img, deg_func):
    """Aplică o degradare cu safety check."""
    result = deg_func(img.copy())
    # Asigurăm grayscale
    if len(result.shape) == 3:
        result = cv2.cvtColor(result, cv2.COLOR_BGR2GRAY) if result.shape[2] == 3 else result[:, :, 0]
    # Asigurăm dimensiunea
    if result.shape[:2] != (TARGET_H, TARGET_W):
        result = cv2.resize(result, (TARGET_W, TARGET_H))
    return result


def main():
    print("=" * 60)
    print("  AUGMENTARE HEAVY DATASET OCR")
    print("=" * 60)

    random.seed(RANDOM_SEED)
    np.random.seed(RANDOM_SEED)

    os.makedirs(AUG_IMAGES_DIR, exist_ok=True)

    # Citire train set
    if not os.path.exists(TRAIN_FILE):
        print(f"  [!] Fișier inexistent: {TRAIN_FILE}")
        print("  Rulează mai întâi prepare_dataset_colab.py!")
        return

    with open(TRAIN_FILE, "r") as f:
        train_entries = [line.strip().split(" ", 1) for line in f if line.strip()]

    n_degs = len(ALL_DEGRADATIONS)

    print(f"  Imagini originale train: {len(train_entries)}")
    print(f"  Degradări disponibile:   {n_degs}")
    print(f"  Augmentări per imagine:  {AUGMENTATIONS_PER_IMAGE}")
    print(f"  Target total augmentat:  ~{len(train_entries) * AUGMENTATIONS_PER_IMAGE:,}")
    print()

    # Listăm degradările
    for i, (name, _) in enumerate(ALL_DEGRADATIONS):
        print(f"    [{i + 1:2d}] {name}")
    print()

    # Generare augmentări
    aug_entries = []
    errors = 0
    total_target = len(train_entries) * AUGMENTATIONS_PER_IMAGE

    for entry_idx, (img_name, label) in enumerate(train_entries):
        img_path = os.path.join(IMAGES_DIR, img_name)
        img = cv2.imread(img_path, cv2.IMREAD_GRAYSCALE)
        if img is None:
            errors += 1
            continue

        if img.shape[:2] != (TARGET_H, TARGET_W):
            img = cv2.resize(img, (TARGET_W, TARGET_H))

        for aug_idx in range(AUGMENTATIONS_PER_IMAGE):
            # Round-robin prin toate degradările + random selection
            deg_name, deg_func = ALL_DEGRADATIONS[aug_idx % n_degs]

            try:
                aug_img = apply_degradation(img, deg_func)

                aug_name = f"aug_{entry_idx:05d}_{aug_idx:02d}.png"
                cv2.imwrite(os.path.join(AUG_IMAGES_DIR, aug_name), aug_img)
                aug_entries.append((aug_name, label))

            except Exception as e:
                errors += 1

        if (entry_idx + 1) % 200 == 0:
            done = (entry_idx + 1) * AUGMENTATIONS_PER_IMAGE
            pct = done * 100 // total_target
            print(f"    {done:,}/{total_target:,} augmentări ({pct}%)...")

    # Scriere train_augmented.txt
    with open(OUTPUT_FILE, "w") as f:
        for img_name, label in train_entries:
            f.write(f"{img_name} {label}\n")
        for aug_name, label in aug_entries:
            f.write(f"images_aug/{aug_name} {label}\n")

    total = len(train_entries) + len(aug_entries)

    print(f"\n{'=' * 60}")
    print("  RAPORT AUGMENTARE HEAVY")
    print(f"{'=' * 60}")
    print(f"  Originale train:    {len(train_entries):,}")
    print(f"  Augmentate:         {len(aug_entries):,}")
    print(f"  Total train final:  {total:,}")
    print(f"  Erori:              {errors}")
    print(f"\n  Fișier: {OUTPUT_FILE}")
    print(f"  Imagini: {AUG_IMAGES_DIR}")
    print(f"{'=' * 60}")


if __name__ == "__main__":
    main()
