import cv2
import os
from ultralytics import YOLO

# --- CONFIGURARE ---
PATH_MODEL = 'runs/detect/Proiect_LPR/model_placute_v13/weights/best.pt'
FOLDER_SURSA = 'final_poze'  # Folderul cu pozele originale de pe OLX
FOLDER_DESTINATIE = 'dataset_HR' # Aici vom salva doar plăcuțele

def main():
    # 1. Încărcăm modelul tău antrenat
    model = YOLO(PATH_MODEL)
    
    # 2. Creăm folderul pentru dataset-ul de antrenare SR
    os.makedirs(FOLDER_DESTINATIE, exist_ok=True)
    
    files = [f for f in os.listdir(FOLDER_SURSA) if f.lower().endswith(('.jpg', '.png', '.jpeg'))]
    print(f"🚀 Încep extragerea plăcuțelor din {len(files)} imagini...")
    
    count = 0
    for file in files:
        img_path = os.path.join(FOLDER_SURSA, file)
        frame = cv2.imread(img_path)
        if frame is None: continue
        
        # Facem detecția
        results = model(frame, conf=0.6, verbose=False) # Confidență mare (0.6) ca să luăm doar cele clare
        
        for i, box in enumerate(results[0].boxes):
            # Coordonate
            x1, y1, x2, y2 = map(int, box.xyxy[0])
            
            # Decupăm plăcuța
            plate_crop = frame[y1:y2, x1:x2]
            
            # Verificăm să nu fie prea mică (dacă e prea mică, nu e bună de "profesor")
            h, w = plate_crop.shape[:2]
            if w > 100 and h > 30: # Filtru de calitate minimă
                # Salvăm decupajul
                nume_nou = f"{os.path.splitext(file)[0]}_crop_{i}.png"
                cale_noua = os.path.join(FOLDER_DESTINATIE, nume_nou)
                cv2.imwrite(cale_noua, plate_crop)
                count += 1
                
        if count % 100 == 0:
            print(f"✅ Am extras {count} plăcuțe până acum...")

    print(f"\n🎉 GATA! Ai {count} imagini High-Res în folderul '{FOLDER_DESTINATIE}'.")
    print("Acestea vor fi folosite pentru a antrena modelul de îmbunătățire.")

if __name__ == '__main__':
    main()