"""
PlatesMania Romania - License Plate Image Scraper (Multi-threaded)
==================================================================
Descarcă imaginile cu plăcuțe de pe platesmania.com/ro/gallery
și le salvează cu format: poza_XXXX_RO_[JUD]_[NR]_[COD].png

Scraping secvențial + download paralel pe măsură ce găsește.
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

# ─── CONFIGURARE ──────────────────────────────────────────────
BASE_URL = "https://platesmania.com"
START_PAGE = 325
NUM_PAGES = 500
START_INDEX = 2000
OUTPUT_DIR = "poze"
DELAY_BETWEEN_PAGES = 0.8
MAX_DOWNLOAD_THREADS = 10
TARGET_IMAGES = 5000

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
download_counter = {"ok": 0, "err": 0, "skip": 0}
counter_lock = threading.Lock()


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


def create_driver():
    opts = uc.ChromeOptions()
    opts.add_argument("--no-sandbox")
    opts.add_argument("--disable-dev-shm-usage")
    opts.add_argument("--disable-gpu")
    opts.add_argument("--window-size=1920,1080")
    
    # Path către profilul de Chrome
    import os
    profile_path = os.path.abspath(os.path.join(os.getcwd(), "chrome_profile"))
    opts.add_argument(f"--user-data-dir={profile_path}")

    return uc.Chrome(options=opts, headless=False)


def wait_for_cloudflare(driver, timeout=60):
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
    for _ in range(5):
        driver.execute_script("window.scrollTo(0, document.body.scrollHeight);")
        time.sleep(0.5)
        current_count = len(driver.find_elements(By.CSS_SELECTOR, "img[src*='/inf/']"))
        if current_count > 0 and current_count == last_count:
            break
        last_count = current_count
    driver.execute_script("window.scrollTo(0, 0);")
    time.sleep(0.3)


def scrape_gallery_page(driver, page_url):
    """Scrapează o pagină de galerie."""
    driver.get(page_url)
    time.sleep(1.5)
    wait_for_cloudflare(driver)

    try:
        WebDriverWait(driver, 10).until(
            EC.presence_of_element_located((By.CSS_SELECTOR, "img[src*='/inf/']"))
        )
    except Exception:
        if "verification" in driver.title.lower():
            print("  [!] Cloudflare challenge - rezolva manual in browser...", flush=True)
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

    entry_links = driver.find_elements(By.CSS_SELECTOR, "a[href*='/ro/nomer']")

    entries = OrderedDict()
    for link in entry_links:
        href = link.get_attribute("href") or ""
        id_match = re.search(r"/ro/nomer(\d+)", href)
        if not id_match:
            continue
        entry_id = id_match.group(1)

        if entry_id not in entries:
            entries[entry_id] = {"entry_id": entry_id, "plate_text": None, "plate_img_url": None}

        try:
            for img in link.find_elements(By.CSS_SELECTOR, "img[src*='/inf/']"):
                alt = (img.get_attribute("alt") or "").strip()
                if alt:
                    entries[entry_id]["plate_text"] = alt
                src = img.get_attribute("src") or ""
                if src:
                    if src.startswith("//"):
                        src = "https:" + src
                    entries[entry_id]["plate_img_url"] = src
        except Exception:
            pass

    return [d for d in entries.values() if d["plate_text"] and d["plate_img_url"]]


def download_single(session, url, filepath, label):
    """Descarcă o singură imagine (dintr-un thread)."""
    try:
        resp = session.get(url, headers=HEADERS, timeout=15)
        resp.raise_for_status()

        if len(resp.content) < 500:
            with counter_lock:
                download_counter["err"] += 1
            return

        with open(filepath, "wb") as f:
            f.write(resp.content)

        with counter_lock:
            download_counter["ok"] += 1
        safe_print(f"  [DL] {label} ({len(resp.content):,}B)")

    except Exception as e:
        with counter_lock:
            download_counter["err"] += 1
        safe_print(f"  [X]  {label}: {e}")


def main():
    print("=" * 60)
    print("  PlatesMania Romania - Multi-threaded Scraper")
    print("=" * 60)
    print(f"  Target: ~{TARGET_IMAGES} imagini | Threads: {MAX_DOWNLOAD_THREADS}")
    print(f"  Pagini: gallery-{START_PAGE} -> gallery-{START_PAGE + NUM_PAGES - 1}")
    print(f"  Output: ./{OUTPUT_DIR}/")
    print("=" * 60)

    os.makedirs(OUTPUT_DIR, exist_ok=True)

    print("\n  Pornesc Chrome (vizibil, anti-Cloudflare)...")
    print("  >> Daca apare verificare Cloudflare, rezolv-o manual <<\n")

    driver = create_driver()
    session = requests.Session()
    executor = ThreadPoolExecutor(max_workers=MAX_DOWNLOAD_THREADS)
    futures = []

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

            page_count = 0
            for entry in entries:
                parsed = parse_plate_text(entry["plate_text"])
                if parsed is None:
                    continue

                jud, nr, cod = parsed
                filename = build_filename(current_index, jud, nr, cod)
                filepath = os.path.join(OUTPUT_DIR, filename)

                if os.path.exists(filepath):
                    with counter_lock:
                        download_counter["skip"] += 1
                    current_index += 1
                    total_found += 1
                    page_count += 1
                    continue

                # Trimite la download în paralel
                fut = executor.submit(
                    download_single, session,
                    entry["plate_img_url"], filepath,
                    f"[{current_index}] {entry['plate_text']} -> {filename}"
                )
                futures.append(fut)
                current_index += 1
                total_found += 1
                page_count += 1

            print(f"  Pag {page_num}: +{page_count} gasite | Total: {total_found}/{TARGET_IMAGES} | DL: {download_counter['ok']}", flush=True)

            if total_found >= TARGET_IMAGES:
                print(f"\n  [OK] Target atins! ({total_found} entries)")
                break

            time.sleep(DELAY_BETWEEN_PAGES)

    finally:
        driver.quit()
        print("\n  Chrome inchis. Astept ultimele download-uri...", flush=True)

    # Așteaptă restul de download-uri
    for fut in futures:
        try:
            fut.result(timeout=30)
        except Exception:
            pass

    executor.shutdown(wait=True)

    # Raport final
    print(f"\n{'='*60}")
    print("  RAPORT FINAL")
    print(f"{'='*60}")
    print(f"  Gasite:      {total_found}")
    print(f"  Descarcate:  {download_counter['ok']}")
    print(f"  Sarite:      {download_counter['skip']}")
    print(f"  Erori:       {download_counter['err']}")
    print(f"  Folder:      ./{OUTPUT_DIR}/")

    files = [f for f in os.listdir(OUTPUT_DIR) if f.endswith(".png")]
    valid = sum(1 for f in files if validate_filename(f))
    print(f"\n  Total fisiere: {len(files)} | Valid naming: {valid}")
    if valid == len(files):
        print("  Toate fisierele au naming valid!")


if __name__ == "__main__":
    main()
