const fs = require('fs');
const content = fs.readFileSync('lpr-frontend/src/app/enhance/page.tsx', 'utf8');

const replaceStr = `  async function handleEnhance() {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      // 1. Primul pas: detectam placuta cu YOLO si o indreptam cu WPODNet din backend 
      // (srMode = true returneaza straightened_crop_base64)
      const aiResult = await processWebcamFrame(file, 0, true);
      
      if (aiResult.detections.length === 0) {
        throw new Error('Nu s-a gasit nicio placuta in imagine');
      }
      
      // 2. Luam prima placuta (daca sunt mai multe, o luam pe cea mai mare/prima)
      const det = aiResult.detections[0];
      let cropToEnhance = file;
      
      if (det.straightened_crop_base64) {
        const byteString = atob(det.straightened_crop_base64);
        const ab = new ArrayBuffer(byteString.length);
        const ia = new Uint8Array(ab);
        for (let i = 0; i < byteString.length; i++) {
            ia[i] = byteString.charCodeAt(i);
        }
        cropToEnhance = new File([ab], "straightened.jpg", { type: "image/jpeg" });
      } else {
         throw new Error('Modelul nu a reusit sa decupeze si sa indrepte placuta din poza.');
      }

      // 3. Trimitem catre LPSR DOAR crop-ul indreptat
      const res = await enhancePlate(cropToEnhance);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eroare la procesare');
    } finally {
      setLoading(false);
    }
  }`;

let updated = content.replace(
  /  async function handleEnhance\(\) \{[\s\S]*?finally \{\n      setLoading\(false\);\n    \}\n  \}/M,
  replaceStr
);

fs.writeFileSync('lpr-frontend/src/app/enhance/page.tsx', updated);
console.log('done image fix');
