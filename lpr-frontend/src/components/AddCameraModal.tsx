'use client';
import React, { useState, useEffect } from 'react';
import { 
  createCamera, 
  getAllUsers, 
  addCameraPermission,
  type User,
  type Camera 
} from '@/lib/api';

interface AddCameraModalProps {
  onClose: () => void;
  onCameraAdded: (camera: Camera) => void;
}

export default function AddCameraModal({ onClose, onCameraAdded }: AddCameraModalProps) {
  const [step, setStep] = useState<'details' | 'permissions'>('details');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  
  // Form data
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [rtspUrl, setRtspUrl] = useState('');
  const [ip, setIp] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  
  // Camera creată
  const [createdCamera, setCreatedCamera] = useState<Camera | null>(null);
  
  // Users pentru permisiuni
  const [users, setUsers] = useState<User[]>([]);
  const [selectedUsers, setSelectedUsers] = useState<Set<number>>(new Set());
  const [loadingUsers, setLoadingUsers] = useState(false);

  // Încarcă utilizatorii când trecem la step 2
  useEffect(() => {
    if (step === 'permissions') {
      loadUsers();
    }
  }, [step]);

  const loadUsers = async () => {
    setLoadingUsers(true);
    try {
      const usersData = await getAllUsers();
      setUsers(usersData);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      }
    } finally {
      setLoadingUsers(false);
    }
  };

  const handleCreateCamera = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const camera = await createCamera({
        name,
        location,
        rtsp_url: rtspUrl,
        ip: ip || undefined,
        is_active: isActive,
        latitude: latitude ? parseFloat(latitude) : null,
        longitude: longitude ? parseFloat(longitude) : null,
      });
      
      setCreatedCamera(camera);
      setSuccess('Cameră creată cu succes!');
      setStep('permissions');
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  };

  const toggleUser = (userId: number) => {
    const newSelected = new Set(selectedUsers);
    if (newSelected.has(userId)) {
      newSelected.delete(userId);
    } else {
      newSelected.add(userId);
    }
    setSelectedUsers(newSelected);
  };

  const handleAddPermissions = async () => {
    if (!createdCamera) return;
    
    setError('');
    setLoading(true);

    try {
      // Adaugă permisiuni pentru utilizatorii selectați
      for (const userId of selectedUsers) {
        await addCameraPermission(createdCamera.id, userId);
      }
      
      setSuccess('Permisiuni acordate cu succes!');
      onCameraAdded(createdCamera);
      
      // Așteaptă puțin să vadă mesajul de succes
      setTimeout(() => {
        onClose();
      }, 1000);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSkipPermissions = () => {
    if (createdCamera) {
      onCameraAdded(createdCamera);
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-lg bg-gray-900/95 backdrop-blur-md rounded-2xl border border-blue-500/30 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-blue-500/20">
          <h2 className="text-xl font-bold text-white">
            {step === 'details' ? 'Adaugă cameră nouă' : 'Setează permisiuni'}
          </h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors"
          >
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

          {step === 'details' ? (
            <form onSubmit={handleCreateCamera} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Nume cameră *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  placeholder="Ex: Intrare Principală"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Locație *
                </label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  required
                  className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  placeholder="Ex: Clădirea A, Etaj 1"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  RTSP URL *
                </label>
                <input
                  type="text"
                  value={rtspUrl}
                  onChange={(e) => setRtspUrl(e.target.value)}
                  required
                  className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  placeholder="Ex: rtsp://admin:parola@192.168.1.64:554/Streaming/Channels/101"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Adresă IP
                </label>
                <input
                  type="text"
                  value={ip}
                  onChange={(e) => setIp(e.target.value)}
                  className="w-full px-4 py-2 bg-black/50 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  placeholder="Ex: 192.168.1.100"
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
                  id="isActive"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 rounded border-blue-500/30 bg-black/50 text-blue-500 focus:ring-blue-500"
                />
                <label htmlFor="isActive" className="text-sm text-gray-300">
                  Cameră activă
                </label>
              </div>

              <button
                type="submit"
                disabled={loading || !name || !location || !rtspUrl}
                className="w-full py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white font-semibold rounded-lg transition-colors"
              >
                {loading ? 'Se creează...' : 'Creează cameră'}
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              <p className="text-gray-400 text-sm">
                Selectează utilizatorii care vor avea acces la camera "{createdCamera?.name}":
              </p>

              {loadingUsers ? (
                <div className="flex items-center justify-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
                </div>
              ) : (
                <div className="max-h-60 overflow-y-auto space-y-2">
                  {users.map((user) => (
                    <div
                      key={user.id}
                      onClick={() => toggleUser(user.id)}
                      className={`flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-all ${
                        selectedUsers.has(user.id)
                          ? 'bg-blue-500/30 border border-blue-500/50'
                          : 'bg-black/30 border border-gray-700 hover:border-blue-500/30'
                      }`}
                    >
                      <div className={`w-5 h-5 rounded border-2 flex items-center justify-center ${
                        selectedUsers.has(user.id)
                          ? 'bg-blue-500 border-blue-500'
                          : 'border-gray-500'
                      }`}>
                        {selectedUsers.has(user.id) && (
                          <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </div>
                      <div className="flex-1">
                        <p className="text-white font-medium">{user.username}</p>
                        <p className="text-xs text-gray-500">{user.email}</p>
                      </div>
                      <span className={`text-xs px-2 py-0.5 rounded ${
                        user.role === 'admin' 
                          ? 'bg-purple-500/30 text-purple-300' 
                          : 'bg-gray-500/30 text-gray-300'
                      }`}>
                        {user.role}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-3 pt-4">
                <button
                  onClick={handleSkipPermissions}
                  className="flex-1 py-3 bg-gray-700 hover:bg-gray-600 text-white font-semibold rounded-lg transition-colors"
                >
                  Sari peste
                </button>
                <button
                  onClick={handleAddPermissions}
                  disabled={loading || selectedUsers.size === 0}
                  className="flex-1 py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white font-semibold rounded-lg transition-colors"
                >
                  {loading ? 'Se salvează...' : `Acordă acces (${selectedUsers.size})`}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Step indicator */}
        <div className="flex justify-center gap-2 pb-6">
          <div className={`w-2 h-2 rounded-full ${step === 'details' ? 'bg-blue-500' : 'bg-gray-600'}`}></div>
          <div className={`w-2 h-2 rounded-full ${step === 'permissions' ? 'bg-blue-500' : 'bg-gray-600'}`}></div>
        </div>
      </div>
    </div>
  );
}
