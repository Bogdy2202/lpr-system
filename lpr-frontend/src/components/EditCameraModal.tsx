'use client';
import React, { useState } from 'react';
import { updateCamera, deleteCamera, type Camera } from '@/lib/api';

interface EditCameraModalProps {
  camera: Camera;
  onClose: () => void;
  onCameraUpdated: (camera: Camera) => void;
  onCameraDeleted: (cameraId: number) => void;
}

export default function EditCameraModal({ camera, onClose, onCameraUpdated, onCameraDeleted }: EditCameraModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [name, setName] = useState(camera.name);
  const [location, setLocation] = useState(camera.location);
  const [rtspUrl, setRtspUrl] = useState(camera.rtsp_url || '');
  const [ip, setIp] = useState(camera.ip || '');
  const [isActive, setIsActive] = useState(camera.is_active);
  const [latitude, setLatitude] = useState(camera.latitude != null ? String(camera.latitude) : '');
  const [longitude, setLongitude] = useState(camera.longitude != null ? String(camera.longitude) : '');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const updated = await updateCamera(camera.id, {
        name,
        location,
        rtsp_url: rtspUrl || undefined,
        ip: ip || undefined,
        is_active: isActive,
        latitude: latitude ? parseFloat(latitude) : null,
        longitude: longitude ? parseFloat(longitude) : null,
      } as Partial<Camera>);
      setSuccess('Cameră actualizată!');
      onCameraUpdated(updated);
      setTimeout(onClose, 800);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    setError('');
    setLoading(true);
    try {
      await deleteCamera(camera.id);
      onCameraDeleted(camera.id);
      onClose();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-lg bg-gray-900/95 backdrop-blur-md rounded-2xl border border-blue-500/30 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-blue-500/20">
          <h2 className="text-xl font-bold text-white">Editare cameră</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="p-6">
          {error && (
            <div className="mb-4 p-3 bg-red-500/20 border border-red-500/50 rounded-lg text-red-400 text-sm">
              {error}
            </div>
          )}
          {success && (
            <div className="mb-4 p-3 bg-green-500/20 border border-green-500/50 rounded-lg text-green-400 text-sm">
              {success}
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Nume cameră *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Locație *</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                required
                className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">RTSP URL *</label>
              <input
                type="text"
                value={rtspUrl}
                onChange={(e) => setRtspUrl(e.target.value)}
                required
                className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                placeholder="rtsp://admin:parola@192.168.1.64:554/Streaming/Channels/101"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Adresă IP</label>
              <input
                type="text"
                value={ip}
                onChange={(e) => setIp(e.target.value)}
                className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">Latitudine GPS</label>
                <input
                  type="number"
                  step="any"
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                  className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  placeholder="Ex: 44.4315"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">Longitudine GPS</label>
                <input
                  type="number"
                  step="any"
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                  className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  placeholder="Ex: 26.1025"
                />
              </div>
            </div>

            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                id="editIsActive"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 rounded border-blue-500/30 bg-black/50 text-blue-500 focus:ring-blue-500"
              />
              <label htmlFor="editIsActive" className="text-sm text-gray-300">Cameră activă</label>
            </div>

            <div className="text-xs text-gray-500 bg-black/30 rounded-lg p-3">
              <p><span className="text-gray-400">ID:</span> {camera.id}</p>
            </div>

            <button
              type="submit"
              disabled={loading || !name || !location || !rtspUrl}
              className="w-full py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white font-semibold rounded-lg transition-colors"
            >
              {loading ? 'Se salvează...' : 'Salvează modificări'}
            </button>
          </form>

          {/* Delete section */}
          <div className="mt-4 pt-4 border-t border-red-500/20">
            {!confirmDelete ? (
              <button
                onClick={() => setConfirmDelete(true)}
                className="w-full py-2 text-red-400 hover:bg-red-500/10 rounded-lg transition-colors text-sm"
              >
                Șterge cameră permanent
              </button>
            ) : (
              <div className="flex gap-2">
                <button
                  onClick={handleDelete}
                  disabled={loading}
                  className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-semibold"
                >
                  Confirmă ștergerea
                </button>
                <button
                  onClick={() => setConfirmDelete(false)}
                  className="flex-1 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg text-sm"
                >
                  Anulează
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
