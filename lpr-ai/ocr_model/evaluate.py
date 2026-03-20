"""
ETAPA 3 — Evaluare Model CRNN vs EasyOCR
==========================================
Compară performanța modelului CRNN antrenat cu EasyOCR pe test set.

Utilizare:
    conda run -n lpr python ocr_model/evaluate.py
    conda run -n lpr python ocr_model/evaluate.py --show-errors 20
"""

import os
import sys
import argparse
import cv2
import numpy as np
import torch
import torch.nn as nn
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(__file__))

from model import CRNN, NUM_CLASSES, CHARSET, decode_batch
from dataset_loader import get_dataloaders, PlateDataset

# ─── CONFIGURARE ──────────────────────────────────────────────
DATASET_DIR = os.path.join(os.path.dirname(__file__), "dataset")
CHECKPOINTS_DIR = os.path.join(os.path.dirname(__file__), "checkpoints")
BEST_MODEL_PATH = os.path.join(CHECKPOINTS_DIR, "best_model.pth")


def levenshtein_distance(s1, s2):
    """Calculează distanța Levenshtein între două string-uri."""
    if len(s1) < len(s2):
        return levenshtein_distance(s2, s1)
    if len(s2) == 0:
        return len(s1)

    prev_row = range(len(s2) + 1)
    for i, c1 in enumerate(s1):
        curr_row = [i + 1]
        for j, c2 in enumerate(s2):
            insertions = prev_row[j + 1] + 1
            deletions = curr_row[j] + 1
            substitutions = prev_row[j] + (c1 != c2)
            curr_row.append(min(insertions, deletions, substitutions))
        prev_row = curr_row

    return prev_row[-1]


def evaluate_crnn(model, loader, device):
    """Evaluează modelul CRNN pe un DataLoader."""
    model.eval()
    all_preds = []
    all_targets = []

    with torch.no_grad():
        for images, labels, label_lengths, raw_labels in loader:
            images = images.to(device)
            log_probs = model(images)
            log_probs = nn.functional.log_softmax(log_probs, dim=2)
            preds = decode_batch(log_probs)
            all_preds.extend(preds)
            all_targets.extend(raw_labels)

    return all_preds, all_targets


