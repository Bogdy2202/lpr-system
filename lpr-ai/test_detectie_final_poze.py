"""
test_detectie_final_poze.py
Rulează detectia de plăcuțe (YOLO) pe toate imaginile din final_poze/
și raportează câte au fost detectate și câte nu.
"""

import os
from ultralytics import YOLO

MODEL_PATH = 'plate_detector_yolo26m/weights/best.pt'
FOLDER = 'final_poze'
CONF = 0.25  # prag minim de confidență

def main():
    if not os.path.exists(MODEL_PATH):
        print(f"[EROARE] Modelul nu a fost găsit: {MODEL_PATH}")
        return

    imagini = sorted([
        f for f in os.listdir(FOLDER)
        if f.lower().endswith(('.jpg', '.jpeg', '.png'))
    ])
    total = len(imagini)
    print(f"📂 Folder: {FOLDER}  |  Total imagini: {total}")
    print(f"🔍 Model: {MODEL_PATH}  |  Prag conf: {CONF}\n")

    model = YOLO(MODEL_PATH)

    nedetectate = []
    detectate = 0

    for i, fname in enumerate(imagini, 1):
        cale = os.path.join(FOLDER, fname)
        results = model(cale, conf=CONF, verbose=False)
        boxes = results[0].boxes

        if boxes is not None and len(boxes) > 0:
            detectate += 1
        else:
            nedetectate.append(fname)

        if i % 100 == 0 or i == total:
            print(f"  [{i}/{total}] Detectate: {detectate}  Nedetectate: {len(nedetectate)}")

    print(f"\n{'='*60}")
    print(f"✅ Detectate:    {detectate}/{total}  ({detectate/total*100:.1f}%)")
    print(f"❌ Nedetectate:  {len(nedetectate)}/{total}  ({len(nedetectate)/total*100:.1f}%)")

    if nedetectate:
        print(f"\n📋 Imagini fără detecție ({len(nedetectate)}):")
        for f in nedetectate:
            print(f"   {f}")

if __name__ == '__main__':
    main()
