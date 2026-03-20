## Plan: OCR cu RO Mic separat

Antrenăm modelul CRNN să recunoască explicit marcajul RO mic ca token dedicat la începutul secvenței, apoi separăm la inferență în două câmpuri: country_mark și plate_text. Abordarea menține pipeline-ul CTC existent, minimizează ambiguitatea dintre literele normale R/O din număr și marcajul de țară, și pregătește viitorul flux în care RO este citit/validat primul.

**Steps**
1. Faza 1 - Definire etichetare și token RO
2. Decide format intern al etichetei pentru training: token dedicat RO la început (ex: un simbol unic care nu apare în numerele de înmatriculare), nu perechea literală R+O, pentru a evita confuziile CTC. 
3. Actualizează extragerea etichetelor în [lpr-ai/ocr_model/prepare_dataset.py](lpr-ai/ocr_model/prepare_dataset.py) astfel încât fiecare label să includă tokenul RO în față, iar componenta numărului să rămână separabilă logic. *blochează pașii 4-7*
4. Păstrează validarea setului de caractere compatibilă cu noul token și normalizează etichetele la un format unic înainte de scrierea split-urilor train/val.
5. Faza 2 - Model și decodare CTC
6. Extinde charset-ul și mapările encode/decode în [lpr-ai/ocr_model/model.py](lpr-ai/ocr_model/model.py) pentru tokenul RO, actualizând numărul de clase CTC în consecință. *depinde de 3*
7. Verifică în [lpr-ai/ocr_model/dataset_loader.py](lpr-ai/ocr_model/dataset_loader.py) că etichetele noi trec validarea și că pipeline-ul de collation nu pierde tokenul RO. *depinde de 6*
8. Menține compatibilitatea cu checkpoint-uri vechi: la încărcare inferență/training se validează dimensiunea head-ului și se emite mesaj clar dacă este necesar retraining complet.
9. Faza 3 - Training și evaluare orientate pe RO
10. Rulează pregătirea datasetului și augmentarea cu noua schemă în [lpr-ai/ocr_model/prepare_dataset.py](lpr-ai/ocr_model/prepare_dataset.py) și [lpr-ai/ocr_model/augment_dataset.py](lpr-ai/ocr_model/augment_dataset.py). *depinde de 3-4*
11. Antrenează CRNN din [lpr-ai/ocr_model/train.py](lpr-ai/ocr_model/train.py) de la zero (sau fine-tune doar dacă head-ul este regenerat pentru noile clase). *depinde de 6-7, 10*
12. Extinde evaluarea în [lpr-ai/ocr_model/evaluate.py](lpr-ai/ocr_model/evaluate.py) cu metrici separate:
13. acuratețe country_mark (RO detectat corect)
14. acuratețe plate_text (fără token RO)
15. acuratețe full-sequence (RO + număr)
16. Faza 4 - Inferență cu două câmpuri separate
17. Actualizează cititorul OCR și post-procesarea din [lpr-ai/procesare.py](lpr-ai/procesare.py) pentru a transforma secvența decodată în obiect logic cu country_mark și plate_text. *depinde de 6*
18. Definește fallback robust dacă tokenul RO lipsește sau are scor mic: country_mark=UNKNOWN, plate_text rămâne disponibil.
19. Păstrează funcția de clasificare existentă ca verificare secundară în [lpr-ai/procesare.py](lpr-ai/procesare.py), dar sursa primară devine tokenul OCR.
20. Faza 5 - Validare finală
21. Rulează validare offline pe subset reprezentativ cu plăcuțe dificile (motion blur, unghi, lumină slabă) și verifică în special recall pe RO mic.
22. Rulează inferență pe stream/video de test și confirmă stabilitatea temporală (vot pe cadre) pentru country_mark și plate_text.

**Relevant files**
- [lpr-ai/ocr_model/prepare_dataset.py](lpr-ai/ocr_model/prepare_dataset.py) - parser etichete, includere token RO, validare label
- [lpr-ai/ocr_model/model.py](lpr-ai/ocr_model/model.py) - charset, encode/decode, num_classes
- [lpr-ai/ocr_model/dataset_loader.py](lpr-ai/ocr_model/dataset_loader.py) - validare etichete și încărcare secvențe
- [lpr-ai/ocr_model/train.py](lpr-ai/ocr_model/train.py) - pipeline antrenare pentru noile clase
- [lpr-ai/ocr_model/evaluate.py](lpr-ai/ocr_model/evaluate.py) - metrici separate country_mark vs plate_text
- [lpr-ai/procesare.py](lpr-ai/procesare.py) - inferență CRNN, separare output în două câmpuri, fallback
- [lpr-ai/ocr_model/augment_dataset.py](lpr-ai/ocr_model/augment_dataset.py) - consistență augmentare cu noile etichete

**Verification**
1. Verificare dataset: distribuție etichete conține token RO pe 100% din mostrele de train/val și niciun caracter invalid.
2. Verificare model: dimensiunea head-ului CTC corespunde exact charset-ului nou.
3. Evaluare cantitativă: raportează separat country_mark accuracy, plate_text accuracy, full-sequence accuracy.
4. Evaluare robusteză: subset dificil comparat înainte/după pentru RO recall și fals negative.
5. Smoke test inferență: pentru câteva cadre reale, output-ul are structură stabilă country_mark + plate_text și fallback corect când RO nu e detectat.

**Decisions**
- Inclus: doar OCR training + inferență locală (fără propagare backend/frontend în această etapă).
- Inclus: output separat în două câmpuri, conform cerinței.
- Inclus: token dedicat RO (nu R+O literal) pentru separare semantică curată.
- Exclus: modificări DB/API/UI; acestea rămân pentru o etapă ulterioară.

**Further Considerations**
1. Token RO dedicat: recomandat pentru acuratețe și separare, dar necesită regenerarea checkpoint-ului.
2. Dacă ulterior vrei ordine strictă de citire RO înainte de număr, se poate adăuga decodare constrânsă cu gramatică (prefix fix RO) peste acest model.
3. Pentru generalizare viitoare (țări multiple), același mecanism poate fi extins la tokeni de țară multipli.