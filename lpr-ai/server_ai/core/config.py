"""
core/config.py — Environment configuration & constants
"""
import os
from pathlib import Path

# Load .env from lpr-ai directory if present
try:
    from dotenv import load_dotenv
    _env_path = Path(__file__).resolve().parents[3] / '.env'
    if _env_path.exists():
        load_dotenv(_env_path)
except ImportError:
    pass

# Output directory
OUTPUT_DIR = os.environ.get('OUTPUT_DIR', '/tmp/lpr_outputs')
os.makedirs(OUTPUT_DIR, exist_ok=True)

# Signaling server
SIGNALING_URL = os.environ.get('SIGNALING_URL', 'http://signaling-service:8080')

# Model paths
YOLO_VEHICLE_MODEL = os.environ.get('YOLO_VEHICLE_MODEL', 'yolo26n.pt')
YOLO_PLATE_MODEL = os.environ.get(
    'YOLO_PLATE_MODEL',
    'runs/detect/Proiect_LPR/model_placute_v13/weights/best.pt'
)
CRNN_MODEL_PATH = os.environ.get(
    'CRNN_MODEL_PATH',
    os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))),
                 'model_colab.pth')
)

CRNN_IMG_W = 320
CRNN_IMG_H = 96
PLATE_CONF_THRESHOLD = float(os.environ.get('PLATE_CONF_THRESHOLD', '0.20'))
DEVICE = os.environ.get('AI_DEVICE', 'auto')

WPODNET_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), 'WPODNet-Pytorch')
WPOD_MODEL_PATH = os.path.join(WPODNET_DIR, 'weights', 'wpodnet.pth')

# Debug: save plate crops to this dir
CROP_DEBUG_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), 'crop_debug_live')
os.makedirs(CROP_DEBUG_DIR, exist_ok=True)

# Romanian county codes
JUDETE_RO = {
    'AB', 'AR', 'AG', 'BC', 'BH', 'BN', 'BT', 'BV', 'BR', 'BZ',
    'CS', 'CL', 'CJ', 'CT', 'CV', 'DB', 'DJ', 'GL', 'GR', 'GJ',
    'HR', 'HD', 'IL', 'IS', 'IF', 'MM', 'MH', 'MS', 'NT', 'OT',
    'PH', 'SM', 'SJ', 'SB', 'SV', 'TR', 'TM', 'TL', 'VS', 'VL',
    'VN',
}

JUDETE_NUMERE = {
    'AB': 'Alba', 'AR': 'Arad', 'AG': 'Arges', 'BC': 'Bacau',
    'BH': 'Bihor', 'BN': 'Bistrita-Nasaud', 'BT': 'Botosani',
    'BV': 'Brasov', 'BR': 'Braila', 'BZ': 'Buzau', 'CS': 'Caras-Severin',
    'CL': 'Calarasi', 'CJ': 'Cluj', 'CT': 'Constanta', 'CV': 'Covasna',
    'DB': 'Dambovita', 'DJ': 'Dolj', 'GL': 'Galati', 'GR': 'Giurgiu',
    'GJ': 'Gorj', 'HR': 'Harghita', 'HD': 'Hunedoara', 'IL': 'Ialomita',
    'IS': 'Iasi', 'IF': 'Ilfov', 'MM': 'Maramures', 'MH': 'Mehedinti',
    'MS': 'Mures', 'NT': 'Neamt', 'OT': 'Olt', 'PH': 'Prahova',
    'SM': 'Satu Mare', 'SJ': 'Salaj', 'SB': 'Sibiu', 'SV': 'Suceava',
    'TR': 'Teleorman', 'TM': 'Timis', 'TL': 'Tulcea', 'VS': 'Vaslui',
    'VL': 'Valcea', 'VN': 'Vrancea', 'B': 'Bucuresti',
}
