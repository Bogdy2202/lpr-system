"""
ETAPA 3 — Training CRNN OCR Model
===================================
Antrenare model CRNN cu CTC Loss pe dataset-ul de plăcuțe românești.

Utilizare:
    conda run -n lpr python ocr_model/train.py --epochs 50
    conda run -n lpr python ocr_model/train.py --epochs 50 --no-augmented  # fără augmentare
"""

import os
import sys
import time
import argparse
import torch
import torch.nn as nn
import torch.optim as optim
from torch.optim.lr_scheduler import ReduceLROnPlateau

# Add parent to path for imports
sys.path.insert(0, os.path.dirname(__file__))

from model import CRNN, NUM_CLASSES, decode_batch
from dataset_loader import get_dataloaders

# ─── CONFIGURARE ──────────────────────────────────────────────
DATASET_DIR = os.path.join(os.path.dirname(__file__), "dataset")
CHECKPOINTS_DIR = os.path.join(os.path.dirname(__file__), "checkpoints")


def compute_metrics(predictions, targets):
    """
    Calculează:
        - char_accuracy: procent caractere corecte (Levenshtein-based)
        - plate_accuracy: procent plăcuțe exact match
    """
    correct_plates = 0
    total_chars = 0
    correct_chars = 0

    for pred, target in zip(predictions, targets):
        # Plate accuracy (exact match)
        if pred == target:
            correct_plates += 1

        # Character accuracy (per-character comparison)
        max_len = max(len(pred), len(target))
        if max_len == 0:
            continue

        for i in range(max_len):
            total_chars += 1
            if i < len(pred) and i < len(target) and pred[i] == target[i]:
                correct_chars += 1

    plate_acc = correct_plates / max(len(predictions), 1) * 100
    char_acc = correct_chars / max(total_chars, 1) * 100

    return char_acc, plate_acc


def train_one_epoch(model, loader, criterion, optimizer, device):
    """Antrenare pe un epoch."""
    model.train()
    total_loss = 0
    all_preds = []
    all_targets = []
    n_batches = 0

    for images, labels, label_lengths, raw_labels in loader:
        images = images.to(device)
        labels = labels.to(device)
        label_lengths = label_lengths.to(device)

        # Forward
        log_probs = model(images)  # (T, B, C)
        T, B, C = log_probs.shape

        # CTC Loss necesită log_softmax
        log_probs = nn.functional.log_softmax(log_probs, dim=2)

        # Input lengths (toate sunt T)
        input_lengths = torch.IntTensor([T] * B).to(device)

        # Compute loss
        loss = criterion(log_probs, labels, input_lengths, label_lengths)

        # Backward
        optimizer.zero_grad()
        loss.backward()

        # Gradient clipping
        torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=5.0)

        optimizer.step()

        total_loss += loss.item()
        n_batches += 1

        # Decode predictions (greedy) pentru metrici
        preds = decode_batch(log_probs.detach())
        all_preds.extend(preds)
        all_targets.extend(raw_labels)

    avg_loss = total_loss / max(n_batches, 1)
    char_acc, plate_acc = compute_metrics(all_preds, all_targets)

    return avg_loss, char_acc, plate_acc


def validate(model, loader, criterion, device):
    """Validare pe un epoch."""
    model.eval()
    total_loss = 0
    all_preds = []
    all_targets = []
    n_batches = 0

    with torch.no_grad():
        for images, labels, label_lengths, raw_labels in loader:
            images = images.to(device)
            labels = labels.to(device)
            label_lengths = label_lengths.to(device)

            log_probs = model(images)
            T, B, C = log_probs.shape
            log_probs = nn.functional.log_softmax(log_probs, dim=2)

            input_lengths = torch.IntTensor([T] * B).to(device)
            loss = criterion(log_probs, labels, input_lengths, label_lengths)

            total_loss += loss.item()
            n_batches += 1

            preds = decode_batch(log_probs)
            all_preds.extend(preds)
            all_targets.extend(raw_labels)

    avg_loss = total_loss / max(n_batches, 1)
    char_acc, plate_acc = compute_metrics(all_preds, all_targets)

    return avg_loss, char_acc, plate_acc


