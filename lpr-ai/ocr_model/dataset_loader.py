"""
Dataset Loader pentru CRNN OCR
===============================
PyTorch Dataset + DataLoader pentru imagini placuțe + label-uri CTC.
"""

import os
import cv2
import torch
from torch.utils.data import Dataset, DataLoader
import numpy as np

from model import CHARSET, encode_label

# ─── CONFIGURARE ──────────────────────────────────────────────
TARGET_W, TARGET_H = 320, 96


class PlateDataset(Dataset):
    """
    Dataset pentru imagini de plăcuțe cu label-uri text.

    Format labels file (train.txt / val.txt / test.txt):
        img_00001.png CJ12ABC
        img_00002.png B123XYZ
        ../images_aug/aug_00001_00.png CJ12ABC  (pentru augmentate)
    """

    def __init__(self, labels_file, images_dir=None):
        """
        Args:
            labels_file: path către fișierul cu labels
            images_dir: directorul cu imagini (default: deducere din labels_file)
        """
        self.labels_file = labels_file
        self.base_dir = os.path.dirname(labels_file)

        if images_dir is None:
            self.images_dir = os.path.join(self.base_dir, "images")
        else:
            self.images_dir = images_dir

        # Citire entries
        self.entries = []
        with open(labels_file, "r") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                parts = line.split(" ", 1)
                if len(parts) != 2:
                    continue
                img_name, label = parts
                # Verificare label valid
                if all(c in CHARSET for c in label) and len(label) >= 4:
                    self.entries.append((img_name, label))

        print(f"  [{os.path.basename(labels_file)}] {len(self.entries)} samples încărcate")

    def __len__(self):
        return len(self.entries)

    def __getitem__(self, idx):
        img_name, label = self.entries[idx]

        # Determinare path complet
        if img_name.startswith("../") or img_name.startswith("images_aug/"):
            # Path relativ la dataset dir (augmentate)
            img_path = os.path.join(self.base_dir, img_name)
        else:
            img_path = os.path.join(self.images_dir, img_name)

        # Citire imagine
        img = cv2.imread(img_path, cv2.IMREAD_GRAYSCALE)
        if img is None:
            # Fallback: imagine neagră + label vid
            img = np.zeros((TARGET_H, TARGET_W), dtype=np.uint8)
            label = CHARSET[0] * 4  # placeholder

        # Resize dacă e nevoie
        if img.shape[:2] != (TARGET_H, TARGET_W):
            img = cv2.resize(img, (TARGET_W, TARGET_H))

        # Normalizare [0, 1] și conversie tensor
        img = img.astype(np.float32) / 255.0
        img_tensor = torch.FloatTensor(img).unsqueeze(0)  # (1, H, W)

        # Encode label
        label_encoded = encode_label(label)
        label_tensor = torch.IntTensor(label_encoded)
        label_length = len(label_encoded)

        return img_tensor, label_tensor, label_length, label


def collate_fn(batch):
    """
    Custom collate pentru batches cu label-uri de lungimi diferite.
    CTC Loss necesită label-uri concatenate + lengths.
    """
    images, labels, label_lengths, raw_labels = zip(*batch)

    # Stack imagini (toate au aceeași dimensiune)
    images = torch.stack(images, 0)  # (B, 1, H, W)

    # Concatenare label-uri (pentru CTC)
    labels = torch.cat(labels, 0)  # (sum of lengths,)

    # Lengths ca tensor
    label_lengths = torch.IntTensor(label_lengths)

    return images, labels, label_lengths, raw_labels


def get_dataloaders(dataset_dir, batch_size=32, num_workers=4, use_augmented=True):
    """
    Creează DataLoader-ele pentru train, val și test.

    Args:
        dataset_dir: directorul cu dataset-ul (conține images/, *.txt)
        batch_size: dimensiune batch
        num_workers: workers pentru DataLoader
        use_augmented: dacă True, folosește train_augmented.txt

    Returns:
        (train_loader, val_loader, test_loader)
    """
    if use_augmented:
        train_file = os.path.join(dataset_dir, "train_augmented.txt")
        if not os.path.exists(train_file):
            print("  [!] train_augmented.txt nu există, folosesc train.txt")
            train_file = os.path.join(dataset_dir, "train.txt")
    else:
        train_file = os.path.join(dataset_dir, "train.txt")

    val_file = os.path.join(dataset_dir, "val.txt")
    test_file = os.path.join(dataset_dir, "test.txt")

    train_set = PlateDataset(train_file)
    val_set = PlateDataset(val_file)
    test_set = PlateDataset(test_file)

    train_loader = DataLoader(
        train_set, batch_size=batch_size, shuffle=True,
        num_workers=num_workers, collate_fn=collate_fn,
        pin_memory=True, drop_last=True,
    )
    val_loader = DataLoader(
        val_set, batch_size=batch_size, shuffle=False,
        num_workers=num_workers, collate_fn=collate_fn,
        pin_memory=True,
    )
    test_loader = DataLoader(
        test_set, batch_size=batch_size, shuffle=False,
        num_workers=num_workers, collate_fn=collate_fn,
        pin_memory=True,
    )

    return train_loader, val_loader, test_loader


if __name__ == "__main__":
    dataset_dir = os.path.join(os.path.dirname(__file__), "dataset")
    train_loader, val_loader, test_loader = get_dataloaders(
        dataset_dir, batch_size=8, num_workers=0, use_augmented=False
    )

    # Test un batch
    for images, labels, label_lengths, raw_labels in train_loader:
        print(f"\nBatch test:")
        print(f"  Images: {images.shape}")
        print(f"  Labels (concatenated): {labels.shape}")
        print(f"  Label lengths: {label_lengths}")
        print(f"  Raw labels: {raw_labels[:5]}")
        break
