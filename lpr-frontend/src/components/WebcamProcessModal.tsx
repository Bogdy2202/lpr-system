'use client';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { processWebcamFrame, getCameras, type Camera, type FrameDetection } from '@/lib/api';

interface WebcamProcessModalProps {
  onClose: () => void;
}

export default function WebcamProcessModal({ onClose }: WebcamProcessModalProps) {
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<number>(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [detections, setDetections] = useState<(FrameDetection & { time: string })[]>([]);
  const [frameCount, setFrameCount] = useState(0);
  const [processing, setProcessing] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const runningRef = useRef(false);

  useEffect(() => {
    getCameras().then((c) => {
      setCameras(c);
      if (c.length > 0) setSelectedCameraId(c[0].id);
    }).catch(() => {});
    return () => {
      stopCapture();
    };
  }, []);

  const startCapture = async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setRunning(true);
      runningRef.current = true;

      // Send frame every 2 seconds
      intervalRef.current = setInterval(() => {
        if (runningRef.current) captureAndSend();
      }, 2000);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.name === 'NotAllowedError'
          ? 'Acces la cameră refuzat. Permite accesul din browser.'
          : err.message);
      }
    }
  };

  const stopCapture = useCallback(() => {
    runningRef.current = false;
    setRunning(false);
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const captureAndSend = async () => {
    if (!videoRef.current || !canvasRef.current || processing) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);

    setProcessing(true);
    try {
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Canvas to blob failed'))),
          'image/jpeg',
          0.85
        );
      });

      const result = await processWebcamFrame(blob, selectedCameraId);
      setFrameCount((prev) => prev + 1);

      if (result.detections.length > 0) {
        const now = new Date().toLocaleTimeString('ro-RO');
        setDetections((prev) =>
          [
            ...result.detections.map((d) => ({ ...d, time: now })),
            ...prev,
          ].slice(0, 50)
        );
      }
    } catch (err) {
      // ignore individual frame errors
      console.error('Frame error:', err);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-3xl bg-gray-900/95 backdrop-blur-md rounded-2xl border border-blue-500/30 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-blue-500/20">
          <h2 className="text-xl font-bold text-white">Cameră web — procesare live</h2>
          <button
            onClick={() => { stopCapture(); onClose(); }}
            className="text-gray-400 hover:text-white transition-colors"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="p-3 bg-red-500/20 border border-red-500/50 rounded-lg text-red-400 text-sm">
              {error}
            </div>
          )}

          {/* Camera select */}
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-1">Cameră asociată</label>
            <select
              value={selectedCameraId}
              onChange={(e) => setSelectedCameraId(Number(e.target.value))}
              disabled={running}
              className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white focus:outline-none focus:border-blue-500 disabled:opacity-50"
            >
              {cameras.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {c.location}
                </option>
              ))}
            </select>
          </div>

          {/* Video preview */}
          <div className="relative bg-black rounded-xl overflow-hidden aspect-video">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="w-full h-full object-contain"
            />
            {!running && (
              <div className="absolute inset-0 flex items-center justify-center">
                <p className="text-gray-500">Pornește camera pentru a începe</p>
              </div>
            )}
            {processing && (
              <div className="absolute top-3 right-3 flex items-center gap-2 bg-black/70 px-3 py-1 rounded-full">
                <div className="w-2 h-2 bg-yellow-400 rounded-full animate-pulse" />
                <span className="text-xs text-yellow-400">Procesează...</span>
              </div>
            )}
            {running && !processing && (
              <div className="absolute top-3 right-3 flex items-center gap-2 bg-black/70 px-3 py-1 rounded-full">
                <div className="w-2 h-2 bg-green-400 rounded-full" />
                <span className="text-xs text-green-400">Live</span>
              </div>
            )}
          </div>
          <canvas ref={canvasRef} className="hidden" />

          {/* Controls */}
          <div className="flex gap-3">
            {!running ? (
              <button
                onClick={startCapture}
                disabled={!selectedCameraId}
                className="flex-1 py-3 bg-green-600 hover:bg-green-700 disabled:bg-gray-600 text-white font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                </svg>
                Pornește camera
              </button>
            ) : (
              <button
                onClick={stopCapture}
                className="flex-1 py-3 bg-red-600 hover:bg-red-700 text-white font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                  <rect x="6" y="6" width="12" height="12" rx="1" />
                </svg>
                Oprește camera
              </button>
            )}
          </div>

          {/* Stats */}
          {running && (
            <div className="flex gap-4 text-center">
              <div className="flex-1 bg-black/40 rounded-lg p-3">
                <p className="text-2xl font-bold text-blue-400">{frameCount}</p>
                <p className="text-xs text-gray-500">frame-uri analizate</p>
              </div>
              <div className="flex-1 bg-black/40 rounded-lg p-3">
                <p className="text-2xl font-bold text-green-400">{detections.length}</p>
                <p className="text-xs text-gray-500">plăcuțe detectate</p>
              </div>
            </div>
          )}

          {/* Detections list */}
          {detections.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-gray-400 mb-2">Detecții</h3>
              <div className="max-h-40 overflow-y-auto space-y-1">
                {detections.map((d, i) => (
                  <div
                    key={i}
                    className="flex justify-between items-center bg-blue-500/10 rounded-lg px-3 py-2"
                  >
                    <span className="font-mono text-lg text-white font-bold">{d.plate_text}</span>
                    <div className="flex items-center gap-3 text-sm text-gray-500">
                      <span>{(d.confidence * 100).toFixed(1)}%</span>
                      <span>{d.time}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
