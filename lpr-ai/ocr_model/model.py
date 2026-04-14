"""
CRNN Model — CNN + BiLSTM + CTC
================================
Arhitectura pentru recunoașterea textului pe plăcuțele de înmatriculare.
Input: 320×96×1 grayscale → Output: secvență de caractere
"""

import torch
import torch.nn as nn


class CRNN(nn.Module):
    """
    CRNN (Convolutional Recurrent Neural Network) pentru OCR.

    Arhitectură:
        1. CNN (VGG-like) → extrage features spațiale
        2. Map2Seq → convertește feature map → secvență
        3. BiLSTM × 2 → modelează dependențe secvențiale
        4. Linear → proiecție pe charset (+ CTC blank)
    """

    def __init__(self, num_classes, input_channels=1):
        """
        Args:
            num_classes: numărul de clase (charset + 1 pentru CTC blank)
            input_channels: 1 pentru grayscale
        """
        super(CRNN, self).__init__()

        self.num_classes = num_classes

        # ─── CNN Feature Extractor (VGG-like) ─────────────────
        # Input: (B, 1, 96, 320)
        # Height: 96 → 48 → 24 → 12 → 6 → 2 → 1
        # Width:  320 → 160 → 80 → 80 → 80 → 80 → 80
        # Output: (B, 512, 1, 80)
        self.cnn = nn.Sequential(
            # Block 1: H96×W320 → H48×W160
            nn.Conv2d(input_channels, 64, 3, padding=1),
            nn.BatchNorm2d(64),
            nn.ReLU(inplace=True),
            nn.MaxPool2d(2, 2),

            # Block 2: H48×W160 → H24×W80
            nn.Conv2d(64, 128, 3, padding=1),
            nn.BatchNorm2d(128),
            nn.ReLU(inplace=True),
            nn.MaxPool2d(2, 2),

            # Block 3: H24×W80 → H12×W80
            nn.Conv2d(128, 256, 3, padding=1),
            nn.BatchNorm2d(256),
            nn.ReLU(inplace=True),
            nn.Conv2d(256, 256, 3, padding=1),
            nn.BatchNorm2d(256),
            nn.ReLU(inplace=True),
            nn.MaxPool2d((2, 1), (2, 1)),  # Pool doar pe H

            # Block 4: H12×W80 → H6×W80
            nn.Conv2d(256, 512, 3, padding=1),
            nn.BatchNorm2d(512),
            nn.ReLU(inplace=True),
            nn.Conv2d(512, 512, 3, padding=1),
            nn.BatchNorm2d(512),
            nn.ReLU(inplace=True),
            nn.MaxPool2d((2, 1), (2, 1)),  # Pool doar pe H
            nn.Dropout2d(0.25),

            # Block 5: H6×W80 → H2×W80
            nn.Conv2d(512, 512, 3, padding=1),
            nn.BatchNorm2d(512),
            nn.ReLU(inplace=True),
            nn.MaxPool2d((3, 1), (3, 1)),  # H: 6→2
            nn.Dropout2d(0.25),

            # Block 6: H2×W80 → H1×W80 (final collapse)
            nn.Conv2d(512, 512, (2, 1)),   # Conv cu kernel H=2 → colaps H la 1
            nn.BatchNorm2d(512),
            nn.ReLU(inplace=True),
        )

        self.cnn_dropout = nn.Dropout(0.3)

        # ─── BiLSTM ───────────────────────────────────────────
        self.rnn_input_size = 512  # canale din ultimul conv
        self.rnn_hidden = 256

        self.rnn = nn.Sequential(
            BidirectionalLSTM(self.rnn_input_size, self.rnn_hidden, self.rnn_hidden),
            BidirectionalLSTM(self.rnn_hidden, self.rnn_hidden, num_classes),
        )

    def forward(self, x):
        """
        Args:
            x: (B, 1, 96, 320) - batch de imagini grayscale

        Returns:
            (T, B, num_classes) - predicții per timestep pentru CTC
        """
        # CNN
        conv = self.cnn(x)  # (B, 512, 1, 80)

        # Map2Seq: (B, C, 1, W) → (B, C, W) → (W, B, C)
        b, c, h, w = conv.size()
        assert h == 1, f"CNN output height should be 1, got {h}"
        conv = conv.squeeze(2)       # (B, C, W)
        conv = conv.permute(2, 0, 1)  # (W, B, C) = (T, B, C)
        conv = self.cnn_dropout(conv)

        # BiLSTM
        output = self.rnn(conv)  # (T, B, num_classes)

        return output


class BidirectionalLSTM(nn.Module):
    """Un layer BiLSTM cu proiecție lineară."""

    def __init__(self, input_size, hidden_size, output_size):
        super(BidirectionalLSTM, self).__init__()
        self.rnn = nn.LSTM(input_size, hidden_size, bidirectional=True, batch_first=False)
        self.linear = nn.Linear(hidden_size * 2, output_size)

    def forward(self, x):
        """
        Args:
            x: (T, B, input_size)
        Returns:
            (T, B, output_size)
        """
        recurrent, _ = self.rnn(x)
        T, B, H = recurrent.size()
        t_rec = recurrent.view(T * B, H)
        output = self.linear(t_rec)
        output = output.view(T, B, -1)
        return output


# ─── UTILS ────────────────────────────────────────────────────

# Charset: A-Z + 0-9  (36 caractere) + blank CTC
CHARSET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
BLANK_IDX = 0  # CTC blank la index 0
NUM_CLASSES = len(CHARSET) + 1  # +1 pentru blank


def encode_label(text):
    """Convertește text → lista de indici (1-indexed, 0=blank)."""
    return [CHARSET.index(c) + 1 for c in text if c in CHARSET]


def decode_prediction(indices):
    """Decodifică predicția CTC (greedy) → text."""
    chars = []
    prev_idx = BLANK_IDX
    for idx in indices:
        if idx != BLANK_IDX and idx != prev_idx:
            if 0 < idx <= len(CHARSET):
                chars.append(CHARSET[idx - 1])
        prev_idx = idx
    return "".join(chars)


def decode_batch(log_probs):
    """
    Decodifică un batch de predicții CTC (greedy).

    Args:
        log_probs: (T, B, C) - log probabilities

    Returns:
        list[str] - texte decodate
    """
    # Greedy: alege cel mai probabil caracter la fiecare timestep
    _, max_indices = log_probs.max(2)  # (T, B)
    max_indices = max_indices.permute(1, 0)  # (B, T)

    texts = []
    for seq in max_indices:
        text = decode_prediction(seq.cpu().numpy())
        texts.append(text)
    return texts


if __name__ == "__main__":
    # Test rapid
    model = CRNN(NUM_CLASSES)
    print(f"Model CRNN creat: {NUM_CLASSES} clase (36 charset + blank)")
    print(f"Charset: {CHARSET}")

    # Test forward pass
    dummy = torch.randn(4, 1, 96, 320)
    output = model(dummy)
    print(f"Input:  {dummy.shape}")
    print(f"Output: {output.shape}  (T={output.shape[0]}, B={output.shape[1]}, C={output.shape[2]})")

    # Test encode/decode
    test_label = "CJ12ABC"
    encoded = encode_label(test_label)
    print(f"\nEncode '{test_label}': {encoded}")

    # Parametri model
    total_params = sum(p.numel() for p in model.parameters())
    trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
    print(f"\nParametri total: {total_params:,}")
    print(f"Parametri trainable: {trainable:,}")
