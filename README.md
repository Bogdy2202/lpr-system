# 🚗 LPR System — License Plate Recognition

**Sistem complet de recunoaștere automată a numerelor de înmatriculare** bazat pe deep learning, cu arhitectură microservicii, procesare în timp real, și interfață web modernă.

---

## 📋 Cuprins

- [Prezentare Generală](#-prezentare-generală)
- [Arhitectura Sistemului](#-arhitectura-sistemului)
- [Componente](#-componente)
  - [Frontend (lpr-frontend)](#1-frontend-lpr-frontend)
  - [Signaling Server (lpr-signaling)](#2-signaling-server-lpr-signaling)
  - [AI Server (lpr-ai)](#3-ai-server-lpr-ai)
  - [LPSR Service](#4-lpsr-service-license-plate-super-resolution)
- [Pipeline-uri de Procesare](#-pipeline-uri-de-procesare)
  - [Pipeline Video Upload](#1-pipeline-video-upload)
  - [Pipeline Live Stream](#2-pipeline-live-stream-rtsphlsyoutube)
  - [Pipeline Webcam (Frame Singur)](#3-pipeline-webcam-frame-singur)
  - [Pipeline Super Resolution (Enhance)](#4-pipeline-super-resolution-enhance)
  - [Pipeline RTSP-to-WebRTC Bridge](#5-pipeline-rtsp-to-webrtc-bridge)
- [Modele AI](#-modele-ai)
  - [YOLOv11/v26 — Detectare Vehicule](#1-yolov11v26--detectare-vehicule)
  - [YOLO Custom — Detectare Plăcuțe](#2-yolo-custom--detectare-plăcuțe)
  - [WPODNet — Rectificare Plăcuțe](#3-wpodnet--rectificare-plăcuțe-warped-planar-object-detection)
  - [CRNN — OCR Custom](#4-crnn--ocr-custom-convolutional-recurrent-neural-network)
  - [LPSR — Super Resolution](#5-lpsr--super-resolution)
- [Antrenare Model OCR (CRNN)](#-antrenare-model-ocr-crnn)
- [Baza de Date](#-baza-de-date)
- [Funcționalități Frontend](#-funcționalități-frontend)
- [Deployment (Kubernetes)](#-deployment-kubernetes)
- [Tehnologii Folosite](#-tehnologii-folosite)
- [Structura Proiectului](#-structura-proiectului)
- [Instalare și Rulare](#-instalare-și-rulare)

---

## 🎯 Prezentare Generală

Sistemul LPR (License Plate Recognition) este o platformă completă care:

1. **Detectează vehicule** în cadre video sau imagini folosind modele YOLO
2. **Localizează plăcuțele de înmatriculare** pe vehiculele detectate
3. **Rectifică perspectiva** plăcuțelor folosind WPODNet
4. **Citește textul** de pe plăcuțe cu un model CRNN antrenat custom
5. **Clasifică numerele** ca românești (cu județ) sau străine
6. **Îmbunătățește imaginile** de calitate scăzută prin Super Resolution
7. **Stochează și afișează** detecțiile în timp real într-o interfață web

### Format plăcuțe românești suportate:
- **Județe (41):** `XX 00 AAA` (ex: CJ 12 ABC, BV 99 XYZ)
- **București:** `B 000 AAA` (ex: B 123 FGH)

---

## 🏗 Arhitectura Sistemului

```
┌─────────────────────────────────────────────────────────────────────┐
│                        UTILIZATOR (Browser)                        │
└─────────────────┬──────────────────┬───────────────────┬────────────┘
                  │ HTTP/REST        │ WebSocket          │ WebRTC
                  ▼                  ▼                    ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    SIGNALING SERVER (:8080)                         │
│           Node.js + Express + PostgreSQL + WebSocket                │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ │
│  │ Auth API │ │ Cameras  │ │ AI Proxy │ │ LPSR API │ │ WS Hub   │ │
│  │ JWT+BCry │ │ CRUD+Perm│ │ Forward  │ │ Detecții │ │ WebRTC   │ │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘ └──────────┘ │
└──────────┬────────────────────────┬─────────────────────────────────┘
           │                        │ HTTP POST detecții
           │ PostgreSQL             ▼
┌──────────▼──────┐    ┌─────────────────────────────────────────────┐
│   PostgreSQL    │    │              AI SERVER (:8000)               │
│   ┌───────────┐ │    │         Python + FastAPI + CUDA              │
│   │  users    │ │    │  ┌──────────┐ ┌────────┐ ┌───────────────┐  │
│   │  cameras  │ │    │  │ YOLO v26 │ │ YOLO   │ │   WPODNet     │  │
│   │  perms    │ │    │  │ Vehicule │ │ Plăcuțe│ │  Rectificare  │  │
│   │  detect.  │ │    │  └────┬─────┘ └───┬────┘ └───────┬───────┘  │
│   │  lpsr_det │ │    │       │           │              │          │
│   └───────────┘ │    │       ▼           ▼              ▼          │
└─────────────────┘    │  ┌──────────────────────────────────────┐   │
                       │  │         CRNN OCR Custom               │   │
                       │  │  CNN (VGG-like) + BiLSTM + CTC Loss   │   │
                       │  └──────────────────────────────────────┘   │
                       └─────────────────────────────────────────────┘
                                            │
                                            │ HTTP (crop straightened)
                                            ▼
                       ┌─────────────────────────────────────────────┐
                       │           LPSR SERVICE (:8001)               │
                       │      License Plate Super Resolution          │
                       │      Îmbunătățire imagini low-res            │
                       └─────────────────────────────────────────────┘
```

### Comunicare între componente:

| De la | Către | Protocol | Scop |
|-------|-------|----------|------|
| Frontend | Signaling | REST + WebSocket | Auth, camere, detecții, WebRTC signaling |
| Signaling | AI Server | HTTP Proxy | Forward upload-uri video/frame-uri |
| AI Server | Signaling | HTTP POST | Trimitere detecții noi |
| Frontend | LPSR | HTTP POST | Trimitere crop-uri pt super resolution |
| AI Server | RTSP Camera | RTSP/WebRTC | Citire frame-uri de la camere IP |
| Frontend | AI Server | HTTP GET (MJPEG) | Vizualizare stream live procesat |

---

## 📦 Componente

### 1. Frontend (`lpr-frontend`)

**Interfață web modernă** construită cu Next.js 16 și React 19.

#### Pagini:
| Pagină | Funcționalitate |
|--------|-----------------|
| `/login` | Autentificare cu JWT |
| `/register` | Înregistrare utilizator nou |
| `/dashboard` | Dashboard principal — camere, detecții live, upload video, webcam, flux live |
| `/enhance` | Super Resolution — procesare imagini și video cu LPSR |
| `/profile` | Profil utilizator, schimbare parolă |
| `/admin` | Administrare utilizatori și permisiuni (doar admin) |
| `/videos` | Vizualizare videoclipuri procesate |

#### Funcționalități cheie:
- **Drag & Drop** upload pentru imagini și video
- **Detecții live în timp real** via WebSocket
- **Vizualizare camera IP** prin WebRTC
- **Procesare video** cu bară de progres, bounding boxes pe fiecare frame
- **Webcam capture** cu detecție instantanee
- **Flux live** — conectare la stream-uri YouTube, RTSP, HLS
- **Super Resolution** — afișare 4 etape: original → crop vehicul → plăcuță straightened → SR
- **Sistem de permisiuni** — admin controlează accesul utilizatorilor la camere
- **Design dark mode** modern cu animații, glassmorphism, gradient-uri

#### Tehnologii:
- Next.js 16 / React 19 / TypeScript
- TailwindCSS 4
- WebSocket (socket.io-client) pentru real-time
- WebRTC nativ pentru streaming video
- Canvas API pentru procesare frame-uri client-side

---

### 2. Signaling Server (`lpr-signaling`)

**Backend central** — gestionează autentificarea, camerele, permisiunile, și face proxy între frontend și AI server.

#### API Routes:
| Route | Scop |
|-------|------|
| `POST /api/auth/login` | Autentificare, returnează JWT |
| `POST /api/auth/register` | Înregistrare utilizator |
| `GET/PUT /api/auth/profile` | Profil utilizator |
| `GET /api/cameras` | Lista camerelor cu acces |
| `POST /api/cameras` | Creare cameră (admin) |
| `GET /api/cameras/:id/detections` | Detecții per cameră |
| `POST /api/ai/detection` | Primire detecție de la AI server |
| `POST /api/ai/process/video` | Proxy upload video → AI server |
| `POST /api/ai/process/frame` | Proxy frame → AI server |
| `POST /api/lpsr/detection` | Salvare detecție LPSR |
| `GET /api/lpsr/detections` | Istoric detecții LPSR |

#### WebSocket Actions:
| Action | Scop |
|--------|------|
| `login` / `register` | Autentificare via WS |
| `watch` | Client cere să vadă o cameră |
| `sdp_offer` / `sdp_answer` | WebRTC signaling |
| `ice_candidate` | ICE candidates WebRTC |
| `register_camera` | Bridge se înregistrează ca cameră |
| `ai_result` / `lpr_result` | Broadcast rezultat AI către clienți |

#### Tehnologii:
- Node.js / Express 5
- PostgreSQL (pg driver)
- WebSocket nativ (ws)
- JWT (jsonwebtoken) + bcryptjs
- Helmet pentru securitate HTTP

---

### 3. AI Server (`lpr-ai`)

**Server de procesare AI** — rulează toate modelele de deep learning.

#### Endpoints:

| Endpoint | Scop |
|----------|------|
| `POST /process/frame` | Procesare frame singur (imagine/webcam) |
| `POST /process/video` | Upload și procesare video complet |
| `POST /stream/start` | Pornire procesare stream live |
| `GET /stream/live/{job_id}` | MJPEG stream cu detecții |
| `POST /bridge/start` | Start RTSP → WebRTC bridge |
| `GET /health` | Health check, status modele |

#### Moduri de funcționare:

**Normal mode** (`sr_mode=false`):
- Detectare plăcuțe pe tot frame-ul
- Deskew simplu (Hough lines)
- OCR direct

**SR mode** (`sr_mode=true`):
- Detectare vehicule → crop vehicul
- Detectare plăcuțe pe cropul vehiculului
- WPODNet pe cropul vehiculului → straightened plate
- OCR pe plăcuța rectificată
- Returnare: `vehicle_crop_base64` + `straightened_crop_base64`

#### Tehnologii:
- Python 3 / FastAPI / Uvicorn
- PyTorch (CUDA support)
- Ultralytics YOLO
- OpenCV
- aiortc (WebRTC server-side)
- yt-dlp (rezolvare URL-uri YouTube/Twitch)

---

### 4. LPSR Service (License Plate Super Resolution)

**Microserviciu separat** care primește un crop de plăcuță și returnează:
- Imaginea îmbunătățită (super-resolved)
- OCR pe imaginea originală (HR — High Resolution)
- OCR pe imaginea super-resolved (SR)

- Rulează pe portul **8001**
- Endpoint: `POST /enhance` — primește imagine, returnează `{ plate_hr, plate_sr, image }`

---

## 🔄 Pipeline-uri de Procesare

### 1. Pipeline Video Upload

```
Upload Video (MP4/MKV/AVI)
    │
    ▼
┌─────────────────────────────────────────┐
│ FRAME LOOP (la fiecare frame)           │
│                                         │
│  1. YOLO v26 → Detectare vehicule      │
│     ├── Tracking cu ByteTrack           │
│     └── Clase: car, motorcycle, bus,    │
│         truck                           │
│                                         │
│  2. YOLO Custom → Detectare plăcuțe    │
│     └── Asociere plăcuță↔vehicul       │
│         (centru plăcuță în bbox vehicul)│
│                                         │
│  3. Deskew (Hough Lines) → Corectare   │
│     unghi plăcuță                       │
│                                         │
│  4. CRNN OCR → Citire text             │
│     └── Classify: RO/STRĂIN            │
│                                         │
│  5. Voting System (per vehicul)         │
│     ├── Colectare citiri multiple       │
│     ├── min. 3 voturi identice          │
│     └── Prioritizare format RO valid    │
│                                         │
│  6. Best Crop Selection                 │
│     ├── Scor: sharpness (50%)           │
│     ├──        rezoluție  (30%)         │
│     └──        contrast   (20%)         │
│                                         │
│  7. Annotare frame (bboxes + text)      │
│  8. Send detection → Signaling Server   │
└─────────────────────────────────────────┘
    │
    ▼
Video procesat (H.264) + Sumar detecții
```

### 2. Pipeline Live Stream (RTSP/HLS/YouTube)

```
URL Stream (RTSP/YouTube/HLS/HTML cu embed)
    │
    ▼
┌─────────────────────────────────────┐
│  resolve_stream_url()               │
│  ├── YouTube/Twitch → yt-dlp        │
│  ├── HTML page → extract .m3u8      │
│  │   ├── datarhei/restreamer        │
│  │   ├── iframe embeds (recursiv)   │
│  │   └── pattern matching .m3u8     │
│  └── RTSP/direct → pass-through    │
└──────────┬──────────────────────────┘
           │
           ▼
┌─────────────────────────────────────┐
│  Background Thread (_stream_worker) │
│                                     │
│  - OpenCV VideoCapture              │
│  - Procesare la 1/3 frame-uri      │
│  - YOLO tracking + plate detection  │
│  - Upscale fallback (2x-4x) dacă   │
│    plăcuța nu se vede               │
│  - Debounce detecții (10s)          │
│  - MJPEG output cu annotări         │
│  - Auto-reconnect la deconectare   │
└──────────┬──────────────────────────┘
           │
           ▼
MJPEG Stream ──→ Browser (imagine live cu bboxes)
```

### 3. Pipeline Webcam (Frame Singur)

```
Capture frame din webcam/upload imagine
    │
    ▼
POST /process/frame (sr_mode=false)
    │
    ├──→ YOLO → Detectare vehicule (bboxes)
    ├──→ YOLO → Detectare plăcuțe (bboxes)
    ├──→ Deskew plate (Hough Lines)
    ├──→ CRNN OCR → text
    └──→ Send detection → Signaling
    │
    ▼
JSON { detections: [...], vehicles: [...] }
```

### 4. Pipeline Super Resolution (Enhance)

```
Upload imagine cu mașină / frame din video
    │
    ▼
POST /process/frame (sr_mode=true)
    │
    ├──→ YOLO → Detectare vehicul → CROP VEHICUL
    │        │
    │        ├──→ YOLO plăcuțe pe cropul vehiculului
    │        │
    │        └──→ WPODNet pe cropul vehiculului
    │                │
    │                └──→ Straightened plate crop
    │                        │
    │                        └──→ CRNN OCR → text
    │
    ▼
JSON {
  vehicle_crop_base64: "...",        ← crop mașină
  straightened_crop_base64: "...",   ← plăcuță îndreptată
  plate_text: "CJ12ABC",
  confidence: 0.85
}
    │
    ▼  (Frontend trimite straightened crop la LPSR)
    │
POST /enhance (LPSR Service :8001)
    │
    ▼
JSON {
  plate_hr: "CJ12ABC",     ← OCR pe original
  plate_sr: "CJ12ABC",     ← OCR pe super-resolved
  image: "base64..."        ← imagine îmbunătățită
}

┌──────────────────────────────────────────────────────┐
│          AFIȘARE PE FRONTEND (4 etape)                │
│                                                       │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────┐ │
│  │ Original │  │  Crop    │  │Straighten│  │  SR   │ │
│  │ (uploadat│  │ Vehicul  │  │  WPODNet │  │ LPSR  │ │
│  │  image)  │  │  (YOLO)  │  │ (plate)  │  │(enh.) │ │
│  └──────────┘  └──────────┘  └──────────┘  └──────┘ │
│                                                       │
│  OCR Original: CJ12ABC    OCR Super Resolution: ...   │
└──────────────────────────────────────────────────────┘
```

### 5. Pipeline RTSP-to-WebRTC Bridge

```
Cameră IP (RTSP)
    │
    ▼
┌───────────────────────────────────────┐
│  RTSPVideoTrack (aiortc)              │
│  - OpenCV citește RTSP frames         │
│  - Background thread la 15 FPS       │
│  - Resize la max 720p                │
│  - Convertire BGR→RGB→VideoFrame     │
└───────────┬───────────────────────────┘
            │
            ▼
┌───────────────────────────────────────┐
│  WebRTC PeerConnection               │
│  - SDP Offer → Signaling Server      │
│  - SDP Answer ← Browser              │
│  - ICE Candidates exchange            │
│  - Re-offer la fiecare watcher nou    │
└───────────┬───────────────────────────┘
            │
            ▼ (UDP, low latency)
        Browser (video element)
```

---

## 🧠 Modele AI

### 1. YOLOv11/v26 — Detectare Vehicule

| Proprietate | Valoare |
|-------------|---------|
| Model | `yolo26n.pt` (YOLOv26 Nano) |
| Clase | car (2), motorcycle (3), bus (5), truck (7) |
| Confidence | ≥ 0.30 |
| Tracker | ByteTrack (tracking multi-frame) |
| Input | Frame complet |
| Device | CUDA (GPU) / CPU fallback |

### 2. YOLO Custom — Detectare Plăcuțe

| Proprietate | Valoare |
|-------------|---------|
| Model | `plate_detector_yolo26m/weights/best.pt` |
| Antrenat pe | Dataset românesc custom (~3000+ imagini) |
| Confidence | ≥ 0.20 |
| Input | Cropul vehiculului (SR mode) sau frame complet |
| Output | Bounding box plăcuță |

### 3. WPODNet — Rectificare Plăcuțe (Warped Planar Object Detection)

| Proprietate | Valoare |
|-------------|---------|
| Model | `WPODNet-Pytorch/weights/wpodnet.pth` |
| Scop | Detectare colțuri plăcuță + transformare perspectivă |
| Input | Cropul vehiculului (imagine mai mare → succes mai bun) |
| Output | Plăcuță rectificată (straightened) 320×96 px |
| Fallback | `cv2.minAreaRect` + `getPerspectiveTransform` |
| Threshold | Confidence ≥ 0.6 (altfel fallback) |

### 4. CRNN — OCR Custom (Convolutional Recurrent Neural Network)

| Proprietate | Valoare |
|-------------|---------|
| Input | 320 × 96 × 1 (grayscale) |
| Output | Secvență de caractere (A-Z + 0-9) |
| Charset | 36 caractere + CTC blank = 37 clase |
| Loss | CTC Loss |

#### Arhitectura detaliată:

```
Input: (B, 1, 96, 320)
    │
    ▼
┌─────────────────────────────────────────────┐
│  CNN Feature Extractor (VGG-like, 6 blocuri)│
│                                             │
│  Block 1: Conv64  + BN + ReLU + MaxPool2×2 │
│           96×320 → 48×160                   │
│                                             │
│  Block 2: Conv128 + BN + ReLU + MaxPool2×2  │
│           48×160 → 24×80                    │
│                                             │
│  Block 3: Conv256×2 + BN + ReLU + MaxPool   │
│           24×80 → 12×80  (pool doar H)      │
│                                             │
│  Block 4: Conv512×2 + BN + ReLU + MaxPool   │
│           12×80 → 6×80   (pool doar H)      │
│           + Dropout 25%                     │
│                                             │
│  Block 5: Conv512 + BN + ReLU + MaxPool     │
│           6×80 → 2×80                       │
│           + Dropout 25%                     │
│                                             │
│  Block 6: Conv512 (kernel H=2) → 1×80      │
│           Collapse height to 1              │
└──────────────────┬──────────────────────────┘
                   │  (B, 512, 1, 80) → (80, B, 512)
                   ▼
┌─────────────────────────────────────────────┐
│  BiLSTM × 2 (Bidirectional LSTM)            │
│                                             │
│  Layer 1: BiLSTM(512 → 256×2) + Linear(256)│
│  Layer 2: BiLSTM(256 → 256×2) + Linear(37) │
│  + Dropout 30% între CNN și RNN             │
└──────────────────┬──────────────────────────┘
                   │  (80, B, 37)
                   ▼
          CTC Greedy Decode
                   │
                   ▼
            "CJ12ABC"
```

#### Dataset antrenare:
- **Surse:** dataset_HR (crop-uri high-res), PlatesMania (scrape-uri web)
- **Pregătire:** parsare label din filename, quality check (rezoluție, contrast, aspect ratio)
- **Standardizare:** resize la 320×96 grayscale cu padding centrat
- **Split:** 80% train / 10% val / 10% test
- **Augmentare:** blur Gaussian, noise, rotație, perspective warp, colour jitter
- **Optimizare:** Adam (lr=0.001), ReduceLROnPlateau, gradient clipping, early stopping

### 5. LPSR — Super Resolution

- **Serviciu extern** pe portul 8001
- Primește crop de plăcuță → returnează imagine îmbunătățită
- OCR pe ambele versiuni (HR / SR) pentru comparație

---

## 📐 Antrenare Model OCR (CRNN)

### Etapa 1 — Pregătire Dataset (`prepare_dataset.py`)
```bash
python ocr_model/prepare_dataset.py
```
- Parsează label-uri din numele fișierelor (ex: `poza_1000_RO_CJ_12_ABC_crop_0.png` → `CJ12ABC`)
- Verifică calitate (rezoluție min, contrast, aspect ratio)
- Standardizează la 320×96 grayscale
- Creează split-uri train/val/test (80/10/10)

### Etapa 2 — Augmentare (`augment_dataset.py`)
```bash
python ocr_model/augment_dataset.py
```
- Aplică degradări realiste: blur, noise, perspective warp
- Generează variante multiple per imagine

### Etapa 3 — Antrenare (`train.py`)
```bash
python ocr_model/train.py --epochs 50 --batch-size 32
```
- CTC Loss + Adam optimizer
- ReduceLROnPlateau scheduler
- Early stopping (patience=10)
- Checkpoint la fiecare 10 epochuri
- Evaluare automată pe test set cu best model

### Etapa 4 — Evaluare (`evaluate.py`)
```bash
python ocr_model/evaluate.py
```
- Character accuracy (per caracter)
- Plate accuracy (exact match)
- Matrice de confuzie pe caractere

---

## 🗄 Baza de Date

**PostgreSQL** cu schema:

| Tabel | Scop | Câmpuri Principale |
|-------|------|-------------------|
| `users` | Utilizatori | username, email, password (bcrypt), role (admin/user) |
| `cameras` | Camere IP | name, location, webrtc_url, rtsp_url, ip, is_active |
| `camera_permissions` | Permisiuni | user_id ↔ camera_id (many-to-many) |
| `plate_detections` | Detecții plăcuțe | camera_id, plate_text, confidence, image_path, vehicle_image_path |
| `lpsr_detections` | Detecții LPSR | plate_hr, plate_sr, source_type, image_sr_base64 |

---

## 🖥 Funcționalități Frontend

### Dashboard
- Grid de camere cu status live (activ/inactiv)
- Feed detecții recente în timp real (WebSocket)
- Crop-uri plăcuțe + vehicule afișate inline
- Butoane: upload video, cameră web, flux live, adăugare cameră (admin)

### Enhance (Super Resolution)
- **Tab Imagine:** upload imagine → afișare: original / crop vehicul (YOLO) / plăcuță straightened (WPODNet) / plăcuță SR (LPSR) + OCR rezultate
- **Tab Video:** procesare frame cu frame, afișare live a frame-ului curent cu bounding boxes, 3 crop-uri per detecție, statistici agregate, salvare batch în DB

### Clasificare plăcuțe
- **RO (verde):** format românesc valid, cu nume județ complet
- **Străin (portocaliu):** format valid dar non-românesc
- **Necunoscut (galben):** format invalid

### Sistem de autentificare
- JWT tokens cu expirare
- Roluri: admin / user
- Admin: CRUD camere, gestionare permisiuni, administrare utilizatori
- User: vizualizare camere permise, detecții proprii

---

## ☸ Deployment (Kubernetes)

Sistemul include **manifeste Kubernetes** complete pentru deployment în cluster:

| Manifest | Component |
|----------|-----------|
| `00-namespace.yaml` | Namespace `lpr-system` |
| `01-configmap.yaml` | Configurații (URL-uri servere, device AI) |
| `02-secrets.yaml` | Secrete (DB credentials, JWT secret) |
| `03-postgres.yaml` | PostgreSQL StatefulSet + PVC + Service |
| `04-signaling-server.yaml` | Signaling Deployment + Service |
| `05-frontend.yaml` | Frontend Deployment + Service |
| `06-ingress.yaml` | Ingress cu TLS + routing |
| `07-ai-server.yaml` | AI Server Deployment (GPU) + Service |

### Scripturi:
- `deploy.sh` — Deploy complet al întregului stack
- `cleanup.sh` — Cleanup complet

### Docker:
Fiecare componentă are un `Dockerfile`:
- **AI Server GPU:** `nvidia/cuda:12.6.3-runtime-ubuntu24.04` + PyTorch cu CUDA 12.4
- **Signaling:** Node.js slim
- **Frontend:** Next.js cu build multi-stage

---

## 🛠 Tehnologii Folosite

### Backend & AI

| Tehnologie | Versiune | Scop |
|------------|----------|------|
| **Python** | 3.x | Limbaj AI Server |
| **FastAPI** | ≥ 0.115 | Framework API AI Server |
| **Uvicorn** | ≥ 0.30 | ASGI server |
| **PyTorch** | ≥ 2.0 (CUDA 12.4) | Framework deep learning |
| **Ultralytics YOLO** | ≥ 8.3 | Detectare vehicule + plăcuțe |
| **OpenCV** | ≥ 4.8 | Procesare imagini, video I/O |
| **NumPy** | ≥ 1.24 | Operații pe arrays/imagini |
| **Pillow (PIL)** | — | Text Unicode pe imagini |
| **aiortc** | — | WebRTC server-side |
| **yt-dlp** | ≥ 2024 | Rezolvare stream-uri YouTube/Twitch |
| **httpx** | ≥ 0.27 | Client HTTP async |
| **Node.js** | LTS | Limbaj Signaling Server |
| **Express** | 5.x | Framework REST API |
| **PostgreSQL** | 15+ | Bază de date relațională |
| **WebSocket (ws)** | 8.x | Comunicare real-time |
| **JWT** | — | Autentificare tokens |
| **bcryptjs** | — | Hashing parole |

### Frontend

| Tehnologie | Versiune | Scop |
|------------|----------|------|
| **Next.js** | 16 | Framework React full-stack |
| **React** | 19 | UI library |
| **TypeScript** | 5 | Tipare statice |
| **TailwindCSS** | 4 | Styling utility-first |
| **WebRTC** | Nativ | Streaming video peer-to-peer |
| **Canvas API** | Nativ | Procesare imagini client-side |

### DevOps & Infrastructure

| Tehnologie | Scop |
|------------|------|
| **Docker** | Containerizare |
| **NVIDIA CUDA** | Accelerare GPU |
| **Kubernetes** | Orchestrare containere |
| **ffmpeg** | Re-encoding video H.264 |
| **ByteTrack** | Multi-object tracking |

---

## 📂 Structura Proiectului

```
web/
├── lpr-frontend/               # Next.js 16 Frontend
│   ├── src/
│   │   ├── app/
│   │   │   ├── dashboard/      # Dashboard principal
│   │   │   ├── enhance/        # Super Resolution page
│   │   │   ├── admin/          # Administrare (admin only)
│   │   │   ├── login/          # Autentificare
│   │   │   ├── register/       # Înregistrare
│   │   │   ├── profile/        # Profil utilizator
│   │   │   └── videos/         # Videoclipuri procesate
│   │   ├── components/
│   │   │   ├── CameraView.tsx          # Vizualizare cameră WebRTC
│   │   │   ├── VideoProcessModal.tsx   # Upload + procesare video
│   │   │   ├── WebcamProcessModal.tsx  # Captură webcam
│   │   │   ├── LiveStreamModal.tsx     # Flux live (stream URL)
│   │   │   ├── DetectionDetailModal.tsx# Detalii detecție
│   │   │   ├── AddCameraModal.tsx      # Adăugare cameră (admin)
│   │   │   ├── EditCameraModal.tsx     # Editare cameră (admin)
│   │   │   ├── Navbar.tsx              # Bară navigare
│   │   │   └── AnimatedBackground.tsx  # Fundal animat
│   │   └── lib/
│   │       ├── api.ts           # Client API (REST + LPSR)
│   │       ├── socket.ts        # Client WebSocket
│   │       └── webrtc.ts        # Client WebRTC
│   ├── package.json
│   └── Dockerfile
│
├── lpr-signaling/              # Node.js Signaling Server
│   ├── src/
│   │   ├── server.js           # Entry point
│   │   ├── routes/
│   │   │   ├── auth.routes.js  # Auth API (login, register, profile)
│   │   │   ├── cameras.routes.js # Cameras CRUD + permisiuni
│   │   │   ├── ai.routes.js    # Proxy AI server + detecții
│   │   │   └── lpsr.routes.js  # LPSR detecții CRUD
│   │   ├── websocket/
│   │   │   ├── ws.server.js    # WebSocket hub
│   │   │   └── handlers/       # login, register, watch, sdp, aiResult
│   │   ├── services/
│   │   │   ├── db.service.js   # PostgreSQL connection pool
│   │   │   └── auth.service.js # JWT helper
│   │   └── middleware/         # Auth middleware
│   ├── init-db/
│   │   └── 01-init.sql         # Schema PostgreSQL + date test
│   ├── package.json
│   └── Dockerfile
│
├── lpr-ai/                     # Python AI Processing Server
│   ├── server_ai/
│   │   ├── __init__.py         # FastAPI app + lifespan
│   │   ├── core/
│   │   │   ├── config.py       # Configurări (paths, thresholds)
│   │   │   ├── models.py       # Încărcare modele (YOLO, CRNN, WPOD)
│   │   │   ├── processing.py   # Preprocesare (deskew, align, classify)
│   │   │   └── detection.py    # Trimitere detecții + encode base64
│   │   └── routes/
│   │       ├── webcam.py       # POST /process/frame
│   │       ├── video.py        # POST /process/video
│   │       ├── livestream.py   # Stream live processing
│   │       └── rtsp_bridge.py  # RTSP → WebRTC bridge
│   ├── ocr_model/
│   │   ├── model.py            # Arhitectura CRNN
│   │   ├── train.py            # Script antrenare
│   │   ├── evaluate.py         # Script evaluare
│   │   ├── prepare_dataset.py  # Pregătire dataset
│   │   ├── augment_dataset.py  # Augmentare date
│   │   ├── dataset_loader.py   # PyTorch DataLoader
│   │   └── dataset/            # Imagini + split-uri
│   ├── WPODNet-Pytorch/        # WPODNet (submodul)
│   │   ├── wpodnet/
│   │   │   ├── model.py        # Arhitectura WPODNet
│   │   │   └── backend.py      # Predictor + Prediction
│   │   └── weights/
│   │       └── wpodnet.pth     # Weights WPODNet
│   ├── procesare.py            # Script standalone procesare video
│   ├── requirements.txt        # Dependențe CPU
│   ├── requirements-gpu.txt    # Dependențe GPU (CUDA)
│   ├── Dockerfile              # Docker CPU
│   └── Dockerfile.gpu          # Docker GPU (NVIDIA CUDA 12.6)
│
└── k8s/                        # Kubernetes Manifests
    ├── 00-namespace.yaml
    ├── 01-configmap.yaml
    ├── 02-secrets.yaml
    ├── 03-postgres.yaml
    ├── 04-signaling-server.yaml
    ├── 05-frontend.yaml
    ├── 06-ingress.yaml
    ├── 07-ai-server.yaml
    ├── deploy.sh
    └── cleanup.sh
```

---

## 🚀 Instalare și Rulare

### Cerințe:
- **Node.js** ≥ 18 (pentru frontend + signaling)
- **Python** ≥ 3.10 (pentru AI server)
- **PostgreSQL** ≥ 15
- **NVIDIA GPU** + CUDA 12.x (opțional, pentru accelerare)

### 1. Baza de date
```bash
# Pornim PostgreSQL și inițializăm schema
psql -U postgres -f lpr-signaling/init-db/01-init.sql
```

### 2. Signaling Server
```bash
cd lpr-signaling
cp .env.example .env    # Editează cu credențialele DB
npm install
npm run dev             # Pornește pe :8080
```

### 3. AI Server
```bash
cd lpr-ai
pip install -r requirements-gpu.txt  # sau requirements.txt pentru CPU
python -m uvicorn server_ai:app --host 0.0.0.0 --port 8000
```

### 4. Frontend
```bash
cd lpr-frontend
npm install
npm run dev             # Pornește pe :3000
```

### 5. LPSR Service (opțional)
```bash
# Pornește serviciul LPSR pe portul 8001
# (configurare separată)
```

### Cu Docker Compose:
```bash
cd lpr-signaling
docker-compose up -d    # PostgreSQL + Signaling

# AI Server (GPU)
cd ../lpr-ai
docker build -f Dockerfile.gpu -t lpr-ai:gpu .
docker run --gpus all -p 8000:8000 lpr-ai:gpu
```

### Cu Kubernetes:
```bash
cd k8s
./deploy.sh
```

---

## 📊 Rezumat Numeric

| Componentă | Fișiere Cod | Limbaj Principal |
|------------|-------------|-----------------|
| Frontend | ~20 componente TSX | TypeScript/React |
| Signaling | ~12 module JS | Node.js/Express |
| AI Server | ~10 module Python | Python/FastAPI |
| OCR Model | ~6 scripturi Python | PyTorch |
| K8s | 10 manifeste YAML | YAML |
| **Total** | **~58 fișiere** | **Multi-stack** |

| Model AI | Parametri | Dimensiune |
|----------|-----------|------------|
| YOLOv26n (vehicule) | ~5.5M | 5.5 MB |
| YOLO Custom (plăcuțe) | ~5.5M | 5.5 MB |
| CRNN OCR | ~30M | 30 MB |
| WPODNet | — | weights/wpodnet.pth |

---

*Proiect de licență — Sistem de Recunoaștere Automată a Numerelor de Înmatriculare*