def evaluate_easyocr(test_file, images_dir):
    """Evaluează EasyOCR pe test set."""
    import easyocr
    reader = easyocr.Reader(["en"], gpu=True)

    all_preds = []
    all_targets = []

    with open(test_file, "r") as f:
        entries = [line.strip().split(" ", 1) for line in f if line.strip()]

    print(f"  EasyOCR: evaluare pe {len(entries)} imagini...")

    for idx, (img_name, label) in enumerate(entries):
        img_path = os.path.join(images_dir, img_name)
        img = cv2.imread(img_path, cv2.IMREAD_GRAYSCALE)

        if img is None:
            all_preds.append("")
            all_targets.append(label)
            continue

        # EasyOCR
        results = reader.readtext(img, allowlist="ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
        if results:
            # Concatenăm toate detectările
            ocr_text = "".join([r[1] for r in results]).upper()
            # Curățare: doar A-Z, 0-9
            ocr_text = "".join(c for c in ocr_text if c in CHARSET)
        else:
            ocr_text = ""

        all_preds.append(ocr_text)
        all_targets.append(label)

        if (idx + 1) % 50 == 0:
            print(f"    {idx + 1}/{len(entries)}...")

    return all_preds, all_targets


def compute_detailed_metrics(predictions, targets):
    """Calculează metrici detaliate."""
    results = {
        "total": len(predictions),
        "exact_match": 0,
        "char_correct": 0,
        "char_total": 0,
        "edit_distance_sum": 0,
        "errors": [],  # [(pred, target)]
        "confusion": defaultdict(Counter),  # target_char -> pred_char -> count
        "by_length": defaultdict(lambda: {"total": 0, "correct": 0}),
    }

    for pred, target in zip(predictions, targets):
        # Exact match
        if pred == target:
            results["exact_match"] += 1

        # Character accuracy
        max_len = max(len(pred), len(target))
        for i in range(max_len):
            results["char_total"] += 1
            p = pred[i] if i < len(pred) else ""
            t = target[i] if i < len(target) else ""
            if p == t:
                results["char_correct"] += 1
            elif t and p:
                results["confusion"][t][p] += 1

        # Edit distance
        ed = levenshtein_distance(pred, target)
        results["edit_distance_sum"] += ed

        # Per-length stats
        length = len(target)
        results["by_length"][length]["total"] += 1
        if pred == target:
            results["by_length"][length]["correct"] += 1

        # Track errors
        if pred != target:
            results["errors"].append((pred, target))

    # Compute aggregates
    results["plate_accuracy"] = results["exact_match"] / max(results["total"], 1) * 100
    results["char_accuracy"] = results["char_correct"] / max(results["char_total"], 1) * 100
    results["avg_edit_distance"] = results["edit_distance_sum"] / max(results["total"], 1)

    return results


def print_report(name, metrics):
    """Afișează raportul de evaluare."""
    print(f"\n  {'─' * 50}")
    print(f"  {name}")
    print(f"  {'─' * 50}")
    print(f"  Total imagini:     {metrics['total']}")
    print(f"  Plate Accuracy:    {metrics['plate_accuracy']:.1f}% ({metrics['exact_match']}/{metrics['total']})")
    print(f"  Char Accuracy:     {metrics['char_accuracy']:.1f}%")
    print(f"  Avg Edit Distance: {metrics['avg_edit_distance']:.2f}")

    # Per-length
    print(f"\n  Accuracy per lungime label:")
    for length in sorted(metrics["by_length"]):
        d = metrics["by_length"][length]
        acc = d["correct"] / max(d["total"], 1) * 100
        print(f"    {length} chars: {acc:.1f}% ({d['correct']}/{d['total']})")

    # Top confusions
    if metrics["confusion"]:
        print(f"\n  Top confuzii caractere:")
        all_conf = []
        for target_c, pred_counts in metrics["confusion"].items():
            for pred_c, count in pred_counts.items():
                all_conf.append((count, target_c, pred_c))
        all_conf.sort(reverse=True)
        for count, t, p in all_conf[:15]:
            print(f"    '{t}' → '{p}': {count}x")


def main():
    parser = argparse.ArgumentParser(description="Evaluare CRNN vs EasyOCR")
    parser.add_argument("--show-errors", type=int, default=10, help="Câte erori să afișeze")
    parser.add_argument("--no-easyocr", action="store_true", help="Sari peste EasyOCR")
    parser.add_argument("--model", type=str, default=BEST_MODEL_PATH, help="Path model CRNN")
    args = parser.parse_args()

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    print(f"\n{'=' * 60}")
    print(f"  EVALUARE — CRNN vs EasyOCR")
    print(f"{'=' * 60}")

    # ─── EVALUARE CRNN ───────────────────────────────────────
    if os.path.exists(args.model):
        print(f"\n  Încărcare model CRNN: {args.model}")
        model = CRNN(NUM_CLASSES).to(device)
        checkpoint = torch.load(args.model, map_location=device)
        model.load_state_dict(checkpoint["model_state_dict"])
        print(f"  Epoch: {checkpoint.get('epoch', '?')}")
        print(f"  Val loss la salvare: {checkpoint.get('best_val_loss', '?')}")

        _, _, test_loader = get_dataloaders(
            DATASET_DIR, batch_size=32, num_workers=4, use_augmented=False
        )

        print(f"\n  Evaluare CRNN pe test set...")
        crnn_preds, crnn_targets = evaluate_crnn(model, test_loader, device)
        crnn_metrics = compute_detailed_metrics(crnn_preds, crnn_targets)
        print_report("CRNN (Model Propriu)", crnn_metrics)

        # Afișare erori
        if args.show_errors > 0 and crnn_metrics["errors"]:
            print(f"\n  Primele {min(args.show_errors, len(crnn_metrics['errors']))} erori CRNN:")
            for i, (pred, target) in enumerate(crnn_metrics["errors"][:args.show_errors]):
                print(f"    {target} → {pred}")
    else:
        print(f"  [!] Model CRNN nu există: {args.model}")
        print(f"  Rulează mai întâi train.py!")
        crnn_metrics = None

    # ─── EVALUARE EASYOCR ────────────────────────────────────
    if not args.no_easyocr:
        test_file = os.path.join(DATASET_DIR, "test.txt")
        images_dir = os.path.join(DATASET_DIR, "images")

        print(f"\n  Evaluare EasyOCR pe test set...")
        easyocr_preds, easyocr_targets = evaluate_easyocr(test_file, images_dir)
        easyocr_metrics = compute_detailed_metrics(easyocr_preds, easyocr_targets)
        print_report("EasyOCR", easyocr_metrics)

        # Afișare erori
        if args.show_errors > 0 and easyocr_metrics["errors"]:
            print(f"\n  Primele {min(args.show_errors, len(easyocr_metrics['errors']))} erori EasyOCR:")
            for i, (pred, target) in enumerate(easyocr_metrics["errors"][:args.show_errors]):
                print(f"    {target} → {pred}")

        # ─── COMPARAȚIE ──────────────────────────────────────
        if crnn_metrics:
            print(f"\n{'=' * 60}")
            print(f"  COMPARAȚIE FINALĂ")
            print(f"{'=' * 60}")
            print(f"  {'Metric':<25} | {'CRNN':>10} | {'EasyOCR':>10}")
            print(f"  {'-' * 50}")
            print(f"  {'Plate Accuracy':<25} | {crnn_metrics['plate_accuracy']:>9.1f}% | {easyocr_metrics['plate_accuracy']:>9.1f}%")
            print(f"  {'Char Accuracy':<25} | {crnn_metrics['char_accuracy']:>9.1f}% | {easyocr_metrics['char_accuracy']:>9.1f}%")
            print(f"  {'Avg Edit Distance':<25} | {crnn_metrics['avg_edit_distance']:>10.2f} | {easyocr_metrics['avg_edit_distance']:>10.2f}")
            print(f"{'=' * 60}")
    else:
        print("\n  [Skipped] EasyOCR evaluation")


if __name__ == "__main__":
    main()
