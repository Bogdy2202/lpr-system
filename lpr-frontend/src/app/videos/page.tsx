'use client';
import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import AnimatedBackground from '@/components/AnimatedBackground';
import {
  getAllJobs,
  getProcessedVideoUrl,
  type JobStatus,
} from '@/lib/api';
import { getToken } from '@/lib/socket';

interface JobEntry {
  id: string;
  status: string;
  camera_id: number;
  frame: number;
  total_frames: number;
  detections: number;
  video_url?: string;
  error?: string;
}

export default function VideosPage() {
  const router = useRouter();
  const [jobs, setJobs] = useState<JobEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedVideo, setSelectedVideo] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    try {
      const data = await getAllJobs();
      const entries: JobEntry[] = Object.entries(data).map(([id, job]) => ({
        id,
        ...job,
      }));
      // Sort: processing first, then completed, then error
      entries.sort((a, b) => {
        const order: Record<string, number> = { processing: 0, queued: 1, completed: 2, error: 3 };
        return (order[a.status] ?? 4) - (order[b.status] ?? 4);
      });
      setJobs(entries);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!getToken()) {
      router.push('/login');
      return;
    }
    loadJobs();
    const interval = setInterval(loadJobs, 5000);
    return () => clearInterval(interval);
  }, [router, loadJobs]);

  const statusColors: Record<string, string> = {
    completed: 'bg-green-500/20 text-green-400 border-green-500/30',
    processing: 'bg-blue-500/20 text-blue-400 border-blue-500/30',
    queued: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30',
    error: 'bg-red-500/20 text-red-400 border-red-500/30',
  };

  const statusLabels: Record<string, string> = {
    completed: 'Finalizat',
    processing: 'Se procesează',
    queued: 'În așteptare',
    error: 'Eroare',
  };

  if (loading) {
    return (
      <div className="relative min-h-screen flex items-center justify-center">
        <AnimatedBackground />
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-blue-500 mx-auto mb-4" />
          <p className="text-gray-400">Se încarcă...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative pt-20 min-h-screen">
      <AnimatedBackground />

      <div className="container mx-auto p-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-bold text-white">Videoclipuri procesate</h1>
            <p className="text-gray-400 mt-1">Vizualizează și descarcă videoclipurile procesate cu AI</p>
          </div>
          <button
            onClick={loadJobs}
            className="px-4 py-2 bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 rounded-lg transition-colors border border-blue-500/30"
          >
            Reîncarcă
          </button>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-500/20 border border-red-500/50 rounded-lg text-red-400">
            {error}
          </div>
        )}

        {jobs.length === 0 ? (
          <div className="bg-black/50 backdrop-blur-md rounded-xl p-12 text-center border border-blue-500/20">
            <svg className="w-16 h-16 mx-auto text-gray-600 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
            </svg>
            <p className="text-gray-400 text-lg">Niciun videoclip procesat încă</p>
            <p className="text-sm text-gray-600 mt-2">Încarcă un video din Dashboard pentru a-l procesa cu AI.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {jobs.map((job) => (
              <div
                key={job.id}
                className="bg-black/50 backdrop-blur-md rounded-xl border border-blue-500/20 hover:border-blue-500/40 transition-all overflow-hidden"
              >
                {/* Video preview / player */}
                {job.status === 'completed' && job.video_url ? (
                  selectedVideo === job.id ? (
                    <video
                      controls
                      autoPlay
                      className="w-full aspect-video bg-black"
                      src={getProcessedVideoUrl(job.id)}
                    />
                  ) : (
                    <div
                      onClick={() => setSelectedVideo(job.id)}
                      className="w-full aspect-video bg-black/80 flex items-center justify-center cursor-pointer hover:bg-black/60 transition-colors group"
                    >
                      <div className="text-center">
                        <svg className="w-16 h-16 mx-auto text-blue-400 group-hover:text-blue-300 transition-colors" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                        <p className="text-sm text-gray-500 mt-2">Click pentru redare</p>
                      </div>
                    </div>
                  )
                ) : job.status === 'processing' ? (
                  <div className="w-full aspect-video bg-black/80 flex items-center justify-center">
                    <div className="text-center">
                      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mx-auto mb-3" />
                      <p className="text-sm text-gray-400">
                        Frame {job.frame} / {job.total_frames}
                      </p>
                      <div className="w-32 mx-auto mt-2 bg-gray-700 rounded-full h-1.5">
                        <div
                          className="bg-blue-500 h-1.5 rounded-full transition-all"
                          style={{
                            width: `${job.total_frames > 0 ? Math.round((job.frame / job.total_frames) * 100) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="w-full aspect-video bg-black/80 flex items-center justify-center">
                    <svg className="w-12 h-12 text-gray-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                    </svg>
                  </div>
                )}

                {/* Info */}
                <div className="p-4">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-mono text-sm text-gray-400">Job: {job.id}</span>
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full border ${statusColors[job.status] || 'bg-gray-500/20 text-gray-400 border-gray-500/30'}`}
                    >
                      {statusLabels[job.status] || job.status}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-sm text-gray-500">
                    <span>Cameră: {job.camera_id}</span>
                    <span>{job.detections} detecții</span>
                  </div>

                  {job.total_frames > 0 && (
                    <p className="text-xs text-gray-600 mt-1">
                      {job.total_frames} frame-uri procesate
                    </p>
                  )}

                  {job.error && (
                    <p className="text-xs text-red-400 mt-2">{job.error}</p>
                  )}

                  {/* Actions */}
                  {job.status === 'completed' && job.video_url && (
                    <div className="flex gap-2 mt-3">
                      <button
                        onClick={() => setSelectedVideo(selectedVideo === job.id ? null : job.id)}
                        className="flex-1 py-2 text-sm bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 rounded-lg transition-colors border border-blue-500/30"
                      >
                        {selectedVideo === job.id ? 'Ascunde' : 'Vizualizează'}
                      </button>
                      <a
                        href={getProcessedVideoUrl(job.id)}
                        download={`processed_${job.id}.mp4`}
                        className="flex-1 py-2 text-sm text-center bg-green-600/20 hover:bg-green-600/40 text-green-400 rounded-lg transition-colors border border-green-500/30"
                      >
                        Descarcă
                      </a>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
