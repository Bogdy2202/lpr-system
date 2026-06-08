'use client';
import React, { useState, useRef, useEffect } from 'react';
import {
  uploadVideoForProcessing,
  getJobStatus,
  getProcessedVideoUrl,
  getCameras,
  type Camera,
  type JobStatus,
} from '@/lib/api';

interface VideoProcessModalProps {
  onClose: () => void;
}

export default function VideoProcessModal({ onClose }: VideoProcessModalProps) {
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<number>(0);
  const [file, setFile] = useState<File | null>(null);
  const [frameSkip, setFrameSkip] = useState<number>(4);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<JobStatus | null>(null);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    getCameras().then((c) => {
      setCameras(c);
      if (c.length > 0) setSelectedCameraId(c[0].id);
    }).catch(() => {});
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      setFile(f);
      setError('');
    }
  };

  const handleUpload = async () => {
    if (!file || !selectedCameraId) return;
    setError('');
    setUploading(true);
    setUploadProgress(0);

    try {
      const result = await uploadVideoForProcessing(file, selectedCameraId, (p) =>
        setUploadProgress(p), frameSkip
      );
      setJobId(result.job_id);
      setUploading(false);

      // Start polling job status
      pollRef.current = setInterval(async () => {
        try {
          const status = await getJobStatus(result.job_id);
          setJobStatus(status);
          if (status.status === 'completed' || status.status === 'error') {
            if (pollRef.current) clearInterval(pollRef.current);
          }
        } catch {
          // ignore poll errors
        }
      }, 1500);
    } catch (err) {
      setUploading(false);
      if (err instanceof Error) setError(err.message);
    }
  };

  const progressPercent = jobStatus
    ? jobStatus.total_frames > 0
      ? Math.round((jobStatus.frame / jobStatus.total_frames) * 100)
      : 0
    : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-lg bg-gray-900/95 backdrop-blur-md rounded-2xl border border-blue-500/30 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-blue-500/20">
          <h2 className="text-xl font-bold text-white">Procesare video</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors">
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

          {/* Step 1: Select file & camera */}
          {!jobId && (
            <>
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">Cameră asociată</label>
                <select
                  value={selectedCameraId}
                  onChange={(e) => setSelectedCameraId(Number(e.target.value))}
                  className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white focus:outline-none focus:border-blue-500"
                >
                  {cameras.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {c.location}
                    </option>
                  ))}
                </select>
              </div>

              {/* Frame skip control */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-sm font-medium text-gray-300">Viteză procesare</label>
                  <span className="text-xs text-blue-400 font-mono">
                    1 din {frameSkip} frame-uri {frameSkip === 1 ? '— maxim (lent)' : frameSkip >= 5 ? '— rapid' : '— recomandat'}
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={8}
                  step={1}
                  value={frameSkip}
                  onChange={(e) => setFrameSkip(Number(e.target.value))}
                  className="w-full accent-blue-500"
                />
                <div className="flex justify-between text-xs text-gray-600 mt-0.5">
                  <span>Lent (maxim)</span>
                  <span>Rapid (sari mai mult)</span>
                </div>
              </div>

              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-blue-500/30 rounded-xl p-8 text-center cursor-pointer hover:border-blue-500/60 transition-colors"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,video/avi,video/mkv,video/mov,video/webm"
                  onChange={handleFileChange}
                  className="hidden"
                />
                {file ? (
                  <div>
                    <svg className="w-10 h-10 mx-auto text-green-400 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                    <p className="text-white font-medium">{file.name}</p>
                    <p className="text-sm text-gray-500">{(file.size / 1024 / 1024).toFixed(1)} MB</p>
                  </div>
                ) : (
                  <div>
                    <svg className="w-10 h-10 mx-auto text-blue-400 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                    </svg>
                    <p className="text-gray-400">Click pentru a selecta un video</p>
                    <p className="text-xs text-gray-600 mt-1">MP4, AVI, MKV, MOV, WebM</p>
                  </div>
                )}
              </div>

              {uploading && (
                <div>
                  <div className="flex justify-between text-sm text-gray-400 mb-1">
                    <span>Se încarcă...</span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div className="w-full bg-gray-700 rounded-full h-2">
                    <div
                      className="bg-blue-500 h-2 rounded-full transition-all"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              <button
                onClick={handleUpload}
                disabled={!file || !selectedCameraId || uploading}
                className="w-full py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white font-semibold rounded-lg transition-colors"
              >
                {uploading ? 'Se încarcă...' : 'Procesează video'}
              </button>
            </>
          )}

          {/* Step 2: Job progress */}
          {jobId && (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                {jobStatus?.status === 'completed' ? (
                  <svg className="w-8 h-8 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                ) : jobStatus?.status === 'error' ? (
                  <svg className="w-8 h-8 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                ) : (
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500" />
                )}
                <div>
                  <p className="text-white font-semibold">
                    {jobStatus?.status === 'completed'
                      ? 'Procesare completă!'
                      : jobStatus?.status === 'error'
                      ? 'Eroare la procesare'
                      : 'Se procesează...'}
                  </p>
                  <p className="text-sm text-gray-500">Job ID: {jobId}</p>
                </div>
              </div>

              {jobStatus && jobStatus.status !== 'error' && (
                <>
                  <div>
                    <div className="flex justify-between text-sm text-gray-400 mb-1">
                      <span>
                        Frame {jobStatus.frame} / {jobStatus.total_frames}
                      </span>
                      <span>{progressPercent}%</span>
                    </div>
                    <div className="w-full bg-gray-700 rounded-full h-2">
                      <div
                        className="bg-green-500 h-2 rounded-full transition-all"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                  </div>

                  <div className="bg-black/40 rounded-lg p-4">
                    <div className="text-center">
                      <p className="text-3xl font-bold text-blue-400">{jobStatus.detections}</p>
                      <p className="text-sm text-gray-500">plăcuțe detectate</p>
                    </div>
                  </div>
                </>
              )}

              {jobStatus?.error && (
                <div className="p-3 bg-red-500/20 border border-red-500/50 rounded-lg text-red-400 text-sm">
                  {jobStatus.error}
                </div>
              )}

              {/* Video player after processing completes */}
              {jobStatus?.status === 'completed' && jobId && (
                <div className="space-y-2">
                  <p className="text-sm font-medium text-gray-300">Video procesat:</p>
                  <video
                    controls
                    className="w-full rounded-lg border border-blue-500/20"
                    src={getProcessedVideoUrl(jobId)}
                  >
                    Browserul nu suportă redarea video.
                  </video>
                  <a
                    href={getProcessedVideoUrl(jobId)}
                    download={`processed_${jobId}.mp4`}
                    className="inline-flex items-center gap-2 text-sm text-blue-400 hover:text-blue-300 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                    </svg>
                    Descarcă video
                  </a>
                </div>
              )}

              {(jobStatus?.status === 'completed' || jobStatus?.status === 'error') && (
                <button
                  onClick={onClose}
                  className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg transition-colors"
                >
                  Închide
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
