#!/bin/bash
# ═══════════════════════════════════════════════════════════════
#  HAT Fine-Tuning Setup — Plăcuțe românești
#  Server: bogdan.gruia@10.13.0.102  ~/licenta/
# ═══════════════════════════════════════════════════════════════
#
#  RULARE:
#    bash hat_setup.sh
#
#  STRUCTURA FINALĂ:
#    ~/licenta/
#    ├── HAT/                          ← repo clonat
#    │   ├── hat/                      ← codul modelului
#    │   ├── options/train/            ← configs .yml
#    │   │   └── train_RealHAT_lpr.yml ← config-ul nostru custom
#    │   ├── experiments/
#    │   │   └── pretrained_models/
#    │   │       └── Real_HAT_GAN_SRx4.pth  ← checkpoint pretrained
#    │   └── datasets/
#    │       └── lpr_plates/
#    │           └── HR/               ← symlink către dataset_HR/
#    ├── dataset_HR/                   ← cropurile noastre (copiate cu scp)
#    └── ocr_colab.py                  ← filtrele de preprocessing
# ═══════════════════════════════════════════════════════════════

set -e
cd ~/licenta

echo "════════════════════════════════════════"
echo " PASUL 1 — Clonare repo HAT"
echo "════════════════════════════════════════"
git clone https://github.com/XPixelGroup/HAT
cd HAT

echo "════════════════════════════════════════"
echo " PASUL 2 — Instalare dependențe"
echo "════════════════════════════════════════"
# BasicSR 1.3.4.9 — versiunea exactă cerută de HAT
pip install basicsr==1.3.4.9
pip install -r requirements.txt
pip install gdown  # pentru descărcare Google Drive
python setup.py develop

echo "════════════════════════════════════════"
echo " PASUL 3 — Descărcare model pretrained"
echo "════════════════════════════════════════"
mkdir -p experiments/pretrained_models
cd experiments/pretrained_models

# Real_HAT_GAN_SRx4.pth — model pretrained pe imagini reale (baza noastră)
# Google Drive ID: 1HpmReFfoUqUbnAOQ7rvOeNU3uf_m69w0 (folder)
# Fișierul exact: Real_HAT_GAN_SRx4.pth
gdown --id 1tt2WvWCfCwsqkMkRiQFxmBIUFByUwkAF -O Real_HAT_GAN_SRx4.pth

# Dacă gdown nu funcționează, descarcă manual de la:
# https://drive.google.com/drive/folders/1HpmReFfoUqUbnAOQ7rvOeNU3uf_m69w0
# și pune fișierul în experiments/pretrained_models/

cd ~/licenta/HAT

echo "════════════════════════════════════════"
echo " PASUL 4 — Pregătire dataset"
echo "════════════════════════════════════════"
mkdir -p datasets/lpr_plates/HR
mkdir -p datasets/lpr_plates/val/HR

