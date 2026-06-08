'use client';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import AnimatedBackground from '@/components/AnimatedBackground';
import {
  enhancePlate,
  lpsrHealthCheck,
  processWebcamFrame,
  saveLpsrDetectionsBatch,
  type LpsrResult,
  type FrameDetection,
  type VehicleDetection,
  type SaveLpsrDetectionParams,
} from '@/lib/api';
import { getToken } from '@/lib/socket';

// Color scheme matching procesare.py (converted from BGR to CSS)
const COLORS = {
  plate: '#00FF00',       // green — plates
  plateRO: '#00FF00',     // green — Romanian plates
  plateForeign: '#FFA500', // orange — foreign plates
  plateUnknown: '#FFDC00', // yellow — unknown plates
  vehicle: '#3C3CFF',     // blue — vehicles (not used since AI returns plate bboxes only)
};

interface PlateDetectionResult {
  plate_text: string;
  confidence: number;
  bbox: number[];
  cropDataUrl?: string;
  vehicleCropDataUrl?: string;
  originalPlateDataUrl?: string;
  lpsrResult?: LpsrResult;
}

interface VideoFrameResult {
  frameIndex: number;
  timestamp: number;
  annotatedFrame: string;  // frame with bboxes drawn
  detections: PlateDetectionResult[];
}

