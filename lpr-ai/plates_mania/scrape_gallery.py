"""
PlatesMania Romania - Gallery Scraper (Full Photos + Crops + Labels)
====================================================================
Pentru fiecare intrare din platesmania.com/ro/gallery:
  1. Descarcă poza completă a mașinii → poze_full/
  2. Cropează plăcuța din poza mașinii cu YOLO → poze_crop/
  3. Descarcă imaginea plăcuței renderizate (nr. de sub poză) → poze_label/

Naming: poza_XXXX_RO_[JUD]_[NR]_[COD].png
Start index: 3000

Folosește aceleași mecanisme anti-bot ca scrape_plates.py:
  - undetected_chromedriver
  - Cloudflare bypass manual
  - Scroll incremental pentru lazy loading
"""

import os
import re
import time
import requests
import undetected_chromedriver as uc
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, as_completed
import threading
from PIL import Image
from io import BytesIO


# ─── CONFIGURARE ──────────────────────────────────────────────
BASE_URL = "https://platesmania.com"
START_PAGE = 0
NUM_PAGES = 300
START_INDEX = 3000
DELAY_BETWEEN_PAGES = 1.0
MAX_DOWNLOAD_THREADS = 8
TARGET_IMAGES = 2000

OUTPUT_FULL = "poze_full"
OUTPUT_CROP = "poze_crop"
OUTPUT_LABEL = "poze_label"

YOLO_MODEL_PATH = os.path.join(
    os.path.dirname(__file__), "..",
    "runs", "detect", "Proiect_LPR", "model_placute_v13", "weights", "best.pt"
)
YOLO_CONF = 0.25

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/120.0.0.0 Safari/537.36"
    ),
    "Referer": "https://platesmania.com/ro/gallery",
}

PLATE_REGEX = re.compile(r"^([A-Z]{1,2})\s+(\d{1,3})\s+([A-Z]{3})$")

print_lock = threading.Lock()
stats = {"full_ok": 0, "label_ok": 0, "crop_ok": 0, "crop_fail": 0, "err": 0, "skip": 0}
stats_lock = threading.Lock()


# ─── UTILS ────────────────────────────────────────────────────

def safe_print(*args, **kwargs):
    with print_lock:
        print(*args, **kwargs, flush=True)


def get_gallery_url(page_num):
    if page_num == 0:
        return f"{BASE_URL}/ro/gallery"
    return f"{BASE_URL}/ro/gallery-{page_num}"


def parse_plate_text(alt_text):
    text = alt_text.strip().upper()
    match = PLATE_REGEX.match(text)
    if match:
        return match.group(1), match.group(2), match.group(3)
    return None


def build_filename(index, jud, nr, cod):
    return f"poza_{index}_RO_{jud}_{nr}_{cod}.png"


def validate_filename(filename):
    return bool(re.match(r"^poza_\d+_RO_[A-Z]{1,2}_\d{1,3}_[A-Z]{3}\.png$", filename))


# ─── SELENIUM / ANTI-BOT ─────────────────────────────────────

def create_driver():
    opts = uc.ChromeOptions()
    opts.add_argument("--no-sandbox")
    opts.add_argument("--disable-dev-shm-usage")
    opts.add_argument("--disable-gpu")
    opts.add_argument("--window-size=1920,1080")
    
    # Path către profilul de Chrome, ca să nu se bată cap în cap
    # cu instanțele de Chrome deja deschise pe Windows
    profile_path = os.path.abspath(os.path.join(os.getcwd(), "chrome_profile"))
    opts.add_argument(f"--user-data-dir={profile_path}")

    return uc.Chrome(options=opts, headless=False)


def wait_for_cloudflare(driver, timeout=60):
    """Așteaptă să treacă verificarea Cloudflare."""
    start = time.time()
    while time.time() - start < timeout:
        title = driver.title.lower()
        if "verification" in title or "just a moment" in title:
            time.sleep(2)
            continue
        return True
    return False


def scroll_and_load(driver):
    """Scroll incremental ca să se încarce toate imaginile prin lazy loading."""
    last_count = 0
    for _ in range(8):
        driver.execute_script("window.scrollTo(0, document.body.scrollHeight);")
        time.sleep(0.6)
        current_count = len(driver.find_elements(By.CSS_SELECTOR, "img[src*='/inf/']"))
        if current_count > 0 and current_count == last_count:
            break
        last_count = current_count
    driver.execute_script("window.scrollTo(0, 0);")
    time.sleep(0.3)


def transfer_cookies(driver, session):
    """Transferă cookie-urile din Selenium în requests.Session."""
    for cookie in driver.get_cookies():
        session.cookies.set(cookie['name'], cookie['value'])


# ─── SCRAPING ─────────────────────────────────────────────────

