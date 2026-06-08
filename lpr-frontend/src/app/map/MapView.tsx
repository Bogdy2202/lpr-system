'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { getMapSummary, getPlateTrack, type CameraMapSummary, type PlateTrackPoint } from '@/lib/api';

const IMAGE_WIDTH = 3309;
const IMAGE_HEIGHT = 2339;
const IMAGE_RATIO = IMAGE_WIDTH / IMAGE_HEIGHT;

const PLAN_BOUNDS = {
  south: 44.4165,
  west: 26.0830,
  north: 44.4200,
  east: 26.0898,
};

type ImagePoint = {
  x: number;
  y: number;
};

type FitMode = 'width' | 'height' | 'manual';
type CameraPoint = CameraMapSummary & ImagePoint;
type TrackImagePoint = PlateTrackPoint & ImagePoint;

function latLngToImagePoint(latitude: number, longitude: number): ImagePoint {
  const x = ((longitude - PLAN_BOUNDS.west) / (PLAN_BOUNDS.east - PLAN_BOUNDS.west)) * IMAGE_WIDTH;
  const y = ((PLAN_BOUNDS.north - latitude) / (PLAN_BOUNDS.north - PLAN_BOUNDS.south)) * IMAGE_HEIGHT;
  return { x, y };
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('ro-RO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onChange}
      className={`relative h-5 w-10 flex-shrink-0 rounded-full transition-colors ${checked ? 'bg-blue-600' : 'bg-gray-700'}`}
    >
      <span
        className={`absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

function MagnifierIcon({ variant }: { variant: 'plus' | 'minus' }) {
  return (
    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <circle cx="11" cy="11" r="7" strokeWidth={2} />
      <path strokeLinecap="round" strokeWidth={2} d="M16.5 16.5 21 21" />
      {variant === 'plus' ? (
        <>
          <path strokeLinecap="round" strokeWidth={2} d="M11 8v6" />
          <path strokeLinecap="round" strokeWidth={2} d="M8 11h6" />
        </>
      ) : (
        <path strokeLinecap="round" strokeWidth={2} d="M8 11h6" />
      )}
    </svg>
  );
}

export default function MapView() {
  const [cameras, setCameras] = useState<CameraMapSummary[]>([]);
  const [track, setTrack] = useState<PlateTrackPoint[]>([]);
  const [searchPlate, setSearchPlate] = useState('');
  const [searchedPlate, setSearchedPlate] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPlan, setShowPlan] = useState(true);
  const [planOpacity, setPlanOpacity] = useState(1);
  const [showCameras, setShowCameras] = useState(true);
  const [fitMode, setFitMode] = useState<FitMode>('width');
  const [zoomPercent, setZoomPercent] = useState(115);
  const [selectedPoint, setSelectedPoint] = useState<CameraPoint | TrackImagePoint | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getMapSummary()
      .then(setCameras)
      .catch(() => {});
  }, []);

  const camerasWithCoords = useMemo(
    () =>
      cameras
        .filter((camera) => camera.latitude != null && camera.longitude != null)
        .map((camera) => ({
          ...camera,
          ...latLngToImagePoint(camera.latitude!, camera.longitude!),
        })),
    [cameras]
  );

  const camerasWithoutCoords = cameras.filter((camera) => camera.latitude == null || camera.longitude == null);

  const trackWithCoords = useMemo(
    () =>
      track
        .filter((point) => point.latitude != null && point.longitude != null)
        .map((point) => ({
          ...point,
          ...latLngToImagePoint(point.latitude!, point.longitude!),
        })),
    [track]
  );

  const trackPolyline = trackWithCoords.map((point) => `${point.x},${point.y}`).join(' ');
  const mapFrameStyle = useMemo<React.CSSProperties>(() => {
    const common: React.CSSProperties = {
      maxWidth: IMAGE_WIDTH,
      aspectRatio: `${IMAGE_WIDTH} / ${IMAGE_HEIGHT}`,
    };

    if (fitMode === 'height') {
      return {
        ...common,
        width: `min(100%, calc((100vh - 112px) * ${IMAGE_RATIO}))`,
      };
    }

    if (fitMode === 'manual') {
      return {
        ...common,
        width: `${zoomPercent}%`,
      };
    }

    return {
      ...common,
      width: '100%',
    };
  }, [fitMode, zoomPercent]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const plate = searchPlate.trim().toUpperCase();
    if (!plate) return;

    setError('');
    setLoading(true);
    setTrack([]);
    setSelectedPoint(null);

    try {
      const result = await getPlateTrack(plate);
      setTrack(result.track);
      setSearchedPlate(result.plate);
      if (result.track.length === 0) {
        setError(`Nicio detecție găsită pentru "${plate}"`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eroare la căutare');
    } finally {
      setLoading(false);
    }
  };

  const handleClear = () => {
    setTrack([]);
    setSearchedPlate('');
    setSearchPlate('');
    setSelectedPoint(null);
    setError('');
    inputRef.current?.focus();
  };

  return (
    <div className="flex h-screen bg-gray-950 pt-[64px]">
      <div className="z-10 flex w-80 flex-shrink-0 flex-col overflow-hidden border-r border-blue-500/20 bg-gray-900/95">
        <div className="border-b border-blue-500/20 p-4">
          <h1 className="mb-1 text-lg font-bold text-white">Hartă internă</h1>
          <p className="text-xs text-gray-400">
            {camerasWithCoords.length} camere pe plan
            {camerasWithoutCoords.length > 0 && (
              <span className="text-yellow-400"> · {camerasWithoutCoords.length} fără coordonate</span>
            )}
          </p>
        </div>

        <div className="border-b border-blue-500/20 p-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wider text-gray-400">Traseu plăcuță</p>
          <form onSubmit={handleSearch} className="flex gap-2">
            <input
              ref={inputRef}
              type="text"
              value={searchPlate}
              onChange={(e) => setSearchPlate(e.target.value.toUpperCase())}
              placeholder="Ex: B123ABC"
              className="min-w-0 flex-1 rounded-lg border border-blue-500/30 bg-black/50 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-blue-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !searchPlate.trim()}
              className="flex h-9 w-10 items-center justify-center rounded-lg bg-blue-600 text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-700"
              aria-label="Caută"
            >
              {loading ? (
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
              )}
            </button>
          </form>
          {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        </div>

        <div className="flex-1 overflow-y-auto">
          {searchedPlate && track.length > 0 && (
            <div className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <span className="text-sm font-bold text-blue-400">{searchedPlate}</span>
                  <span className="ml-2 text-xs text-gray-400">· {track.length} detecții</span>
                </div>
                <button onClick={handleClear} className="text-xs text-gray-500 transition-colors hover:text-white">
                  Șterge
                </button>
              </div>

              <div className="mb-3 flex gap-3 text-xs text-gray-400">
                <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full bg-green-500" /> Start</span>
                <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full bg-yellow-500" /> Intermediar</span>
                <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full bg-red-500" /> Final</span>
              </div>

              <div className="space-y-2">
                {track.map((point, idx) => (
                  <div key={point.id} className="flex items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
                        idx === 0 ? 'bg-green-500' : idx === track.length - 1 ? 'bg-red-500' : 'bg-yellow-500'
                      }`}
                    >
                      {idx + 1}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">{point.camera_name}</p>
                      <p className="text-xs text-gray-400">{point.location}</p>
                      <p className="text-xs text-blue-300">{formatDate(point.detected_at)}</p>
                      {point.confidence && (
                        <p className="text-xs text-gray-500">Conf: {(point.confidence * 100).toFixed(1)}%</p>
                      )}
                      {(point.latitude == null || point.longitude == null) && (
                        <p className="text-xs text-yellow-500">Fără coordonate</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!searchedPlate && (
            <>
              <div className="border-b border-blue-500/20 p-4">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-medium uppercase tracking-wider text-gray-400">Plan academie</p>
                  <Toggle checked={showPlan} onChange={() => setShowPlan((value) => !value)} />
                </div>
                {showPlan && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-gray-500">Opacitate</span>
                      <span className="text-xs text-blue-400">{Math.round(planOpacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={1}
                      step={0.05}
                      value={planOpacity}
                      onChange={(e) => setPlanOpacity(Number(e.target.value))}
                      className="w-full accent-blue-500"
                    />
                  </div>
                )}
              </div>

              <div className="border-b border-blue-500/20 p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium uppercase tracking-wider text-gray-400">Camere</p>
                  <Toggle checked={showCameras} onChange={() => setShowCameras((value) => !value)} />
                </div>
              </div>

              <div className="border-b border-blue-500/20 p-4">
                <p className="mb-2 text-xs font-medium uppercase tracking-wider text-gray-400">Încadrare</p>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-black/40 p-1">
                  {[
                    { id: 'width', label: 'Lățime' },
                    { id: 'height', label: 'Înălțime' },
                    { id: 'manual', label: 'Manual' },
                  ].map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setFitMode(option.id as FitMode)}
                      className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                        fitMode === option.id
                          ? 'bg-blue-600 text-white'
                          : 'text-gray-400 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                {fitMode === 'manual' && (
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setZoomPercent((value) => Math.max(65, value - 10))}
                      className="flex h-9 w-10 items-center justify-center rounded-lg bg-black/50 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
                      aria-label="Micșorează"
                    >
                      <MagnifierIcon variant="minus" />
                    </button>
                    <div className="flex h-9 min-w-0 flex-1 items-center justify-center rounded-lg border border-blue-500/20 bg-black/30 text-sm font-semibold text-blue-300">
                      {zoomPercent}%
                    </div>
                    <button
                      type="button"
                      onClick={() => setZoomPercent((value) => Math.min(180, value + 10))}
                      className="flex h-9 w-10 items-center justify-center rounded-lg bg-blue-600 text-white transition-colors hover:bg-blue-700"
                      aria-label="Mărește"
                    >
                      <MagnifierIcon variant="plus" />
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {camerasWithoutCoords.length > 0 && !searchedPlate && (
            <div className="p-4">
              <p className="mb-2 text-xs font-medium text-yellow-400">Camere fără coordonate</p>
              <div className="space-y-1">
                {camerasWithoutCoords.map((camera) => (
                  <div key={camera.id} className="rounded bg-black/30 px-2 py-1.5 text-xs text-gray-400">
                    {camera.name}
                  </div>
                ))}
              </div>
            </div>
          )}

          {!searchedPlate && camerasWithCoords.length > 0 && (
            <div className="p-4">
              <p className="mb-2 text-xs font-medium uppercase tracking-wider text-gray-400">Camere active</p>
              <div className="space-y-2">
                {camerasWithCoords.map((camera) => (
                  <button
                    key={camera.id}
                    type="button"
                    onClick={() => setSelectedPoint(camera)}
                    className="flex w-full items-start gap-2 rounded-lg bg-black/30 px-3 py-2 text-left transition-colors hover:bg-black/50"
                  >
                    <div className="mt-1.5 h-2 w-2 flex-shrink-0 rounded-full bg-blue-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-white">{camera.name}</p>
                      <p className="truncate text-xs text-gray-400">{camera.location}</p>
                      {camera.last_detection && (
                        <p className="text-xs text-gray-500">{new Date(camera.last_detection).toLocaleDateString('ro-RO')}</p>
                      )}
                    </div>
                    <span className="text-xs font-medium text-blue-400">{camera.total_detections}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="relative flex-1 overflow-auto bg-neutral-950">
        <div className="flex min-h-full min-w-full items-start justify-center p-6">
          <div
            className="relative bg-black shadow-2xl"
            style={mapFrameStyle}
          >
            {showPlan && (
              <Image
                src="/plan-academie.png"
                alt="Plan academie"
                width={IMAGE_WIDTH}
                height={IMAGE_HEIGHT}
                priority
                className="absolute inset-0 h-full w-full select-none object-contain"
                style={{ opacity: planOpacity }}
                draggable={false}
              />
            )}

            <svg
              className="absolute inset-0 h-full w-full"
              viewBox={`0 0 ${IMAGE_WIDTH} ${IMAGE_HEIGHT}`}
              aria-label="Strat trasee și camere"
            >
              {trackWithCoords.length > 1 && (
                <polyline
                  points={trackPolyline}
                  fill="none"
                  stroke="#22c55e"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray="26 18"
                  opacity="0.95"
                />
              )}

              {showCameras && trackWithCoords.length === 0 && camerasWithCoords.map((camera) => (
                <g
                  key={camera.id}
                  className="cursor-pointer"
                  onClick={() => setSelectedPoint(camera)}
                >
                  <circle cx={camera.x} cy={camera.y} r="24" fill="#2563eb" stroke="#ffffff" strokeWidth="8" />
                  <path
                    d={`M ${camera.x - 10} ${camera.y - 7} h 16 a 4 4 0 0 1 4 4 v 2 l 10 -7 v 22 l -10 -7 v 2 a 4 4 0 0 1 -4 4 h -16 a 4 4 0 0 1 -4 -4 v -12 a 4 4 0 0 1 4 -4 z`}
                    fill="#ffffff"
                  />
                </g>
              ))}

              {trackWithCoords.map((point, idx) => {
                const fill = idx === 0 ? '#22c55e' : idx === trackWithCoords.length - 1 ? '#ef4444' : '#f59e0b';
                return (
                  <g
                    key={point.id}
                    className="cursor-pointer"
                    onClick={() => setSelectedPoint(point)}
                  >
                    <circle cx={point.x} cy={point.y} r="26" fill={fill} stroke="#ffffff" strokeWidth="8" />
                    <text
                      x={point.x}
                      y={point.y + 8}
                      textAnchor="middle"
                      fontSize="24"
                      fontWeight="700"
                      fill="#ffffff"
                    >
                      {idx + 1}
                    </text>
                  </g>
                );
              })}
            </svg>

            {selectedPoint && (
              <div
                className="absolute z-20 min-w-[220px] rounded-lg border border-blue-500/40 bg-gray-950/95 p-3 text-sm shadow-xl"
                style={{
                  left: `${(selectedPoint.x / IMAGE_WIDTH) * 100}%`,
                  top: `${(selectedPoint.y / IMAGE_HEIGHT) * 100}%`,
                  transform: 'translate(18px, 18px)',
                }}
              >
                <div className="mb-2 flex items-start justify-between gap-3">
                  <p className="font-semibold text-white">
                    {'camera_name' in selectedPoint ? selectedPoint.camera_name : selectedPoint.name}
                  </p>
                  <button
                    type="button"
                    onClick={() => setSelectedPoint(null)}
                    className="text-gray-500 transition-colors hover:text-white"
                    aria-label="Închide"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                <p className="text-xs text-gray-400">{selectedPoint.location}</p>
                {'plate_text' in selectedPoint && (
                  <div className="mt-2 border-t border-white/10 pt-2 text-xs text-gray-300">
                    <p className="font-mono font-semibold text-blue-300">{selectedPoint.plate_text}</p>
                    <p>{formatDate(selectedPoint.detected_at)}</p>
                    {selectedPoint.confidence && <p>Conf: {(selectedPoint.confidence * 100).toFixed(1)}%</p>}
                  </div>
                )}
                {'total_detections' in selectedPoint && (
                  <div className="mt-2 border-t border-white/10 pt-2 text-xs text-gray-300">
                    <p>Detecții totale: <span className="font-semibold text-blue-300">{selectedPoint.total_detections}</span></p>
                    {selectedPoint.last_detection && <p>Ultima: {formatDate(selectedPoint.last_detection)}</p>}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {searchedPlate && (
          <div className="absolute right-4 top-4 z-30 rounded-xl border border-blue-500/40 bg-gray-900/95 px-4 py-3 shadow-xl">
            <div className="flex items-center gap-3">
              <div>
                <p className="text-xs text-gray-400">Traseu activ</p>
                <p className="font-mono text-lg font-bold text-blue-400">{searchedPlate}</p>
              </div>
              <button onClick={handleClear} className="ml-2 text-gray-400 transition-colors hover:text-white">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