def main():
    parser = argparse.ArgumentParser(description="Training CRNN OCR")
    parser.add_argument("--epochs", type=int, default=50, help="Număr epochuri")
    parser.add_argument("--batch-size", type=int, default=32, help="Batch size")
    parser.add_argument("--lr", type=float, default=0.001, help="Learning rate")
    parser.add_argument("--workers", type=int, default=4, help="DataLoader workers")
    parser.add_argument("--no-augmented", action="store_true", help="Nu folosi date augmentate")
    parser.add_argument("--patience", type=int, default=10, help="Early stopping patience")
    parser.add_argument("--resume", type=str, default=None, help="Path checkpoint pt resume")
    args = parser.parse_args()

    # Device
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"\n{'=' * 60}")
    print(f"  ETAPA 3 — Training CRNN OCR")
    print(f"{'=' * 60}")
    print(f"  Device: {device}")
    if device.type == "cuda":
        print(f"  GPU: {torch.cuda.get_device_name(0)}")
        print(f"  VRAM: {torch.cuda.get_device_properties(0).total_memory / 1e9:.1f} GB")
    print(f"  Epochs: {args.epochs}")
    print(f"  Batch size: {args.batch_size}")
    print(f"  LR: {args.lr}")
    print(f"  Augmented: {not args.no_augmented}")
    print(f"{'=' * 60}\n")

    # Data
    print("  Încărcare date...")
    train_loader, val_loader, test_loader = get_dataloaders(
        DATASET_DIR,
        batch_size=args.batch_size,
        num_workers=args.workers,
        use_augmented=not args.no_augmented,
    )

    # Model
    model = CRNN(NUM_CLASSES).to(device)
    total_params = sum(p.numel() for p in model.parameters())
    print(f"\n  Model: CRNN ({total_params:,} parametri)")

    # Resume from checkpoint
    start_epoch = 0
    best_val_loss = float("inf")
    if args.resume and os.path.exists(args.resume):
        checkpoint = torch.load(args.resume, map_location=device)
        model.load_state_dict(checkpoint["model_state_dict"])
        start_epoch = checkpoint.get("epoch", 0)
        best_val_loss = checkpoint.get("best_val_loss", float("inf"))
        print(f"  Resumed from epoch {start_epoch}, best val loss: {best_val_loss:.4f}")

    # Loss, Optimizer, Scheduler
    criterion = nn.CTCLoss(blank=0, zero_infinity=True)
    optimizer = optim.Adam(model.parameters(), lr=args.lr, weight_decay=1e-5)
    scheduler = ReduceLROnPlateau(optimizer, mode="min", factor=0.5, patience=5)

    # Checkpoint dir
    os.makedirs(CHECKPOINTS_DIR, exist_ok=True)

    # ─── TRAINING LOOP ───────────────────────────────────────
    no_improve = 0
    best_plate_acc = 0

    print(f"\n  {'Epoch':>5} | {'Train Loss':>10} | {'Val Loss':>10} | {'Train Char%':>10} | {'Val Char%':>10} | {'Train Plate%':>11} | {'Val Plate%':>10} | {'LR':>8} | {'Time':>6}")
    print("  " + "-" * 105)

    for epoch in range(start_epoch, args.epochs):
        t0 = time.time()

        # Train
        train_loss, train_char_acc, train_plate_acc = train_one_epoch(
            model, train_loader, criterion, optimizer, device
        )

        # Validate
        val_loss, val_char_acc, val_plate_acc = validate(
            model, val_loader, criterion, device
        )

        # Scheduler step
        scheduler.step(val_loss)
        current_lr = optimizer.param_groups[0]["lr"]

        elapsed = time.time() - t0

        # Logging
        print(f"  {epoch + 1:>5} | {train_loss:>10.4f} | {val_loss:>10.4f} | {train_char_acc:>9.1f}% | {val_char_acc:>9.1f}% | {train_plate_acc:>10.1f}% | {val_plate_acc:>9.1f}% | {current_lr:>8.6f} | {elapsed:>5.1f}s")

        # Salvare best model
        is_best = val_loss < best_val_loss
        if is_best:
            best_val_loss = val_loss
            best_plate_acc = val_plate_acc
            no_improve = 0

            torch.save({
                "epoch": epoch + 1,
                "model_state_dict": model.state_dict(),
                "optimizer_state_dict": optimizer.state_dict(),
                "best_val_loss": best_val_loss,
                "val_char_acc": val_char_acc,
                "val_plate_acc": val_plate_acc,
            }, os.path.join(CHECKPOINTS_DIR, "best_model.pth"))
        else:
            no_improve += 1

        # Salvare checkpoint periodic
        if (epoch + 1) % 10 == 0:
            torch.save({
                "epoch": epoch + 1,
                "model_state_dict": model.state_dict(),
                "optimizer_state_dict": optimizer.state_dict(),
                "best_val_loss": best_val_loss,
            }, os.path.join(CHECKPOINTS_DIR, f"checkpoint_epoch_{epoch + 1}.pth"))

        # Early stopping
        if no_improve >= args.patience:
            print(f"\n  ⚠️  Early stopping! {args.patience} epochuri fără îmbunătățire.")
            break

    # ─── FINAL ────────────────────────────────────────────────
    print(f"\n{'=' * 60}")
    print(f"  TRAINING COMPLET")
    print(f"{'=' * 60}")
    print(f"  Best val loss:  {best_val_loss:.4f}")
    print(f"  Best plate acc: {best_plate_acc:.1f}%")
    print(f"  Model salvat:   {CHECKPOINTS_DIR}/best_model.pth")
    print(f"{'=' * 60}")

    # Evaluare pe test set cu best model
    print(f"\n  Evaluare pe TEST set cu best model...")
    best_ckpt = torch.load(os.path.join(CHECKPOINTS_DIR, "best_model.pth"), map_location=device)
    model.load_state_dict(best_ckpt["model_state_dict"])
    test_loss, test_char_acc, test_plate_acc = validate(model, test_loader, criterion, device)
    print(f"  Test Loss:       {test_loss:.4f}")
    print(f"  Test Char Acc:   {test_char_acc:.1f}%")
    print(f"  Test Plate Acc:  {test_plate_acc:.1f}%")


if __name__ == "__main__":
    main()