def scrape_gallery_page(driver, page_url):
    """Scrapează o pagină de galerie pentru poze mașini + info plăcuțe."""
    driver.get(page_url)
    time.sleep(1.5)
    wait_for_cloudflare(driver)

    try:
        WebDriverWait(driver, 10).until(
            EC.presence_of_element_located((By.CSS_SELECTOR, "img[src*='/inf/']"))
        )
    except Exception:
        if "verification" in driver.title.lower():
            print("  [!] Cloudflare challenge - rezolvă manual în browser...", flush=True)
            wait_for_cloudflare(driver, timeout=120)
            driver.get(page_url)
            time.sleep(3)
            try:
                WebDriverWait(driver, 10).until(
                    EC.presence_of_element_located((By.CSS_SELECTOR, "img[src*='/inf/']"))
                )
            except Exception:
                return []

    # Scroll incremental pentru lazy loading
    scroll_and_load(driver)

    # Găsim toate link-urile către intrări
    entry_links = driver.find_elements(By.CSS_SELECTOR, "a[href*='/ro/nomer']")

    entries = OrderedDict()
    for link in entry_links:
        href = link.get_attribute("href") or ""
        id_match = re.search(r"/ro/nomer(\d+)", href)
        if not id_match:
            continue
        entry_id = id_match.group(1)

        if entry_id not in entries:
            entries[entry_id] = {
                "entry_id": entry_id,
                "plate_text": None,
                "plate_img_url": None,
                "car_img_url": None,
            }

        try:
            for img in link.find_elements(By.TAG_NAME, "img"):
                src = (img.get_attribute("src") or "").strip()

                # Încercăm și data-src / data-original pentru lazy loading
                if not src or src.startswith("data:"):
                    src = (img.get_attribute("data-src")
                           or img.get_attribute("data-original")
                           or "").strip()
                if not src or src.startswith("data:"):
                    continue

                if src.startswith("//"):
                    src = "https:" + src

                if "/inf/" in src:
                    # Imagine plăcuță renderizată
                    alt = (img.get_attribute("alt") or "").strip()
                    if alt:
                        entries[entry_id]["plate_text"] = alt
                    entries[entry_id]["plate_img_url"] = src
                else:
                    # Posibil poza mașinii (excludem iconuri mici / steaguri)
                    if "platesmania" in src and not entries[entry_id]["car_img_url"]:
                        entries[entry_id]["car_img_url"] = src
        except Exception:
            pass

    return [d for d in entries.values()
            if d["plate_text"] and d["car_img_url"] and d["plate_img_url"]]


# ─── DOWNLOAD + CROP ─────────────────────────────────────────

def download_image_bytes(session, url):
    """Descarcă o imagine și returnează bytes."""
    try:
        resp = session.get(url, headers=HEADERS, timeout=15)
        resp.raise_for_status()
        if len(resp.content) < 500:
            return None
        return resp.content
    except Exception as e:
        safe_print(f"  [X] Download error {url}: {e}")
        return None


def save_image_as_png(img_bytes, filepath):
    """Salvează bytes ca PNG."""
    try:
        img = Image.open(BytesIO(img_bytes))
        img = img.convert("RGB")
        img.save(filepath, "PNG")
        return True
    except Exception:
        # Fallback: salvează raw
        try:
            with open(filepath, "wb") as f:
                f.write(img_bytes)
            return True
        except:
            return False


def crop_plate_yolo(model, img_path, crop_path):
    """Detectează și cropează plăcuța din poza mașinii folosind YOLO."""
    try:
        import cv2
        results = model(img_path, conf=YOLO_CONF, verbose=False)

        if not results or len(results[0].boxes) == 0:
            return False

        boxes = results[0].boxes
        # Luăm detecția cu cea mai mare încredere
        best_idx = boxes.conf.argmax().item()
        box = boxes.xyxy[best_idx].cpu().numpy().astype(int)

        img = cv2.imread(img_path)
        if img is None:
            return False

        x1, y1, x2, y2 = box
        h, w = img.shape[:2]
        # Padding mic
        pad = 3
        x1 = max(0, x1 - pad)
        y1 = max(0, y1 - pad)
        x2 = min(w, x2 + pad)
        y2 = min(h, y2 + pad)

        crop = img[y1:y2, x1:x2]
        if crop.size == 0:
            return False

        cv2.imwrite(crop_path, crop)
        return True
    except Exception as e:
        safe_print(f"  [X] YOLO crop error: {e}")
        return False


