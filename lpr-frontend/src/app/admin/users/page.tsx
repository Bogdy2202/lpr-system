'use client';
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import AnimatedBackground from '@/components/AnimatedBackground';
import { 
  getAllUsers, 
  getAllCameras,
  getUserPermissions, 
  addCameraPermission,
  removeCameraPermission,
  type User, 
  type Camera 
} from '@/lib/api';
import { getToken } from '@/lib/socket';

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

export default function AdminUsersPage() {
  const router = useRouter();
  const [users, setUsers] = useState<User[]>([]);
  const [allCameras, setAllCameras] = useState<Camera[]>([]);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [userCameras, setUserCameras] = useState<Camera[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingPermissions, setLoadingPermissions] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showAddPermission, setShowAddPermission] = useState(false);

  // Verifică autentificarea și rolul
  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.push('/login');
      return;
    }

    const role = getUserRole();
    if (role !== 'admin') {
      router.push('/dashboard');
      return;
    }

    loadData();
  }, [router]);

  const loadData = async () => {
    try {
      const [usersData, camerasData] = await Promise.all([
        getAllUsers(),
        getAllCameras()
      ]);
      setUsers(usersData);
      setAllCameras(camerasData);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  };

  const selectUser = async (user: User) => {
    setSelectedUser(user);
    setLoadingPermissions(true);
    setError('');
    setSuccess('');

    try {
      const cameras = await getUserPermissions(user.id);
      setUserCameras(cameras);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      }
    } finally {
      setLoadingPermissions(false);
    }
  };

  const handleRemovePermission = async (cameraId: number) => {
    if (!selectedUser) return;
    setError('');

    try {
      await removeCameraPermission(cameraId, selectedUser.id);
      setUserCameras(prev => prev.filter(c => c.id !== cameraId));
      setSuccess('Permisiune revocată cu succes');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      }
    }
  };

  const handleAddPermission = async (cameraId: number) => {
    if (!selectedUser) return;
    setError('');

    try {
      await addCameraPermission(cameraId, selectedUser.id);
      const camera = allCameras.find(c => c.id === cameraId);
      if (camera) {
        setUserCameras(prev => [...prev, camera]);
      }
      setShowAddPermission(false);
      setSuccess('Permisiune acordată cu succes');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      }
    }
  };

  // Camere la care userul NU are acces
  const availableCameras = allCameras.filter(
    c => !userCameras.find(uc => uc.id === c.id)
  );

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
            <h1 className="text-3xl font-bold text-white">Administrare Utilizatori</h1>
            <p className="text-gray-400 mt-1">Gestionează accesul utilizatorilor la camere</p>
          </div>
          <button
            onClick={() => router.push('/dashboard')}
            className="px-4 py-2 bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 rounded-lg transition-colors border border-blue-500/30"
          >
            ← Înapoi la Dashboard
          </button>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-500/20 border border-red-500/50 rounded-lg text-red-400">
            {error}
          </div>
        )}

        {success && (
          <div className="mb-6 p-4 bg-green-500/20 border border-green-500/50 rounded-lg text-green-400">
            {success}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Lista utilizatori */}
          <div className="lg:col-span-1">
            <h2 className="text-xl font-semibold text-blue-400 mb-4">Utilizatori</h2>
            <div className="bg-black/50 backdrop-blur-md rounded-xl border border-blue-500/20 p-4 max-h-[600px] overflow-y-auto">
              {users.length === 0 ? (
                <p className="text-gray-500 text-center py-4">Niciun utilizator</p>
              ) : (
                <div className="space-y-2">
                  {users.map((user) => (
                    <div
                      key={user.id}
                      onClick={() => selectUser(user)}
                      className={`p-3 rounded-lg cursor-pointer transition-all ${
                        selectedUser?.id === user.id
                          ? 'bg-blue-500/30 border border-blue-500/50'
                          : 'bg-black/30 border border-gray-700 hover:border-blue-500/30'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium text-white">{user.username}</p>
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
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Permisiuni utilizator */}
          <div className="lg:col-span-2">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold text-blue-400">
                {selectedUser ? `Camerele lui ${selectedUser.username}` : 'Selectează un utilizator'}
              </h2>
              {selectedUser && (
                <button
                  onClick={() => setShowAddPermission(true)}
                  className="flex items-center gap-2 px-4 py-2 bg-green-600/20 hover:bg-green-600/40 text-green-400 rounded-lg transition-colors border border-green-500/30"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                  </svg>
                  Adaugă acces
                </button>
              )}
            </div>

            <div className="bg-black/50 backdrop-blur-md rounded-xl border border-blue-500/20 p-4">
              {!selectedUser ? (
                <div className="text-center py-12">
                  <svg className="w-16 h-16 text-gray-600 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                  </svg>
                  <p className="text-gray-500">Selectează un utilizator din lista din stânga</p>
                </div>
              ) : loadingPermissions ? (
                <div className="flex items-center justify-center py-12">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
                </div>
              ) : userCameras.length === 0 ? (
                <div className="text-center py-12">
                  <svg className="w-16 h-16 text-gray-600 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                  </svg>
                  <p className="text-gray-500">Utilizatorul nu are acces la nicio cameră</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {userCameras.map((camera) => (
                    <div
                      key={camera.id}
                      className="flex items-center justify-between p-3 bg-blue-500/10 rounded-lg border border-blue-500/20"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-blue-500/20 rounded-lg flex items-center justify-center">
                          <svg className="w-5 h-5 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                          </svg>
                        </div>
                        <div>
                          <p className="font-medium text-white">{camera.name}</p>
                          <p className="text-xs text-gray-500">{camera.location}</p>
                        </div>
                      </div>
                      <button
                        onClick={() => handleRemovePermission(camera.id)}
                        className="p-2 text-gray-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors"
                        title="Revocă accesul"
                      >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Modal adăugare permisiune */}
        {showAddPermission && selectedUser && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <div className="bg-gray-900/95 backdrop-blur-md rounded-2xl border border-blue-500/30 shadow-2xl p-6 max-w-md w-full">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-xl font-bold text-white">Adaugă acces la cameră</h3>
                <button
                  onClick={() => setShowAddPermission(false)}
                  className="text-gray-400 hover:text-white transition-colors"
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <p className="text-gray-400 text-sm mb-4">
                Selectează camera la care vrei să acorzi acces utilizatorului <span className="text-white font-medium">{selectedUser.username}</span>:
              </p>

              {availableCameras.length === 0 ? (
                <p className="text-gray-500 text-center py-8">
                  Utilizatorul are deja acces la toate camerele
                </p>
              ) : (
                <div className="max-h-60 overflow-y-auto space-y-2">
                  {availableCameras.map((camera) => (
                    <div
                      key={camera.id}
                      onClick={() => handleAddPermission(camera.id)}
                      className="flex items-center gap-3 p-3 bg-black/30 border border-gray-700 hover:border-green-500/50 hover:bg-green-500/10 rounded-lg cursor-pointer transition-all"
                    >
                      <div className="w-10 h-10 bg-blue-500/20 rounded-lg flex items-center justify-center">
                        <svg className="w-5 h-5 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                        </svg>
                      </div>
                      <div className="flex-1">
                        <p className="font-medium text-white">{camera.name}</p>
                        <p className="text-xs text-gray-500">{camera.location}</p>
                      </div>
                      <svg className="w-5 h-5 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                      </svg>
                    </div>
                  ))}
                </div>
              )}

              <button
                onClick={() => setShowAddPermission(false)}
                className="w-full mt-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition-colors"
              >
                Închide
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
