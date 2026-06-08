'use client';
import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import AnimatedBackground from '@/components/AnimatedBackground';
import CameraView from '@/components/CameraView';
import AddCameraModal from '@/components/AddCameraModal';
import EditCameraModal from '@/components/EditCameraModal';
import DetectionDetailModal from '@/components/DetectionDetailModal';
import VideoProcessModal from '@/components/VideoProcessModal';
import WebcamProcessModal from '@/components/WebcamProcessModal';
import LiveStreamModal from '@/components/LiveStreamModal';
import { getCameras, getAllDetections, removeMyCamera, API_URL, type Camera, type PlateDetection, type PlateDetectionWithCamera } from '@/lib/api';
import { getToken, connect, on, clearToken, disconnect } from '@/lib/socket';

// Funcție pentru a obține rolul din token
function getUserRole(): string | null {
  const token = getToken();
  if (!token) return null;
  
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    return payload.role || null;
  } catch {
    return null;
  }
}

export default function DashboardPage() {
  const router = useRouter();
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [selectedCamera, setSelectedCamera] = useState<Camera | null>(null);
  const [recentDetections, setRecentDetections] = useState<PlateDetectionWithCamera[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showAddCamera, setShowAddCamera] = useState(false);
  const [showVideoProcess, setShowVideoProcess] = useState(false);
  const [showWebcam, setShowWebcam] = useState(false);
  const [showLiveStream, setShowLiveStream] = useState(false);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<Camera | null>(null);
  const [editCamera, setEditCamera] = useState<Camera | null>(null);
  const [removing, setRemoving] = useState(false);
  const [selectedDetection, setSelectedDetection] = useState<PlateDetectionWithCamera | null>(null);

  // Verifică autentificarea
  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.push('/login');
      return;
    }

    // Setează rolul utilizatorului
    setUserRole(getUserRole());

    // Conectăm WebSocket
    connect();

    // Listener pentru rezultate LPR în timp real
    const cleanupLpr = on('lpr_result', (msg) => {
      const detection: PlateDetectionWithCamera = {
        id: Date.now(),
        plate_text: msg.plate_text,
        confidence: msg.confidence,
        image_path: msg.image_path || null,
        vehicle_image_path: msg.vehicle_image_path || null,
        detected_at: msg.detected_at,
        camera_id: msg.camera_id,
        camera_name: 'Live',
      };
      setRecentDetections(prev => [detection, ...prev].slice(0, 20));
    });

    return () => {
      cleanupLpr();
    };
  }, [router]);

  // Încarcă camerele și detecțiile
  useEffect(() => {
    async function loadData() {
      try {
        const [camerasData, detectionsData] = await Promise.all([
          getCameras(),
          getAllDetections(20)
        ]);
        setCameras(camerasData);
        setRecentDetections(detectionsData.detections);
      } catch (err) {
        if (err instanceof Error) {
          setError(err.message);
        }
      } finally {
        setLoading(false);
      }
    }

    if (getToken()) {
      loadData();
    }
  }, []);

  const handleLogout = () => {
    clearToken();
    disconnect();
    router.push('/login');
  };

  const openCamera = (camera: Camera) => {
    setSelectedCamera(camera);
  };

  const closeCamera = () => {
    setSelectedCamera(null);
  };

  const handleCameraAdded = (camera: Camera) => {
    setCameras(prev => [...prev, camera]);
  };

  const handleRemoveCamera = async () => {
    if (!confirmRemove) return;
    setRemoving(true);
    try {
      await removeMyCamera(confirmRemove.id);
      setCameras(prev => prev.filter(c => c.id !== confirmRemove.id));
      setConfirmRemove(null);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      }
    } finally {
      setRemoving(false);
    }
  };

  if (loading) {
    return (
      <div className="relative min-h-screen flex items-center justify-center">
        <AnimatedBackground />
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-blue-500 mx-auto mb-4"></div>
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
            <h1 className="text-3xl font-bold text-white">Dashboard LPR</h1>
            <p className="text-gray-400 mt-1">Monitorizare camere și detecții</p>
          </div>
          <div className="flex items-center gap-3">
            {userRole === 'admin' && (
              <button
                onClick={() => router.push('/admin/users')}
                className="px-4 py-2 bg-purple-600/20 hover:bg-purple-600/40 text-purple-400 rounded-lg transition-colors border border-purple-500/30"
              >
                Administrare utilizatori
              </button>
            )}
            <button
              onClick={handleLogout}
              className="px-4 py-2 bg-red-600/20 hover:bg-red-600/40 text-red-400 rounded-lg transition-colors border border-red-500/30"
            >
              Deconectare
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-500/20 border border-red-500/50 rounded-lg text-red-400">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Cameras Grid */}
          <div className="lg:col-span-2">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold text-blue-400">Camere disponibile</h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowVideoProcess(true)}
                  className="flex items-center gap-2 px-4 py-2 bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 rounded-lg transition-colors border border-blue-500/30"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                  </svg>
                  Upload video
                </button>
                <button
                  onClick={() => setShowWebcam(true)}
                  className="flex items-center gap-2 px-4 py-2 bg-emerald-600/20 hover:bg-emerald-600/40 text-emerald-400 rounded-lg transition-colors border border-emerald-500/30"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                  </svg>
                  Cameră web
                </button>
                <button
                  onClick={() => setShowLiveStream(true)}
                  className="flex items-center gap-2 px-4 py-2 bg-purple-600/20 hover:bg-purple-600/40 text-purple-400 rounded-lg transition-colors border border-purple-500/30"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                  </svg>
                  Flux live
                </button>
                {userRole === 'admin' && (
                  <button
                    onClick={() => setShowAddCamera(true)}
                    className="flex items-center gap-2 px-4 py-2 bg-green-600/20 hover:bg-green-600/40 text-green-400 rounded-lg transition-colors border border-green-500/30"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                    Adaugă cameră
                  </button>
                )}
              </div>
            </div>
            
            {cameras.length === 0 ? (
              <div className="bg-black/50 backdrop-blur-md rounded-xl p-8 text-center border border-blue-500/20">
                <p className="text-gray-400">Nu ai acces la nicio cameră.</p>
                <p className="text-sm text-gray-500 mt-2">Contactează administratorul pentru permisiuni.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {cameras.map((camera) => (
                  <div
                    key={camera.id}
                    className="bg-black/50 backdrop-blur-md rounded-xl p-4 border border-blue-500/20 hover:border-blue-500/50 transition-all hover:shadow-[0_0_20px_rgba(59,130,246,0.2)] group"
                  >
                    <div className="flex items-center gap-3">
                      <div 
                        onClick={() => openCamera(camera)}
                        className="w-12 h-12 bg-blue-500/20 rounded-lg flex items-center justify-center cursor-pointer"
                      >
                        <svg className="w-6 h-6 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                        </svg>
                      </div>
                      <div 
                        onClick={() => openCamera(camera)}
                        className="flex-1 cursor-pointer"
                      >
                        <h3 className="font-semibold text-white group-hover:text-blue-400 transition-colors">
                          {camera.name}
                        </h3>
                        <p className="text-sm text-gray-500">{camera.location}</p>
                      </div>
                      <div className={`w-3 h-3 rounded-full ${camera.is_active ? 'bg-green-500' : 'bg-gray-500'}`}></div>
                      {userRole === 'admin' && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditCamera(camera);
                          }}
                          className="p-2 text-gray-500 hover:text-blue-400 hover:bg-blue-500/10 rounded-lg transition-colors"
                          title="Editează camera"
                        >
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                          </svg>
                        </button>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmRemove(camera);
                        }}
                        className="p-2 text-gray-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors"
                        title="Elimină accesul la cameră"
                      >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent Detections */}
          <div className="lg:col-span-1">
            <h2 className="text-xl font-semibold text-blue-400 mb-4">Detecții recente</h2>
            <div className="bg-black/50 backdrop-blur-md rounded-xl border border-blue-500/20 p-4 max-h-[500px] overflow-y-auto">
              {recentDetections.length === 0 ? (
                <p className="text-gray-500 text-center py-4">Nicio detecție încă</p>
              ) : (
                <div className="space-y-2">
                  {recentDetections.map((detection) => {
                    const conf = detection.confidence !== null ? Number(detection.confidence) : null;
                    const borderColor = conf === null ? 'border-blue-500/20'
                      : conf >= 0.8 ? 'border-green-500/40'
                      : conf >= 0.5 ? 'border-orange-500/40'
                      : 'border-red-500/40';
                    const bgColor = conf === null ? 'bg-blue-500/10'
                      : conf >= 0.8 ? 'bg-green-500/10'
                      : conf >= 0.5 ? 'bg-orange-500/10'
                      : 'bg-red-500/10';
                    const dotColor = conf === null ? 'bg-gray-500'
                      : conf >= 0.8 ? 'bg-green-500'
                      : conf >= 0.5 ? 'bg-orange-500'
                      : 'bg-red-500';
                    const confLabel = conf === null ? '' : conf >= 0.8 ? 'Sigur' : conf >= 0.5 ? 'Parțial' : 'Nesigur';
                    const confColor = conf === null ? 'text-gray-500'
                      : conf >= 0.8 ? 'text-green-400'
                      : conf >= 0.5 ? 'text-orange-400'
                      : 'text-red-400';
                    return (
                    <div
                      key={detection.id}
                      className={`${bgColor} border ${borderColor} rounded-lg px-3 py-2 animate-fadeIn cursor-pointer hover:brightness-125 transition-all`}
                      onClick={() => setSelectedDetection(detection)}
                    >
                      {detection.image_path && (
                        <div className="mb-2 rounded overflow-hidden border border-gray-700/50">
                          <img
                            src={`${API_URL}/uploads/${detection.image_path}`}
                            alt={detection.plate_text}
                            className="w-full h-auto object-contain max-h-24"
                            loading="lazy"
                          />
                        </div>
                      )}
                      <div className="flex justify-between items-start">
                        <div className="font-mono text-lg text-white font-bold">
                          {detection.plate_text}
                        </div>
                        {detection.camera_name && (
                          <span className="text-xs bg-blue-600/30 text-blue-300 px-2 py-0.5 rounded">
                            {detection.camera_name}
                          </span>
                        )}
                      </div>
                      <div className="flex justify-between items-center text-xs mt-1">
                        {conf !== null ? (
                          <span className={`flex items-center gap-1 ${confColor}`}>
                            <span className={`w-2 h-2 rounded-full ${dotColor}`}></span>
                            {(conf * 100).toFixed(1)}% {confLabel}
                          </span>
                        ) : <span></span>}
                        <span className="text-gray-500">
                          {new Date(detection.detected_at).toLocaleString('ro-RO', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Modal pentru Camera View */}
        {selectedCamera && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <div className="w-full max-w-4xl">
              <CameraView camera={selectedCamera} onClose={closeCamera} />
            </div>
          </div>
        )}

        {/* Modal pentru adăugare cameră */}
        {showAddCamera && (
          <AddCameraModal
            onClose={() => setShowAddCamera(false)}
            onCameraAdded={handleCameraAdded}
          />
        )}

        {/* Modal pentru editare cameră */}
        {editCamera && (
          <EditCameraModal
            camera={editCamera}
            onClose={() => setEditCamera(null)}
            onCameraUpdated={(updated) => {
              setCameras(cameras.map(c => c.id === updated.id ? updated : c));
              setEditCamera(null);
            }}
            onCameraDeleted={(id) => {
              setCameras(cameras.filter(c => c.id !== id));
              setEditCamera(null);
            }}
          />
        )}

        {/* Modal pentru procesare video */}
        {showVideoProcess && (
          <VideoProcessModal onClose={() => setShowVideoProcess(false)} />
        )}

        {/* Modal pentru cameră web */}
        {showWebcam && (
          <WebcamProcessModal onClose={() => setShowWebcam(false)} />
        )}

        {/* Modal pentru flux live */}
        {showLiveStream && (
          <LiveStreamModal onClose={() => setShowLiveStream(false)} />
        )}

        {/* Dialog confirmare eliminare cameră */}
        {confirmRemove && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <div className="bg-gray-900/95 backdrop-blur-md rounded-2xl border border-red-500/30 shadow-2xl p-6 max-w-md w-full">
              <h3 className="text-xl font-bold text-white mb-4">Confirmare eliminare</h3>
              <p className="text-gray-300 mb-6">
                Ești sigur că vrei să elimini accesul la camera <span className="font-semibold text-red-400">"{confirmRemove.name}"</span>?
              </p>
              <p className="text-sm text-gray-500 mb-6">
                Vei pierde accesul la această cameră. Contactează administratorul pentru a-l primi înapoi.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setConfirmRemove(null)}
                  className="flex-1 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition-colors"
                >
                  Anulează
                </button>
                <button
                  onClick={handleRemoveCamera}
                  disabled={removing}
                  className="flex-1 py-2 bg-red-600 hover:bg-red-700 disabled:bg-gray-600 text-white rounded-lg transition-colors"
                >
                  {removing ? 'Se elimină...' : 'Elimină'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal detalii detecție */}
        {selectedDetection && (
          <DetectionDetailModal
            detection={selectedDetection}
            onClose={() => setSelectedDetection(null)}
          />
        )}
      </div>
    </div>
  );
}