def process_entry(session, model, entry, index, output_full, output_crop, output_label):
    """Procesează o intrare completă: download full + label, crop cu YOLO."""
    parsed = parse_plate_text(entry["plate_text"])
    if parsed is None:
        return None

    jud, nr, cod = parsed
    filename = build_filename(index, jud, nr, cod)
    full_path = os.path.join(output_full, filename)
    crop_path = os.path.join(output_crop, filename)
    label_path = os.path.join(output_label, filename)

    # Skip dacă există deja
    if os.path.exists(full_path):
        with stats_lock:
            stats["skip"] += 1
        return filename

    # 1. Download poza completă a mașinii
    car_bytes = download_image_bytes(session, entry["car_img_url"])
    if not car_bytes:
        with stats_lock:
            stats["err"] += 1
        return None

    ok_full = save_image_as_png(car_bytes, full_path)
    if not ok_full:
        with stats_lock:
            stats["err"] += 1
        return None

    with stats_lock:
        stats["full_ok"] += 1

    # 2. Download imaginea plăcuței renderizate (label)
    label_bytes = download_image_bytes(session, entry["plate_img_url"])
    if label_bytes:
        save_image_as_png(label_bytes, label_path)
        with stats_lock:
            stats["label_ok"] += 1

    # 3. Crop plăcuța din poza mașinii cu YOLO
    cropped = crop_plate_yolo(model, full_path, crop_path)
    with stats_lock:
        if cropped:
            stats["crop_ok"] += 1
        else:
            stats["crop_fail"] += 1

    status = "✓ crop" if cropped else "✗ no plate"
    safe_print(f"  [{index}] {entry['plate_text']:>12s} → {filename}  ({status})")
    return filename


# ─── MAIN ─────────────────────────────────────────────────────

def main():
    print("=" * 65)
    print("  PlatesMania Romania - Gallery Scraper (Full + Crop + Label)")
    print("=" * 65)
    print(f"  Target:  ~{TARGET_IMAGES} imagini  |  Start index: {START_INDEX}")
    print(f"  Pagini:  gallery → gallery-{START_PAGE + NUM_PAGES - 1}")
    print(f"  Output:  ./{OUTPUT_FULL}/  ./{OUTPUT_CROP}/  ./{OUTPUT_LABEL}/")
    print("=" * 65)

    # Creăm directoarele
    for d in [OUTPUT_FULL, OUTPUT_CROP, OUTPUT_LABEL]:
        os.makedirs(d, exist_ok=True)

    # Încărcăm YOLO
    model_path = os.path.abspath(YOLO_MODEL_PATH)
    print(f"\n  Încarc YOLO model: {model_path}")
    if not os.path.exists(model_path):
        print(f"  [!] EROARE: Model YOLO nu a fost găsit la {model_path}")
        print(f"  [!] Verifică calea YOLO_MODEL_PATH")
        return

    from ultralytics import YOLO
    model = YOLO(model_path)
    print("  ✓ YOLO încărcat!")

    print("\n  Pornesc Chrome (vizibil, anti-Cloudflare)...")
    print("  >> Dacă apare verificare Cloudflare, rezolv-o manual <<\n")

    driver = create_driver()
    session = requests.Session()

    current_index = START_INDEX
    total_found = 0

    try:
        for page_offset in range(NUM_PAGES):
            page_num = START_PAGE + page_offset
            page_url = get_gallery_url(page_num)

            try:
                entries = scrape_gallery_page(driver, page_url)
            except Exception as e:
                print(f"  [X] Eroare pagina {page_url}: {e}", flush=True)
                continue

            # Transfer cookies de la Selenium la prima pagină
            if page_offset == 0:
                transfer_cookies(driver, session)

            page_count = 0
            for entry in entries:
                result = process_entry(
                    session, model, entry, current_index,
                    OUTPUT_FULL, OUTPUT_CROP, OUTPUT_LABEL
                )
                if result is not None:
                    current_index += 1
                    total_found += 1
                    page_count += 1

            print(
                f"  Pag {page_num}: +{page_count} găsite | "
                f"Total: {total_found}/{TARGET_IMAGES} | "
                f"Full: {stats['full_ok']} | Crop: {stats['crop_ok']} | "
                f"NoCrop: {stats['crop_fail']}",
                flush=True
            )

            if total_found >= TARGET_IMAGES:
                print(f"\n  [OK] Target atins! ({total_found} entries)")
                break

            # Re-transfer cookies periodic (la fiecare 10 pagini)
            if page_offset % 10 == 0 and page_offset > 0:
                transfer_cookies(driver, session)

            time.sleep(DELAY_BETWEEN_PAGES)

    except KeyboardInterrupt:
        print("\n  [!] Oprit de utilizator (Ctrl+C)")

    finally:
        driver.quit()
        print("\n  Chrome închis.", flush=True)

    # Raport final
    print(f"\n{'=' * 65}")
    print("  RAPORT FINAL")
    print(f"{'=' * 65}")
    print(f"  Găsite total:     {total_found}")
    print(f"  Poze full OK:     {stats['full_ok']}")
    print(f"  Label OK:         {stats['label_ok']}")
    print(f"  Crop OK:          {stats['crop_ok']}")
    print(f"  Crop eșuat:       {stats['crop_fail']}")
    print(f"  Skip (existent):  {stats['skip']}")
    print(f"  Erori download:   {stats['err']}")

    for d in [OUTPUT_FULL, OUTPUT_CROP, OUTPUT_LABEL]:
        files = [f for f in os.listdir(d) if f.endswith(".png")]
        valid = sum(1 for f in files if validate_filename(f))
        print(f"  {d}/: {len(files)} fișiere ({valid} naming valid)")


if __name__ == "__main__":
    main()