export default function EnhancePage() {
  const router = useRouter();
  const [tab, setTab] = useState<'image' | 'video'>('image');
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);

  // ── Image state ──
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<LpsrResult | null>(null);
  const [straightPreview, setStraightPreview] = useState<string | null>(null);

  const [vehiclePreview, setVehiclePreview] = useState<string | null>(null);
  const [vehicleCropPreview, setVehicleCropPreview] = useState<string | null>(null);
  const [annotatedPreview, setAnnotatedPreview] = useState<string | null>(null);
  const [detectedPlateText, setDetectedPlateText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // ── Video state ──
  const videoInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoDragOver, setVideoDragOver] = useState(false);
  const [videoProcessing, setVideoProcessing] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [frameInterval, setFrameInterval] = useState(1);
  const [videoResults, setVideoResults] = useState<VideoFrameResult[]>([]);
  const [videoProgress, setVideoProgress] = useState({ current: 0, total: 0, step: '' });
  const stopRef = useRef(false);
  const [selectedFrame, setSelectedFrame] = useState<VideoFrameResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [currentAnnotatedFrame, setCurrentAnnotatedFrame] = useState<string | null>(null);

  useEffect(() => {
    if (!getToken()) {
      router.push('/login');
      return;
    }
    lpsrHealthCheck().then(setApiOnline);
  }, [router]);

  // Cleanup video URL on unmount
  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  // ── Image handlers ──
  function handleFile(f: File) {
    if (!f.type.startsWith('image/')) {
      setError('Selectează un fișier imagine (JPG, PNG).');
      return;
    }
    setFile(f);
    setError(null);
    setResult(null);
    const reader = new FileReader();
    reader.onload = (e) => setPreview(e.target?.result as string);
    reader.readAsDataURL(f);
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) handleFile(f);
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) handleFile(f);
  }

  async function handleEnhance() {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      // 1. Detect vehicle + plate using backend (sr_mode=true)
      const aiResult = await processWebcamFrame(file, 0, true);
      
      if (aiResult.detections.length === 0) {
        throw new Error('Nu s-a găsit nicio plăcuță în imagine.');
      }
      
      // 2. Take the first detected plate
      const det = aiResult.detections[0];
      
      // Save detected plate text for display
      setDetectedPlateText(det.plate_text || null);
      
      // Show vehicle crop
      if (det.vehicle_crop_base64) {
        setVehicleCropPreview("data:image/jpeg;base64," + det.vehicle_crop_base64);
      }
      
      // 3. Draw bounding boxes on the original image
      if (preview) {
        const img = new window.Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext('2d')!;
          ctx.drawImage(img, 0, 0);

          // Draw vehicle bbox (blue)
          const [vx1, vy1, vx2, vy2] = det.bbox;
          ctx.strokeStyle = '#3C3CFF';
          ctx.lineWidth = Math.max(2, Math.round(img.naturalWidth / 400));
          ctx.strokeRect(vx1, vy1, vx2 - vx1, vy2 - vy1);

          // Draw plate bbox (green) + plate text
          const plateBbox = det.plate_bbox || null;
          if (plateBbox) {
            const [px1, py1, px2, py2] = plateBbox;
            ctx.strokeStyle = '#00FF00';
            ctx.lineWidth = Math.max(3, Math.round(img.naturalWidth / 300));
            ctx.strokeRect(px1, py1, px2 - px1, py2 - py1);

            // Label with plate text
            const label = det.plate_text || '?????';
            const fontSize = Math.max(16, Math.round(img.naturalWidth / 50));
            ctx.font = `bold ${fontSize}px monospace`;
            const tm = ctx.measureText(label);
            const labelH = fontSize + 8;
            const labelY = py1 > labelH + 4 ? py1 - labelH - 2 : py2 + 2;
            ctx.fillStyle = '#00FF00';
            ctx.fillRect(px1, labelY, tm.width + 12, labelH);
            ctx.fillStyle = '#000';
            ctx.fillText(label, px1 + 6, labelY + fontSize + 1);
          }

          setAnnotatedPreview(c.toDataURL('image/jpeg', 0.92));
        };
        img.src = preview;
      }
      
      // Show straightened plate crop (from WPODNet on vehicle crop)
      let cropToEnhance = file;
      if (det.straightened_crop_base64) {
        const byteString = atob(det.straightened_crop_base64);
        const ab = new ArrayBuffer(byteString.length);
        const ia = new Uint8Array(ab);
        for (let i = 0; i < byteString.length; i++) {
            ia[i] = byteString.charCodeAt(i);
        }
        cropToEnhance = new File([ab], "straightened.jpg", { type: "image/jpeg" });
        setStraightPreview("data:image/jpeg;base64," + det.straightened_crop_base64);
        
        if (det.vehicle_crop_base64) {
          setVehiclePreview("data:image/jpeg;base64," + det.vehicle_crop_base64);
        }
      }

      // 4. Send ONLY the straightened plate crop to LPSR
      const res = await enhancePlate(cropToEnhance);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eroare la procesare');
    } finally {
      setLoading(false);
    }
  }

  function reset() {
    setFile(null);
    setPreview(null);
    setResult(null);
    setStraightPreview(null);
    setVehicleCropPreview(null);
    setAnnotatedPreview(null);
    setDetectedPlateText(null);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  // ── Video helpers ──
  function handleVideoFile(f: File) {
    const validTypes = ['video/mp4', 'video/webm', 'video/x-matroska', 'video/avi', 'video/quicktime'];
    if (!validTypes.includes(f.type) && !f.name.match(/\.(mp4|webm|mkv|avi|mov)$/i)) {
      setVideoError('Format neacceptat. Utilizează MP4, WebM, MKV, AVI sau MOV.');
      return;
    }
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoFile(f);
    setVideoUrl(URL.createObjectURL(f));
    setVideoError(null);
    setVideoResults([]);
    setSelectedFrame(null);
    setSaved(false);
  }

  function onVideoDrop(e: React.DragEvent) {
    e.preventDefault();
    setVideoDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) handleVideoFile(f);
  }

  function onVideoFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) handleVideoFile(f);
  }

  /** Extract a video frame at a given timestamp as a Blob */
  const extractFrameBlob = useCallback((video: HTMLVideoElement, canvas: HTMLCanvasElement, timestamp: number): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      video.currentTime = timestamp;
      video.onseeked = () => {
        try {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) { reject(new Error('Canvas context failed')); return; }
          ctx.drawImage(video, 0, 0);
          canvas.toBlob((blob) => {
            if (!blob) { reject(new Error('Frame extraction failed')); return; }
            resolve(blob);
          }, 'image/jpeg', 0.95);
        } catch (err) {
          reject(err);
        }
      };
      video.onerror = () => reject(new Error('Video seek failed'));
    });
  }, []);

  /** Draw bounding boxes on a canvas and return annotated image as data URL */
  function drawAnnotatedFrame(
    canvas: HTMLCanvasElement,
    sourceCanvas: HTMLCanvasElement,
    detections: FrameDetection[],
    vehicles: VehicleDetection[]
  ): string {
    canvas.width = sourceCanvas.width;
    canvas.height = sourceCanvas.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(sourceCanvas, 0, 0);

    // Draw vehicle bboxes (blue, like procesare.py)
    for (const veh of vehicles) {
      const [vx1, vy1, vx2, vy2] = veh.bbox;
      ctx.strokeStyle = COLORS.vehicle;
      ctx.lineWidth = 2;
      ctx.strokeRect(vx1, vy1, vx2 - vx1, vy2 - vy1);
    }

    // Draw plate bboxes
    for (const det of detections) {
      const [x1, y1, x2, y2] = det.bbox;

      // Determine plate color based on text pattern (like procesare.py)
      let color = COLORS.plateUnknown;
      if (det.plate_text) {
        const roPattern = /^[A-Z]{1,2}\d{2,3}[A-Z]{3}$/;
        const bPattern = /^B\d{2,3}[A-Z]{3}$/;
        if (roPattern.test(det.plate_text) || bPattern.test(det.plate_text)) {
          color = COLORS.plateRO;
        } else if (det.plate_text.length >= 5) {
          // Assume foreign if doesn't match RO pattern but looks valid
          const hasRoCounty = /^(AB|AG|AR|BC|BH|BN|BR|BT|BV|BZ|CJ|CL|CS|CT|CV|DB|DJ|GJ|GL|GR|HD|HR|IF|IL|IS|MH|MM|MS|NT|OT|PH|SB|SJ|SM|SV|TL|TM|TR|VL|VN|VS|B)\d/.test(det.plate_text);
          color = hasRoCounty ? COLORS.plateRO : COLORS.plateForeign;
        }
      }

      // Draw plate bbox
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);

      // Draw label background
      const label = `${det.plate_text} (${(det.confidence * 100).toFixed(0)}%)`;
      ctx.font = 'bold 14px monospace';
      const textMetrics = ctx.measureText(label);
      const labelH = 20;
      const labelY = y1 > labelH + 4 ? y1 - labelH - 4 : y2 + 4;

      ctx.fillStyle = color;
      ctx.fillRect(x1, labelY, textMetrics.width + 10, labelH);

      ctx.fillStyle = '#000';
      ctx.fillText(label, x1 + 5, labelY + 15);
    }

    return canvas.toDataURL('image/jpeg', 0.9);
  }

  /** Crop a plate region from the source canvas and return as File + data URL */
  function cropPlateFromCanvas(sourceCanvas: HTMLCanvasElement, bbox: number[]): { file: File; dataUrl: string } | null {
    const [x1, y1, x2, y2] = bbox;
    const pad = 6;
    const cx1 = Math.max(0, x1 - pad);
    const cy1 = Math.max(0, y1 - pad);
    const cx2 = Math.min(sourceCanvas.width, x2 + pad);
    const cy2 = Math.min(sourceCanvas.height, y2 + pad);
    const w = cx2 - cx1;
    const h = cy2 - cy1;
    if (w <= 0 || h <= 0) return null;

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = w;
    cropCanvas.height = h;
    const ctx = cropCanvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(sourceCanvas, cx1, cy1, w, h, 0, 0, w, h);

    // Synchronous conversion to blob via toDataURL
    const dataUrl = cropCanvas.toDataURL('image/jpeg', 0.95);
    const parts = dataUrl.split(',');
    const byteString = atob(parts[1]);
    const ab = new ArrayBuffer(byteString.length);
    const ia = new Uint8Array(ab);
    for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
    const blob = new Blob([ab], { type: 'image/jpeg' });
    return { file: new File([blob], 'plate_crop.jpg', { type: 'image/jpeg' }), dataUrl };
  }

  async function processVideo() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    if (!video || !canvas || !overlayCanvas || !videoFile) return;

    setVideoProcessing(true);
    setVideoError(null);
    setVideoResults([]);
    setSelectedFrame(null);
    setCurrentAnnotatedFrame(null);
    stopRef.current = false;
    setSaved(false);

    // Wait for video metadata
    await new Promise<void>((resolve) => {
      if (video.readyState >= 1) { resolve(); return; }
      video.onloadedmetadata = () => resolve();
    });

    const duration = video.duration;
    const totalFrames = Math.floor(duration / frameInterval);
    setVideoProgress({ current: 0, total: totalFrames, step: '' });

    for (let i = 0; i < totalFrames; i++) {
      if (stopRef.current) break;
      const timestamp = i * frameInterval;

      try {
        // Step 1: Extract frame
        setVideoProgress({ current: i, total: totalFrames, step: 'Extragere frame...' });
        const frameBlob = await extractFrameBlob(video, canvas, timestamp);

        // Step 2: Send frame to AI server for plate detection
        setVideoProgress({ current: i, total: totalFrames, step: 'Detectare plăcuțe...' });
        const aiResult = await processWebcamFrame(frameBlob, 0, true);

        const plateDetections: PlateDetectionResult[] = [];

        if (aiResult.detections.length > 0) {
          // Step 3: Crop all plates and send to LPSR in parallel
          setVideoProgress({
            current: i,
            total: totalFrames,
            step: `LPSR ${aiResult.detections.length} plăcuțe...`,
          });

          const cropsPromises = aiResult.detections.map(async (det) => {
            let cropResult;
            let file;
            let cropDataUrl;
            
            if (det.straightened_crop_base64) {
              const byteString = atob(det.straightened_crop_base64);
              const ab = new ArrayBuffer(byteString.length);
              const ia = new Uint8Array(ab);
              for (let i = 0; i < byteString.length; i++) {
                  ia[i] = byteString.charCodeAt(i);
              }
              file = new File([ab], "straightened.jpg", { type: "image/jpeg" });
              cropDataUrl = "data:image/jpeg;base64," + det.straightened_crop_base64;
              cropResult = { file, dataUrl: cropDataUrl };
            } else {
              cropResult = cropPlateFromCanvas(canvas, det.bbox);
              if (cropResult) {
                file = cropResult.file;
                cropDataUrl = cropResult.dataUrl;
              }
            }
            return { det, cropResult, file, cropDataUrl };
          });
          const crops = await Promise.all(cropsPromises);

          const lpsrPromises = crops.map(async ({ det, cropResult, file, cropDataUrl }) => {
            let lpsrResult: LpsrResult | undefined;

            if (file) {
              try {
                lpsrResult = await enhancePlate(file);
              } catch {
                // LPSR failed for this crop
              }
            }

            const vehicleCropDataUrl = det.vehicle_crop_base64
              ? "data:image/jpeg;base64," + det.vehicle_crop_base64
              : undefined;

            const originalPlateDataUrl = undefined;

            return {
              plate_text: det.plate_text,
              confidence: det.confidence,
              bbox: det.bbox,
              cropDataUrl,
              vehicleCropDataUrl,
              originalPlateDataUrl,
              lpsrResult,
            } as PlateDetectionResult;
          });

          const results = await Promise.all(lpsrPromises);
          plateDetections.push(...results);
        }

        // Step 4: Draw annotated frame with bboxes (vehicles + plates)
        const vehicles = aiResult.vehicles || [];
        const annotatedFrame = drawAnnotatedFrame(overlayCanvas, canvas, aiResult.detections, vehicles);
        setCurrentAnnotatedFrame(annotatedFrame);

        const frameResult: VideoFrameResult = {
          frameIndex: i,
          timestamp,
          annotatedFrame,
          detections: plateDetections,
        };
        setVideoResults(prev => [...prev, frameResult]);
      } catch {
        // Skip frames that fail entirely
      }
      setVideoProgress({ current: i + 1, total: totalFrames, step: '' });
    }

    setVideoProcessing(false);
  }

  function stopVideoProcessing() {
    stopRef.current = true;
  }

  function resetVideo() {
    stopRef.current = true;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoFile(null);
    setVideoUrl(null);
    setVideoResults([]);
    setVideoError(null);
    setVideoProcessing(false);
    setVideoProgress({ current: 0, total: 0, step: '' });
    setSelectedFrame(null);
    setCurrentAnnotatedFrame(null);
    setSaved(false);
    if (videoInputRef.current) videoInputRef.current.value = '';
  }

  /** Save all LPSR detections to backend */
  async function saveAllDetections() {
    const detections: SaveLpsrDetectionParams[] = [];
    for (const fr of videoResults) {
      for (const det of fr.detections) {
        if (det.lpsrResult || det.cropDataUrl) {
          detections.push({
            plate_hr: det.lpsrResult?.plate_hr || det.plate_text,
            plate_sr: det.lpsrResult?.plate_sr || '',
            source_type: 'video',
            video_timestamp: fr.timestamp,
            original_filename: videoFile?.name,
            image_sr_base64: det.lpsrResult?.image,
            crop_image_base64: det.cropDataUrl,
            vehicle_image_base64: det.vehicleCropDataUrl,
          });
        }
      }
    }
    if (detections.length === 0) {
      setVideoError('Nu există detecții LPSR de salvat.');
      return;
    }
    setSaving(true);
    try {
      await saveLpsrDetectionsBatch(detections);
      setSaved(true);
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Eroare la salvare');
    } finally {
      setSaving(false);
    }
  }

  // ── Aggregated stats ──
  const totalDetections = videoResults.reduce((s, r) => s + r.detections.length, 0);
  const lpsrSuccessCount = videoResults.reduce(
    (s, r) => s + r.detections.filter(d => d.lpsrResult).length, 0
  );
  const uniquePlates = videoResults.reduce((acc, r) => {
    for (const d of r.detections) {
      const plate = d.lpsrResult?.plate_sr || d.lpsrResult?.plate_hr || d.plate_text;
      if (plate && !acc.includes(plate)) acc.push(plate);
    }
    return acc;
  }, [] as string[]);

  return (
    <div className="min-h-screen bg-black relative">
      <AnimatedBackground />
      <canvas ref={canvasRef} className="hidden" />
      <canvas ref={overlayCanvasRef} className="hidden" />
      <div className="relative z-10 pt-20 px-4 pb-10 max-w-6xl mx-auto">
        {/* Header */}
        <div className="mb-6 text-center">
          <h1 className="text-3xl font-bold text-white mb-2">
            License Plate Super Resolution
          </h1>
          <p className="text-gray-400">
            Îmbunătățește calitatea imaginilor de numere de înmatriculare folosind AI
          </p>
          <div className="mt-2 flex items-center justify-center gap-2">
            <span className={`w-2 h-2 rounded-full ${apiOnline === true ? 'bg-green-500' : apiOnline === false ? 'bg-red-500' : 'bg-yellow-500'}`} />
            <span className="text-sm text-gray-500">
              LPSR API: {apiOnline === true ? 'Online' : apiOnline === false ? 'Offline' : 'Verificare...'}
            </span>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex justify-center mb-8">
          <div className="bg-gray-900/80 rounded-xl p-1 flex gap-1 border border-gray-800">
            <button
              onClick={() => setTab('image')}
              className={`px-6 py-2.5 rounded-lg text-sm font-medium transition-all flex items-center gap-2
                ${tab === 'image' ? 'bg-blue-600 text-white shadow-lg' : 'text-gray-400 hover:text-white hover:bg-gray-800'}`}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              Imagine
            </button>
            <button
              onClick={() => setTab('video')}
              className={`px-6 py-2.5 rounded-lg text-sm font-medium transition-all flex items-center gap-2
                ${tab === 'video' ? 'bg-blue-600 text-white shadow-lg' : 'text-gray-400 hover:text-white hover:bg-gray-800'}`}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              Video
            </button>
          </div>
        </div>

        {/* ═══════════════ IMAGE TAB ═══════════════ */}
        {tab === 'image' && (
          <>
            {/* Upload Area */}
            {!result && (
              <div
                className={`border-2 border-dashed rounded-xl p-10 text-center transition-all cursor-pointer
                  ${dragOver ? 'border-blue-400 bg-blue-500/10' : 'border-gray-700 hover:border-gray-500 bg-gray-900/50'}`}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
                onClick={() => fileInputRef.current?.click()}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png"
                  className="hidden"
                  onChange={onFileChange}
                />
                {preview ? (
                  <div className="space-y-4">
                    <img src={preview} alt="Preview" className="max-h-48 mx-auto rounded-lg" />
                    <p className="text-gray-300">{file?.name}</p>
                    <p className="text-gray-500 text-sm">Click sau drag pentru a schimba imaginea</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <svg className="w-12 h-12 mx-auto text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                    <p className="text-gray-300">Drag & drop o imagine sau click pentru upload</p>
                    <p className="text-gray-500 text-sm">JPG, PNG</p>
                  </div>
                )}
              </div>
            )}

            {/* Action Button */}
            {file && !result && (
              <div className="mt-6 flex justify-center gap-4">
                <button
                  onClick={handleEnhance}
                  disabled={loading || apiOnline === false}
                  className="px-8 py-3 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  {loading ? (
                    <>
                      <svg className="animate-spin w-5 h-5" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                      Procesare...
                    </>
                  ) : (
                    'Îmbunătățește'
                  )}
                </button>
                <button
                  onClick={reset}
                  className="px-6 py-3 bg-gray-800 text-gray-300 rounded-lg hover:bg-gray-700 transition-colors"
                >
                  Resetează
                </button>
              </div>
            )}

            {/* Error */}
            {error && (
              <div className="mt-6 p-4 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-center">
                {error}
              </div>
            )}

            {/* Results */}
            {result && (
              <div className="mt-6 space-y-6 animate-fadeIn">
                {/* Detected plate text + OCR results */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-gray-900/80 rounded-xl p-6 border border-green-500/30">
                    <h3 className="text-sm text-green-400 uppercase tracking-wide mb-2">Detectare Plăcuță</h3>
                    <p className="text-3xl font-mono font-bold text-green-400 tracking-widest">
                      {detectedPlateText || '—'}
                    </p>
                  </div>
                  <div className="bg-gray-900/80 rounded-xl p-6 border border-gray-800">
                    <h3 className="text-sm text-gray-500 uppercase tracking-wide mb-2">OCR Original (LPSR)</h3>
                    <p className="text-3xl font-mono font-bold text-white tracking-widest">
                      {result.plate_hr || '—'}
                    </p>
                  </div>
                  <div className="bg-gray-900/80 rounded-xl p-6 border border-blue-500/30">
                    <h3 className="text-sm text-blue-400 uppercase tracking-wide mb-2">OCR Super Resolution</h3>
                    <p className="text-3xl font-mono font-bold text-blue-400 tracking-widest">
                      {result.plate_sr || '—'}
                    </p>
                  </div>
                </div>
                {/* Annotated original image (with vehicle + plate bboxes) */}
                <div className="bg-gray-900/80 rounded-xl p-6 border border-gray-800">
                  <h3 className="text-sm text-gray-500 uppercase tracking-wide mb-3">
                    Imagine Originală — Detecții
                    <span className="ml-3 text-xs text-gray-600">
                      <span className="inline-block w-3 h-1 bg-blue-500 mr-1 align-middle rounded"></span>Vehicul
                      <span className="inline-block w-3 h-1 bg-green-500 ml-3 mr-1 align-middle rounded"></span>Plăcuță
                    </span>
                  </h3>
                  {(annotatedPreview || preview) && (
                    <img src={annotatedPreview || preview!} alt="Annotated" className="w-full h-auto object-cover rounded-lg" />
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-gray-900/80 rounded-xl p-6 border border-yellow-500/30">
                    <h3 className="text-sm text-yellow-400 uppercase tracking-wide mb-3">Crop Vehicul (YOLO)</h3>
                    {vehicleCropPreview ? (
                      <img src={vehicleCropPreview} alt="Vehicle Crop" className="w-full h-auto object-cover rounded-lg border-2 border-yellow-700" />
                    ) : (
                      <div className="text-gray-500 text-sm">Nu s-a detectat vehiculul</div>
                    )}
                  </div>
                  <div className="bg-gray-900/80 rounded-xl p-6 border border-green-500/30">
                    <h3 className="text-sm text-green-400 uppercase tracking-wide mb-3">Plăcuță Straightened</h3>
                    {straightPreview ? (
                      <img src={straightPreview} alt="Straightened Crop" className="w-full h-auto object-cover rounded-lg border-2 border-green-700" />
                    ) : (
                      <div className="text-gray-500 text-sm">Nu s-a putut îndrepta plăcuța</div>
                    )}
                  </div>
                  <div className="bg-gray-900/80 rounded-xl p-6 border border-blue-500/30">
                    <h3 className="text-sm text-blue-400 uppercase tracking-wide mb-3">Plăcuță Super Resolution (LPSR)</h3>
                    <img src={`data:image/png;base64,${result.image}`} alt="Enhanced" className="w-full h-auto object-cover rounded-lg shadow-[0_0_15px_rgba(59,130,246,0.3)]" />
                  </div>
                </div>
                <div className="flex justify-center gap-4">
                  <button onClick={reset} className="px-8 py-3 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-500 transition-colors">
                    Procesează altă imagine
                  </button>
                  <a href={`data:image/png;base64,${result.image}`} download="enhanced_plate.png" className="px-6 py-3 bg-gray-800 text-gray-300 rounded-lg hover:bg-gray-700 transition-colors">
                    Descarcă
                  </a>
                </div>
              </div>
            )}
          </>
        )}

        {/* ═══════════════ VIDEO TAB ═══════════════ */}
        {tab === 'video' && (
          <>
            {/* Video Upload */}
            {!videoFile && (
              <div
                className={`border-2 border-dashed rounded-xl p-10 text-center transition-all cursor-pointer
                  ${videoDragOver ? 'border-blue-400 bg-blue-500/10' : 'border-gray-700 hover:border-gray-500 bg-gray-900/50'}`}
                onDragOver={(e) => { e.preventDefault(); setVideoDragOver(true); }}
                onDragLeave={() => setVideoDragOver(false)}
                onDrop={onVideoDrop}
                onClick={() => videoInputRef.current?.click()}
              >
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/x-matroska,video/avi,video/quicktime,.mp4,.webm,.mkv,.avi,.mov"
                  className="hidden"
                  onChange={onVideoFileChange}
                />
                <div className="space-y-3">
                  <svg className="w-12 h-12 mx-auto text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                  </svg>
                  <p className="text-gray-300">Drag & drop un videoclip sau click pentru upload</p>
                  <p className="text-gray-500 text-sm">MP4, WebM, MKV, AVI, MOV</p>
                </div>
              </div>
            )}

            {/* Video Processing View */}
            {videoFile && (
              <div className="space-y-4">
                {/* Live Annotated Frame / Video Player */}
                <div className="bg-gray-900/80 rounded-xl border border-gray-800 overflow-hidden">
                  {currentAnnotatedFrame && videoProcessing ? (
                    <div className="relative">
                      <img
                        src={currentAnnotatedFrame}
                        alt="Frame cu detecții"
                        className="w-full max-h-[500px] object-contain bg-black"
                      />
                      <div className="absolute top-3 left-3 flex items-center gap-2 bg-black/80 px-3 py-1.5 rounded-full">
                        <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse" />
                        <span className="text-xs text-red-400 font-medium">Procesare live</span>
                      </div>
                      <div className="absolute top-3 right-3 bg-black/80 px-3 py-1.5 rounded-full">
                        <span className="text-xs text-gray-300">
                          {videoProgress.step || `Frame ${videoProgress.current}/${videoProgress.total}`}
                        </span>
                      </div>
                    </div>
                  ) : null}
                  <video
                    ref={videoRef}
                    src={videoUrl || undefined}
                    className={currentAnnotatedFrame && videoProcessing ? 'hidden' : 'w-full max-h-[500px] bg-black'}
                    controls={!(currentAnnotatedFrame && videoProcessing)}
                    preload="metadata"
                  />
                </div>

                {/* Controls */}
                <div className="bg-gray-900/80 rounded-xl p-4 border border-gray-800">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <label className="text-sm text-gray-400">Interval frame-uri:</label>
                      <select
                        value={frameInterval}
                        onChange={(e) => setFrameInterval(Number(e.target.value))}
                        disabled={videoProcessing}
                        className="bg-gray-800 text-white border border-gray-700 rounded-lg px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none"
                      >
                        <option value={0.5}>0.5 secunde</option>
                        <option value={1}>1 secundă</option>
                        <option value={2}>2 secunde</option>
                        <option value={3}>3 secunde</option>
                        <option value={5}>5 secunde</option>
                      </select>
                    </div>
                    <div className="flex gap-3">
                      {!videoProcessing ? (
                        <button
                          onClick={processVideo}
                          disabled={apiOnline === false}
                          className="px-6 py-2 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                          </svg>
                          Procesează Video
                        </button>
                      ) : (
                        <button
                          onClick={stopVideoProcessing}
                          className="px-6 py-2 bg-red-600 text-white rounded-lg font-medium hover:bg-red-500 transition-colors flex items-center gap-2"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" />
                          </svg>
                          Oprește
                        </button>
                      )}
                      {!videoProcessing && videoResults.length > 0 && !saved && (
                        <button
                          onClick={saveAllDetections}
                          disabled={saving}
                          className="px-6 py-2 bg-green-600 text-white rounded-lg font-medium hover:bg-green-500 transition-colors disabled:opacity-50 flex items-center gap-2"
                        >
                          {saving ? (
                            <>
                              <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                              </svg>
                              Salvare...
                            </>
                          ) : (
                            <>
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" />
                              </svg>
                              Salvează detecții
                            </>
                          )}
                        </button>
                      )}
                      {saved && (
                        <span className="px-6 py-2 bg-green-500/20 text-green-400 rounded-lg font-medium flex items-center gap-2">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                          </svg>
                          Salvat!
                        </span>
                      )}
                      <button
                        onClick={resetVideo}
                        className="px-6 py-2 bg-gray-800 text-gray-300 rounded-lg hover:bg-gray-700 transition-colors"
                      >
                        Resetează
                      </button>
                    </div>
                  </div>

                  {/* Progress */}
                  {(videoProcessing || videoProgress.current > 0) && (
                    <div className="mt-4 space-y-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-gray-400">
                          {videoProcessing ? (videoProgress.step || 'Procesare...') : 'Finalizat'}
                        </span>
                        <span className="text-gray-300">
                          Frame {videoProgress.current} / {videoProgress.total}
                          {totalDetections > 0 && ` • ${totalDetections} plăcuțe • ${lpsrSuccessCount} SR`}
                        </span>
                      </div>
                      <div className="w-full bg-gray-800 rounded-full h-2">
                        <div
                          className="bg-blue-500 h-2 rounded-full transition-all duration-300"
                          style={{ width: videoProgress.total > 0 ? `${(videoProgress.current / videoProgress.total) * 100}%` : '0%' }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Statistics */}
                {videoResults.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="bg-gray-900/80 rounded-xl p-4 border border-gray-800 text-center">
                      <p className="text-2xl font-bold text-blue-400">{videoResults.length}</p>
                      <p className="text-xs text-gray-500 mt-1">Frame-uri analizate</p>
                    </div>
                    <div className="bg-gray-900/80 rounded-xl p-4 border border-gray-800 text-center">
                      <p className="text-2xl font-bold text-green-400">{totalDetections}</p>
                      <p className="text-xs text-gray-500 mt-1">Plăcuțe detectate</p>
                    </div>
                    <div className="bg-gray-900/80 rounded-xl p-4 border border-gray-800 text-center">
                      <p className="text-2xl font-bold text-purple-400">{lpsrSuccessCount}</p>
                      <p className="text-xs text-gray-500 mt-1">Super Resolution</p>
                    </div>
                    <div className="bg-gray-900/80 rounded-xl p-4 border border-gray-800 text-center">
                      <p className="text-2xl font-bold text-yellow-400">{uniquePlates.length}</p>
                      <p className="text-xs text-gray-500 mt-1">Numere unice</p>
                    </div>
                  </div>
                )}

                {/* Unique Plates Summary */}
                {uniquePlates.length > 0 && (
                  <div className="bg-gray-900/80 rounded-xl p-4 border border-blue-500/30">
                    <h3 className="text-sm text-blue-400 uppercase tracking-wide mb-3">Numere detectate ({uniquePlates.length})</h3>
                    <div className="flex flex-wrap gap-2">
                      {uniquePlates.map((plate) => (
                        <span key={plate} className="px-3 py-1.5 bg-blue-500/20 text-blue-300 rounded-lg font-mono text-sm font-bold tracking-wider">
                          {plate}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Video Error */}
                {videoError && (
                  <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-center">
                    {videoError}
                  </div>
                )}

                {/* Frame Results Grid */}
                {videoResults.length > 0 && (
                  <div className="space-y-4">
                    <h3 className="text-lg font-semibold text-white">Rezultate per frame</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                      {videoResults.map((fr) => (
                        <button
                          key={fr.frameIndex}
                          onClick={() => setSelectedFrame(fr)}
                          className={`bg-gray-900/80 rounded-xl border overflow-hidden text-left transition-all hover:scale-[1.02]
                            ${selectedFrame?.frameIndex === fr.frameIndex ? 'border-blue-500 ring-1 ring-blue-500' : 'border-gray-800 hover:border-gray-600'}`}
                        >
                          <img src={fr.annotatedFrame} alt={`Frame ${fr.frameIndex}`} className="w-full h-28 object-cover" />
                          <div className="p-2">
                            <p className="text-xs text-gray-500">{fr.timestamp.toFixed(1)}s — {fr.detections.length} plăcuțe</p>
                            {fr.detections.length > 0 ? (
                              <div className="space-y-0.5 mt-1">
                                {fr.detections.slice(0, 2).map((d, j) => (
                                  <p key={j} className="text-xs font-mono font-bold text-green-400 truncate">
                                    {d.lpsrResult?.plate_sr || d.plate_text}
                                    {d.lpsrResult && <span className="text-purple-400 ml-1">SR</span>}
                                  </p>
                                ))}
                                {fr.detections.length > 2 && (
                                  <p className="text-xs text-gray-600">+{fr.detections.length - 2} mai mult</p>
                                )}
                              </div>
                            ) : (
                              <p className="text-xs text-gray-600 mt-1">Fără detecții</p>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Selected Frame Detail */}
                {selectedFrame && (
                  <div className="bg-gray-900/80 rounded-xl p-6 border border-blue-500/30 space-y-4 animate-fadeIn">
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-semibold text-white">
                        Frame la {selectedFrame.timestamp.toFixed(1)}s — {selectedFrame.detections.length} plăcuțe detectate
                      </h3>
                      <button onClick={() => setSelectedFrame(null)} className="text-gray-500 hover:text-white">
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>

                    {/* Annotated frame */}
                    <div>
                      <p className="text-sm text-gray-500 mb-2">Frame cu detecții (bounding boxes)</p>
                      <img src={selectedFrame.annotatedFrame} alt="Annotated frame" className="w-full rounded-lg" />
                    </div>

                    {/* Detections table */}
                    {selectedFrame.detections.length > 0 && (
                      <div className="space-y-3">
                        <h4 className="text-sm font-medium text-gray-400 uppercase tracking-wide">Plăcuțe detectate</h4>
                        {selectedFrame.detections.map((det, i) => (
                          <div key={i} className="bg-black/40 rounded-xl p-4 border border-gray-800">
                            <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
                              <div>
                                <p className="text-xs text-gray-500 mb-1">OCR AI Server</p>
                                <p className="text-xl font-mono font-bold text-white tracking-widest">{det.plate_text}</p>
                                <p className="text-xs text-gray-500 mt-1">Confidence: {(det.confidence * 100).toFixed(1)}%</p>
                              </div>
                              {det.lpsrResult && (
                                <div className="text-right">
                                  <p className="text-xs text-gray-500 mb-1">OCR cu LPSR</p>
                                  <p className="text-xl font-mono font-bold text-purple-400 tracking-widest">{det.lpsrResult.plate_sr || '—'}</p>
                                  <p className="text-xs text-gray-500 mt-1">HR: {det.lpsrResult.plate_hr || '—'}</p>
                                </div>
                              )}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                              {/* Vehicle Crop */}
                              <div>
                                <p className="text-xs text-yellow-400 mb-1">Crop Vehicul</p>
                                {det.vehicleCropDataUrl ? (
                                  <img
                                    src={det.vehicleCropDataUrl}
                                    alt="Vehicle crop"
                                    className="w-full rounded-lg bg-gray-900 border border-yellow-700"
                                  />
                                ) : (
                                  <div className="bg-gray-900 rounded-lg p-2 flex items-center justify-center min-h-[60px]">
                                    <span className="text-gray-600 text-xs">Crop indisponibil</span>
                                  </div>
                                )}
                              </div>
                              {/* Straightened Plate Crop (WPODNet) */}
                              <div>
                                <p className="text-xs text-green-400 mb-1">Plăcuță Straightened (WPODNet)</p>
                                {det.cropDataUrl ? (
                                  <img
                                    src={det.cropDataUrl}
                                    alt="Straightened plate"
                                    className="w-full rounded-lg bg-gray-900 border border-green-700"
                                  />
                                ) : (
                                  <div className="bg-gray-900 rounded-lg p-2 flex items-center justify-center min-h-[60px]">
                                    <span className="text-gray-600 text-xs">Crop indisponibil</span>
                                  </div>
                                )}
                              </div>
                              {/* Super Resolution Crop (LPSR) */}
                              <div>
                                <p className="text-xs text-purple-400 mb-1">Super Resolution (LPSR)</p>
                                {det.lpsrResult?.image ? (
                                  <img
                                    src={`data:image/png;base64,${det.lpsrResult.image}`}
                                    alt="Enhanced plate"
                                    className="w-full rounded-lg bg-gray-900 border border-purple-700 shadow-[0_0_10px_rgba(147,51,234,0.2)]"
                                  />
                                ) : (
                                  <div className="bg-gray-900 rounded-lg p-2 flex items-center justify-center min-h-[60px]">
                                    <span className="text-gray-600 text-xs">LPSR indisponibil</span>
                                  </div>
                                )}
                              </div>
                            </div>
                            {!det.lpsrResult && (
                              <p className="text-xs text-yellow-500/70 italic">LPSR nu a putut procesa acest crop</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {selectedFrame.detections.length === 0 && (
                      <p className="text-gray-500 text-center py-4">Nu s-au detectat plăcuțe în acest frame</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
