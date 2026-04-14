'use client';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  startLiveStream,
  stopLiveStream,
  getStreamStatus,
  getLiveStreamUrl,
  getCameras,
  type Camera,
  type StreamStatus,
} from '@/lib/api';

interface LiveStreamModalProps {
  onClose: () => void;
}

export default function LiveStreamModal({ onClose }: LiveStreamModalProps) {
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<number>(0);
  const [streamUrl, setStreamUrl] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<StreamStatus | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [showControls, setShowControls] = useState(true);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const jobIdRef = useRef<string | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    getCameras()
      .then((c) => {
        setCameras(c);
        if (c.length > 0) setSelectedCameraId(c[0].id);
      })
      .catch(() => {});
    return () => {
      cleanup();
    };
  }, []);

  // Auto-hide controls after stream starts
  useEffect(() => {
    if (running) {
      hideTimer.current = setTimeout(() => setShowControls(false), 4000);
      return () => {
        if (hideTimer.current) clearTimeout(hideTimer.current);
      };
    } else {
      setShowControls(true);
    }
  }, [running]);

  const cleanup = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    if (jobIdRef.current) {
      stopLiveStream(jobIdRef.current).catch(() => {});
      jobIdRef.current = null;
    }
  }, []);

  const handleStart = async () => {
    if (!streamUrl.trim()) {
      setError('Introdu un URL valid');
      return;
    }
    setError('');
    setConnecting(true);

    try {
      const result = await startLiveStream(streamUrl.trim(), selectedCameraId);
      setJobId(result.job_id);
      jobIdRef.current = result.job_id;

      pollRef.current = setInterval(async () => {
        try {
          const s = await getStreamStatus(result.job_id);
          setStatus(s);

          if (s.status === 'running') {
            setRunning(true);
            setConnecting(false);
          } else if (s.status === 'error') {
            setError(s.error || 'Eroare la stream');
            setRunning(false);
            setConnecting(false);
            if (pollRef.current) clearInterval(pollRef.current);
          } else if (s.status === 'stopped') {
            setRunning(false);
            setConnecting(false);
            if (pollRef.current) clearInterval(pollRef.current);
          }
        } catch {
          // ignore poll errors
        }
      }, 2000);
    } catch (err) {
      setConnecting(false);
      if (err instanceof Error) setError(err.message);
    }
  };

  const handleStop = async () => {
    if (jobId) {
      try {
        await stopLiveStream(jobId);
      } catch {
        // ignore
      }
    }
    setRunning(false);
    setConnecting(false);
    setJobId(null);
    jobIdRef.current = null;
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const handleMouseMove = () => {
    setShowControls(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (running) {
      hideTimer.current = setTimeout(() => setShowControls(false), 4000);
    }
  };

  const mjpegUrl = jobId ? getLiveStreamUrl(jobId) : null;
  const isActive = running || connecting;

  return (
    <div
      className="fixed inset-0 z-50 bg-black flex flex-col"
      onMouseMove={handleMouseMove}
    >
      {/* Video area — fills everything */}
      <div className="flex-1 relative min-h-0">
        {mjpegUrl && isActive ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={mjpegUrl}
            alt="Live stream procesat"
            className="w-full h-full object-contain"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <div className="text-center space-y-4">
              <svg className="w-16 h-16 text-gray-700 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              <p className="text-gray-600 text-sm">Introdu URL-ul stream-ului si apasa Start</p>
            </div>
          </div>
        )}

        {/* Connecting overlay */}
        {connecting && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70">
            <div className="text-center">
              <div className="animate-spin rounded-full h-10 w-10 border-2 border-blue-500 border-t-transparent mx-auto mb-3" />
              <p className="text-blue-400 text-sm">Se conecteaza la stream...</p>
            </div>
          </div>
        )}

        {/* LIVE badge + stats — top-right overlay */}
        {running && status && (
          <div className={`absolute top-3 right-3 flex items-center gap-3 transition-opacity duration-300 ${showControls ? 'opacity-100' : 'opacity-70'}`}>
            <div className="bg-black/70 backdrop-blur-sm px-3 py-1.5 rounded-lg flex items-center gap-3 text-xs">
              <span className="text-gray-400">{status.frame_count} frames</span>
              <span className="text-green-400 font-medium">{status.detections_count} placute</span>
            </div>
            <div className="bg-red-600/90 px-2.5 py-1 rounded-lg flex items-center gap-1.5">
              <div className="w-2 h-2 bg-white rounded-full animate-pulse" />
              <span className="text-xs text-white font-bold">LIVE</span>
            </div>
          </div>
        )}

        {/* Close button — always visible top-left */}
        <button
          onClick={() => {
            cleanup();
            onClose();
          }}
          className="absolute top-3 left-3 bg-black/60 hover:bg-black/80 backdrop-blur-sm p-2 rounded-lg text-gray-300 hover:text-white transition-all z-10"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Bottom control bar — slides up/down */}
      <div
        className={`shrink-0 bg-gray-950/95 backdrop-blur-md border-t border-gray-800 transition-all duration-300 ${
          showControls || !running ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0'
        }`}
      >
        {error && (
          <div className="px-4 py-2 bg-red-500/10 border-b border-red-500/30 text-red-400 text-sm">
            {error}
          </div>
        )}

        <div className="px-4 py-3 flex items-center gap-3">
          {/* URL input */}
          <div className="flex-1 min-w-0">
            <input
              type="url"
              value={streamUrl}
              onChange={(e) => setStreamUrl(e.target.value)}
              disabled={isActive}
              placeholder="URL flux video — https://... sau rtsp://..."
              className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm placeholder-gray-600 focus:outline-none focus:border-blue-500 disabled:opacity-40"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isActive) handleStart();
              }}
            />
          </div>

          {/* Camera select */}
          <select
            value={selectedCameraId}
            onChange={(e) => setSelectedCameraId(Number(e.target.value))}
            disabled={isActive}
            className="w-44 shrink-0 px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm focus:outline-none focus:border-blue-500 disabled:opacity-40"
          >
            {cameras.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          {/* Start/Stop button */}
          {!isActive ? (
            <button
              onClick={handleStart}
              disabled={!streamUrl.trim() || !selectedCameraId}
              className="shrink-0 px-5 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-colors"
            >
              Start
            </button>
          ) : (
            <button
              onClick={handleStop}
              className="shrink-0 px-5 py-2 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold rounded-lg transition-colors"
            >
              Stop
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
