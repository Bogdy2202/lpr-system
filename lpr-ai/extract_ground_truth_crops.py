import cv2
import os
import re

FOLDERS = [
    ('romanian-lpr-detection-1/valid/images', 'romanian-lpr-detection-1/valid/labels'),
    ('romanian-lpr-detection-1/test/images', 'romanian-lpr-detection-1/test/labels')
]
FOLDER_DESTINATIE = 'dataset_HR'

# Regex pentru a sparge formatul roboflow și a obține base_name-ul inițial
PATTERN = re.compile(r'^(poza_\d+_.+?)_(?:jpg|png)\.rf\..+\.(?:jpg|png)$')

def main():
    os.makedirs(FOLDER_DESTINATIE, exist_ok=True)
    existing = set(os.listdir(FOLDER_DESTINATIE))
    print(f"📁 dataset_HR contine deja {len(existing)} fisiere.")
    
    count_new = 0
    count_skip = 0
    count_fail = 0

    for img_dir, lbl_dir in FOLDERS:
        if not os.path.isdir(img_dir) or not os.path.isdir(lbl_dir):
            print(f"  [!] Nu gasesc folderul: {img_dir} sau {lbl_dir}")
            continue
            
        img_files = sorted([f for f in os.listdir(img_dir) if f.lower().endswith(('.jpg', '.png', '.jpeg'))])
        print(f"\n🔍 Extrag din {img_dir} ({len(img_files)} imagini)...")
        
        for fname in img_files:
            m = PATTERN.match(fname)
            if not m:
                count_fail += 1
                continue
            
            base_name = m.group(1)
            img_path = os.path.join(img_dir, fname)
            
            # Construieste calea labelului .txt (poate sa differe terminatia de imagine, deci inlocuim extensia)
            lbl_name = os.path.splitext(fname)[0] + '.txt'
            lbl_path = os.path.join(lbl_dir, lbl_name)
            
            if not os.path.exists(lbl_path):
                count_fail += 1
                continue
                
            with open(lbl_path, 'r') as f:
                lines = f.readlines()
                
            img = cv2.imread(img_path)
            if img is None:
                count_fail += 1
                continue
                
            h, w = img.shape[:2]
            
            # Etichetele YOLO salvate par a fi poligoane (mai mult de 4 coordonate post-clasa)
            for i, line in enumerate(lines):
                parts = line.strip().split()
                if len(parts) < 5: 
                    continue # Linia nu e valida
                
                coords = list(map(float, parts[1:]))
                xs = coords[0::2]
                ys = coords[1::2]
                
                x_min, x_max = int(min(xs) * w), int(max(xs) * w)
                y_min, y_max = int(min(ys) * h), int(max(ys) * h)
                
                # Boundaries checking
                x_min, x_max = max(0, x_min), min(w, x_max)
                y_min, y_max = max(0, y_min), min(h, y_max)
                
                if x_max - x_min < 10 or y_max - y_min < 10:
                    continue # prea mic
                
                plate_crop = img[y_min:y_max, x_min:x_max]
                out_name = f"{base_name}_crop_{i}.png"
                
                if out_name in existing:
                    count_skip += 1
                    continue
                    
                out_path = os.path.join(FOLDER_DESTINATIE, out_name)
                cv2.imwrite(out_path, plate_crop)
                existing.add(out_name)
                count_new += 1
                
    print(f"\n✅ GATA! Au fost adaugate {count_new} crop-uri noi perfecte (bazate pe ground truth).")
    print(f"Skipped {count_skip} (deja existau), Fail {count_fail} (fara label.txt sau parse error).")

if __name__ == '__main__':
    main()
