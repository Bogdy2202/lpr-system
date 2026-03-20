from roboflow import Roboflow
from ultralytics import YOLO
import torch

def main():
    # 1. Verificare GPU
    if torch.cuda.is_available():
        print(f"✅ GPU Detectat: {torch.cuda.get_device_name(0)}")
        device = 0
    else:
        print("⚠️ GPU nu a fost găsit. Se va folosi CPU.")
        device = 'cpu'

    # 2. Descărcare Date (Asigură-te că exporți format YOLOv8 simplu, NU OBB!)
    # Înlocuiește 'API_KEY_AICI' cu cheia ta reală
    rf = Roboflow(api_key="TGOPQvrtpwBM7Fy8d9UN")
    project = rf.workspace("bogdy").project("romanian-lpr-detection")
    dataset = project.version(1).download("yolov8")

    # 3. Antrenare
    print("🚀 Începem antrenarea...")
    model = YOLO('yolo11n.pt')  # Începem cu modelul nano

    model.train(
        data=f"{dataset.location}/data.yaml",
        epochs=50,
        imgsz=640,      # Standardul YOLO. Nu folosi 512 stretched.
        batch=8,       # Pentru 3050 Ti (dacă dă eroare de memorie, pune 8)
        workers=2,
        device=device,
        project='Proiect_LPR',
        name='model_placute_v1',
        plots=True,
        save=True
    )
    print("✅ Antrenare gata! Modelul este salvat în 'Proiect_LPR/model_placute_v1/weights/best.pt'")

if __name__ == '__main__':
    main()