# Symlink către dataset_HR copiat cu scp
ln -sf ~/licenta/dataset_HR/* datasets/lpr_plates/HR/

# Separă ~100 imagini pentru validare (ultimele 100 din folder)
IMAGES=(datasets/lpr_plates/HR/*)
TOTAL=${#IMAGES[@]}
VAL_COUNT=100
START=$((TOTAL - VAL_COUNT))

echo "Total imagini: $TOTAL"
echo "Train: $START | Val: $VAL_COUNT"

for i in "${!IMAGES[@]}"; do
    if [ $i -ge $START ]; then
        cp "${IMAGES[$i]}" datasets/lpr_plates/val/HR/
    fi
done

# Generează meta_info pentru BasicSR
python scripts/data_preparation/generate_meta_info.py \
    --input datasets/lpr_plates/HR \
    --root datasets/lpr_plates \
    --meta_info datasets/lpr_plates/meta_info_HR.txt

echo "════════════════════════════════════════"
echo " PASUL 5 — Creare config fine-tuning"
echo "════════════════════════════════════════"
cat > options/train/train_RealHAT_lpr.yml << 'YAML'
# ── Config Fine-Tuning Real-HAT GAN pentru plăcuțe românești ──
name: RealHAT_GAN_lpr_finetune
model_type: RealESRGANModel
scale: 4
num_gpu: 1
manual_seed: 42

# ── Dataset ──────────────────────────────────────────────────
datasets:
  train:
    name: LPR_Plates_HR
    type: RealESRGANDataset
    dataroot_gt: datasets/lpr_plates/HR
    meta_info: datasets/lpr_plates/meta_info_HR.txt
    io_backend:
      type: disk

    gt_size: 128         # patch size (plăcuțele sunt mici, 128 e optim)
    use_hflip: true
    use_rot: false       # nu rotim — plăcuțele au orientare fixă

    # Degradare realistă on-the-fly (Real-ESRGAN style)
    blur_kernel_size: 21
    kernel_list: [iso, aniso, generalized_iso, generalized_aniso, plateau_iso, plateau_aniso, sinc]
    kernel_prob: [0.45, 0.25, 0.12, 0.03, 0.12, 0.03, 0.0]
    sinc_prob: 0.1
    blur_sigma: [0.2, 3]
    betag_range: [0.5, 4]
    betap_range: [1, 2]

    blur_kernel_size2: 21
    kernel_list2: [iso, aniso, generalized_iso, generalized_aniso, plateau_iso, plateau_aniso, sinc]
    kernel_prob2: [0.45, 0.25, 0.12, 0.03, 0.12, 0.03, 0.0]
    sinc_prob2: 0.1
    blur_sigma2: [0.2, 1.5]
    betag_range2: [0.5, 4]
    betap_range2: [1, 2]
    final_sinc_prob: 0.8

    use_shuffle: true
    num_worker_per_gpu: 4
    batch_size_per_gpu: 4       # 4 x patch 128 → ~8GB VRAM pe T4
    dataset_enlarge_ratio: 10   # repetă dataset de 10x per epocă
    prefetch_mode: ~

  val:
    name: LPR_Plates_Val
    type: PairedImageDataset
    dataroot_gt: datasets/lpr_plates/val/HR
    dataroot_lq: datasets/lpr_plates/val/HR   # placeholder, nu se folosește la val
    io_backend:
      type: disk

# ── Rețea Generator (HAT-S) ──────────────────────────────────
network_g:
  type: HAT
  upscale: 4
  in_chans: 3
  img_size: 64
  window_size: 16
  compress_ratio: 3
  squeeze_factor: 30
  conv_scale: 0.01
  overlap_ratio: 0.5
  img_range: 1.
  depths: [6, 6, 6, 6, 6, 6]
  embed_dim: 96             # HAT-S (mai mic → merge pe T4 16GB)
  num_heads: [6, 6, 6, 6, 6, 6]
  mlp_ratio: 2
  upsampler: pixelshuffle
  resi_connection: 1conv

# ── Rețea Discriminator (UNet) ───────────────────────────────
network_d:
  type: UNetDiscriminatorSN
  num_in_ch: 3
  num_feat: 64
  skip_connection: True

# ── Path — fine-tuning de la pretrained ──────────────────────
path:
  pretrain_network_g: experiments/pretrained_models/Real_HAT_GAN_SRx4.pth
  param_key_g: params_ema
  strict_load_g: false    # false pentru că HAT-S != HAT full
  resume_state: ~

# ── Training ─────────────────────────────────────────────────
train:
  ema_decay: 0.999
  optim_g:
    type: Adam
    lr: !!float 1e-4      # lr mai mic pentru fine-tuning (nu from scratch)
    weight_decay: 0
    betas: [0.9, 0.99]
  optim_d:
    type: Adam
    lr: !!float 1e-4
    weight_decay: 0
    betas: [0.9, 0.99]

  scheduler:
    type: MultiStepLR
    milestones: [20000, 35000, 45000]
    gamma: 0.5

  total_iter: 50000       # fine-tuning: 50k iters (nu 400k from scratch)
  warmup_iter: -1

  # Losses
  pixel_opt:
    type: L1Loss
    loss_weight: 1.0
    reduction: mean
  perceptual_opt:
    type: PerceptualLoss
    layer_weights:
      conv1_2: 0.1
      conv2_2: 0.1
      conv3_4: 1
      conv4_4: 1
      conv5_4: 1
    vgg_type: vgg19
    use_input_norm: true
    perceptual_weight: !!float 1.0
    style_weight: 0
    range_norm: false
    criterion: l1
  gan_opt:
    type: GANLoss
    gan_type: vanilla
    real_label_val: 1.0
    fake_label_val: 0.0
    loss_weight: !!float 1e-1

  net_d_iters: 1
  net_d_init_iters: 0

# ── Logging & Salvare ─────────────────────────────────────────
val:
  val_freq: !!float 5000
  save_img: true
  metrics:
    psnr:
      type: calculate_psnr
      crop_border: 4
      test_y_channel: false

logger:
  print_freq: 100
  save_checkpoint_freq: !!float 5000
  use_tb_logger: false

dist_params:
  backend: nccl
  port: 29500
YAML

echo ""
echo "════════════════════════════════════════"
echo " ✅ SETUP COMPLET!"
echo "════════════════════════════════════════"
echo ""
echo " Pornire antrenament:"
echo "   cd ~/licenta/HAT"
echo "   CUDA_VISIBLE_DEVICES=0 python hat/train.py -opt options/train/train_RealHAT_lpr.yml"
echo ""
echo " Monitorizare:"
echo "   tail -f experiments/RealHAT_GAN_lpr_finetune/train_*.log"
echo ""
