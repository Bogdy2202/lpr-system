"""
Elimină plăcuțele duplicate din folderul poze/.
Păstrează prima apariție (index-ul cel mai mic) și șterge restul.
"""
import os
import re
from collections import defaultdict

FOLDER = "poze"

# Grupăm fișierele pe textul plăcuței (JUD_NR_COD)
plates = defaultdict(list)

for f in sorted(os.listdir(FOLDER)):
    if not f.endswith(".png"):
        continue
    # Extragem partea de plăcuță din "poza_2005_RO_B_835_ARA.png"
    m = re.match(r"poza_(\d+)_RO_(.+)\.png$", f)
    if m:
        idx = int(m.group(1))
        plate_key = m.group(2)  # ex: "B_835_ARA"
        plates[plate_key].append((idx, f))

total = sum(len(v) for v in plates.values())
unique = len(plates)
dupes_count = 0

print(f"Total fisiere: {total}")
print(f"Placute unice: {unique}")
print(f"Duplicate de sters: {total - unique}\n")

for plate_key, files in plates.items():
    if len(files) <= 1:
        continue
    # Sortăm pe index, păstrăm primul
    files.sort(key=lambda x: x[0])
    keep = files[0]
    to_delete = files[1:]
    for idx, fname in to_delete:
        filepath = os.path.join(FOLDER, fname)
        os.remove(filepath)
        dupes_count += 1
        print(f"  [DEL] {fname}  (duplicat de {keep[1]})")

remaining = total - dupes_count
print(f"\nSters: {dupes_count} duplicate")
print(f"Ramase: {remaining} fisiere unice")
