'use client';
import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import AnimatedBackground from '@/components/AnimatedBackground';
import {
  getAllDetections,
  getLpsrDetections,
  deleteLpsrDetection,
  getCameras,
  type PlateDetectionWithCamera,
  type LpsrDetection,
  type Camera,
  API_URL,
} from '@/lib/api';
import { getToken } from '@/lib/socket';

type Tab = 'camera' | 'lpsr';

export default function DetectionsPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('camera');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [selectedCamera, setSelectedCamera] = useState<number | undefined>();

  // Camera detections
  const [camDetections, setCamDetections] = useState<PlateDetectionWithCamera[]>([]);
  const [camTotal, setCamTotal] = useState(0);
  const [camPage, setCamPage] = useState(0);
  const [camLoading, setCamLoading] = useState(false);

  // LPSR detections
  const [lpsrDetections, setLpsrDetections] = useState<LpsrDetection[]>([]);
  const [lpsrTotal, setLpsrTotal] = useState(0);
  const [lpsrPage, setLpsrPage] = useState(0);
  const [lpsrLoading, setLpsrLoading] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);

  const PAGE_SIZE = 20;

  useEffect(() => {
    if (!getToken()) { router.push('/login'); return; }
    getCameras().then(setCameras).catch(() => {});
  }, [router]);

  // Debounce search
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  // Reset page on search/filter change
  useEffect(() => { setCamPage(0); setLpsrPage(0); }, [debouncedSearch, selectedCamera, tab]);

  const loadCamDetections = useCallback(async () => {
    setCamLoading(true);
    setError(null);
    try {
      const data = await getAllDetections(PAGE_SIZE, camPage * PAGE_SIZE, debouncedSearch, selectedCamera);
      setCamDetections(data.detections);
      setCamTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eroare');
    } finally {
      setCamLoading(false);
    }
  }, [camPage, debouncedSearch, selectedCamera]);

  const loadLpsrDetections = useCallback(async () => {
    setLpsrLoading(true);
    setError(null);
    try {
      const data = await getLpsrDetections(PAGE_SIZE, lpsrPage * PAGE_SIZE, debouncedSearch);
      setLpsrDetections(data.detections);
      setLpsrTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eroare');
    } finally {
      setLpsrLoading(false);
    }
  }, [lpsrPage, debouncedSearch]);

  useEffect(() => { if (tab === 'camera') loadCamDetections(); }, [tab, loadCamDetections]);
  useEffect(() => { if (tab === 'lpsr') loadLpsrDetections(); }, [tab, loadLpsrDetections]);

  async function handleDeleteLpsr(id: number) {
    try {
      await deleteLpsrDetection(id);
      setLpsrDetections(prev => prev.filter(d => d.id !== id));
      setLpsrTotal(prev => prev - 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eroare la ștergere');
    }
  }

  const camTotalPages = Math.max(1, Math.ceil(camTotal / PAGE_SIZE));
  const lpsrTotalPages = Math.max(1, Math.ceil(lpsrTotal / PAGE_SIZE));
  const isLoading = tab === 'camera' ? camLoading : lpsrLoading;

  return (
    <div className="min-h-screen bg-black relative">
      <AnimatedBackground />

      {/* Image lightbox */}
      {selectedImage && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={() => setSelectedImage(null)}>
          <img src={selectedImage} alt="Crop" className="max-w-full max-h-[80vh] rounded-xl border border-gray-700" />
        </div>
      )}

      <div className="relative z-10 pt-20 px-4 pb-10 max-w-7xl mx-auto">
        {/* Header */}
        <div className="mb-6">
          <h1 className="text-3xl font-bold text-white mb-1">Detectii</h1>
          <p className="text-gray-500 text-sm">Caută și vizualizează toate detecțiile de plăcuțe</p>
        </div>

        {/* Search + Filters */}
        <div className="flex flex-wrap items-center gap-3 mb-6">
          {/* Search input */}
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              placeholder="Caută număr de înmatriculare..."
              value={search}
              onChange={(e) => setSearch(e.target.value.toUpperCase())}
              className="w-full pl-10 pr-4 py-2.5 bg-gray-900/80 border border-gray-700 rounded-xl text-white placeholder-gray-500 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            {search && (
              <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>

          {/* Camera filter (only for camera tab) */}
          {tab === 'camera' && (
            <select
              value={selectedCamera ?? ''}
              onChange={(e) => setSelectedCamera(e.target.value ? Number(e.target.value) : undefined)}
              className="bg-gray-900/80 border border-gray-700 rounded-xl text-white text-sm px-3 py-2.5 focus:border-blue-500 focus:outline-none"
            >
              <option value="">Toate camerele</option>
              {cameras.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}

          {/* Tabs */}
          <div className="bg-gray-900/80 rounded-xl p-1 flex gap-1 border border-gray-800 ml-auto">
            <button
              onClick={() => setTab('camera')}
              className={`px-4 py-2 rounded-lg text-xs font-medium transition-all ${tab === 'camera' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-white hover:bg-gray-800'}`}
            >
              Camere ({camTotal})
            </button>
            <button
              onClick={() => setTab('lpsr')}
              className={`px-4 py-2 rounded-lg text-xs font-medium transition-all ${tab === 'lpsr' ? 'bg-purple-600 text-white' : 'text-gray-400 hover:text-white hover:bg-gray-800'}`}
            >
              LPSR ({lpsrTotal})
            </button>
          </div>
        </div>

        {/* Error */}
        {error && (
          <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">{error}</div>
        )}

        {/* Loading */}
        {isLoading && (
          <div className="flex justify-center py-12">
            <svg className="animate-spin w-8 h-8 text-blue-500" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
          </div>
        )}

        {/* ═══════════ CAMERA DETECTIONS TABLE ═══════════ */}
        {tab === 'camera' && !isLoading && (
          <>
            {camDetections.length === 0 ? (
              <div className="text-center py-16 text-gray-500">
                {debouncedSearch ? `Niciun rezultat pentru "${debouncedSearch}"` : 'Nicio detecție încă'}
              </div>
            ) : (
              <div className="bg-gray-900/60 rounded-xl border border-gray-800 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-800 text-gray-500 text-xs uppercase tracking-wider">
                        <th className="text-left px-4 py-3">Număr</th>
                        <th className="text-left px-4 py-3">Confidence</th>
                        <th className="text-left px-4 py-3">Cameră</th>
                        <th className="text-left px-4 py-3">Data</th>
                        <th className="text-center px-4 py-3">Crop</th>
                      </tr>
                    </thead>
                    <tbody>
                      {camDetections.map((det) => (
                        <tr key={det.id} className="border-b border-gray-800/50 hover:bg-gray-800/30 transition-colors">
                          <td className="px-4 py-3">
                            <span className="font-mono font-bold text-white tracking-wider text-base">{det.plate_text}</span>
                          </td>
                          <td className="px-4 py-3">
                            {det.confidence !== null ? (
                              <span className={`font-medium ${det.confidence >= 0.8 ? 'text-green-400' : det.confidence >= 0.5 ? 'text-yellow-400' : 'text-red-400'}`}>
                                {(det.confidence * 100).toFixed(0)}%
                              </span>
                            ) : <span className="text-gray-600">—</span>}
                          </td>
                          <td className="px-4 py-3">
                            <span className="text-blue-400 text-xs">{det.camera_name}</span>
                          </td>
                          <td className="px-4 py-3 text-gray-400 text-xs">
                            {new Date(det.detected_at).toLocaleString('ro-RO')}
                          </td>
                          <td className="px-4 py-3 text-center">
                            {det.image_path ? (
                              <button
                                onClick={() => setSelectedImage(`${API_URL}/uploads/${det.image_path}`)}
                                className="text-blue-400 hover:text-blue-300 text-xs underline"
                              >
                                Vezi
                              </button>
                            ) : <span className="text-gray-600 text-xs">—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Pagination */}
            {camTotal > PAGE_SIZE && (
              <div className="flex items-center justify-between mt-4">
                <span className="text-xs text-gray-500">{camTotal} detectii • Pagina {camPage + 1}/{camTotalPages}</span>
                <div className="flex gap-2">
                  <button disabled={camPage === 0} onClick={() => setCamPage(p => p - 1)} className="px-3 py-1.5 bg-gray-800 text-gray-300 rounded-lg text-xs disabled:opacity-30 hover:bg-gray-700">← Înapoi</button>
                  <button disabled={camPage >= camTotalPages - 1} onClick={() => setCamPage(p => p + 1)} className="px-3 py-1.5 bg-gray-800 text-gray-300 rounded-lg text-xs disabled:opacity-30 hover:bg-gray-700">Înainte →</button>
                </div>
              </div>
            )}
          </>
        )}

        {/* ═══════════ LPSR DETECTIONS TABLE ═══════════ */}
        {tab === 'lpsr' && !isLoading && (
          <>
            {lpsrDetections.length === 0 ? (
              <div className="text-center py-16 text-gray-500">
                {debouncedSearch ? `Niciun rezultat pentru "${debouncedSearch}"` : 'Nicio detecție LPSR încă'}
              </div>
            ) : (
              <div className="bg-gray-900/60 rounded-xl border border-gray-800 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-800 text-gray-500 text-xs uppercase tracking-wider">
                        <th className="text-left px-4 py-3">OCR Original</th>
                        <th className="text-left px-4 py-3">OCR Super Resolution</th>
                        <th className="text-left px-4 py-3">Sursă</th>
                        <th className="text-left px-4 py-3">Data</th>
                        <th className="text-center px-4 py-3">Imagine SR</th>
                        <th className="text-center px-4 py-3">Acțiuni</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lpsrDetections.map((det) => (
                        <tr key={det.id} className="border-b border-gray-800/50 hover:bg-gray-800/30 transition-colors">
                          <td className="px-4 py-3">
                            <span className="font-mono font-bold text-white tracking-wider">{det.plate_hr || '—'}</span>
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-mono font-bold text-purple-400 tracking-wider">{det.plate_sr || '—'}</span>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`text-xs px-2 py-0.5 rounded-full ${det.source_type === 'video' ? 'bg-blue-500/20 text-blue-400' : 'bg-green-500/20 text-green-400'}`}>
                              {det.source_type === 'video' ? `Video ${det.video_timestamp != null ? `@${Number(det.video_timestamp).toFixed(1)}s` : ''}` : 'Imagine'}
                            </span>
                            {det.original_filename && (
                              <p className="text-gray-600 text-xs mt-0.5 truncate max-w-[150px]">{det.original_filename}</p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-gray-400 text-xs">
                            {new Date(det.created_at).toLocaleString('ro-RO')}
                          </td>
                          <td className="px-4 py-3 text-center">
                            {det.image_sr_base64 ? (
                              <button
                                onClick={() => setSelectedImage(`data:image/png;base64,${det.image_sr_base64}`)}
                                className="inline-block"
                              >
                                <img
                                  src={`data:image/png;base64,${det.image_sr_base64}`}
                                  alt="SR"
                                  className="h-8 rounded border border-purple-700 hover:border-purple-400 transition-colors cursor-pointer"
                                />
                              </button>
                            ) : <span className="text-gray-600 text-xs">—</span>}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <button
                              onClick={() => handleDeleteLpsr(det.id)}
                              className="text-red-500/60 hover:text-red-400 transition-colors"
                              title="Șterge"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Pagination */}
            {lpsrTotal > PAGE_SIZE && (
              <div className="flex items-center justify-between mt-4">
                <span className="text-xs text-gray-500">{lpsrTotal} detectii LPSR • Pagina {lpsrPage + 1}/{lpsrTotalPages}</span>
                <div className="flex gap-2">
                  <button disabled={lpsrPage === 0} onClick={() => setLpsrPage(p => p - 1)} className="px-3 py-1.5 bg-gray-800 text-gray-300 rounded-lg text-xs disabled:opacity-30 hover:bg-gray-700">← Înapoi</button>
                  <button disabled={lpsrPage >= lpsrTotalPages - 1} onClick={() => setLpsrPage(p => p + 1)} className="px-3 py-1.5 bg-gray-800 text-gray-300 rounded-lg text-xs disabled:opacity-30 hover:bg-gray-700">Înainte →</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
