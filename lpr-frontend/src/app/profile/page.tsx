'use client';
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import AnimatedBackground from '@/components/AnimatedBackground';
import { getToken, clearToken, disconnect } from '@/lib/socket';
import { getProfile, changePassword, type UserProfile } from '@/lib/api';

export default function ProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  
  // Schimbare parolă
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.push('/login');
      return;
    }

    loadProfile();
  }, [router]);

  async function loadProfile() {
    try {
      const data = await getProfile();
      setProfile(data);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (newPassword !== confirmPassword) {
      setError('Parolele nu coincid!');
      return;
    }

    if (newPassword.length < 6) {
      setError('Parola trebuie să aibă minim 6 caractere!');
      return;
    }

    setSaving(true);

    try {
      await changePassword(currentPassword, newPassword);
      setSuccess('Parola a fost schimbată cu succes!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswordForm(false);
    } catch (err) {
      if (err instanceof Error) {
        setError(err.message);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = () => {
    clearToken();
    disconnect();
    router.push('/login');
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
      
      <div className="container mx-auto p-6 max-w-2xl">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <h1 className="text-3xl font-bold text-blue-400">LPR_Profile</h1>
          <button
            onClick={() => router.push('/dashboard')}
            className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition-colors"
          >
            ← Dashboard
          </button>
        </div>

        {/* Mesaje */}
        {error && (
          <div className="mb-4 p-4 bg-red-500/20 border border-red-500/50 rounded-lg text-red-400">
            {error}
          </div>
        )}
        {success && (
          <div className="mb-4 p-4 bg-green-500/20 border border-green-500/50 rounded-lg text-green-400">
            {success}
          </div>
        )}

        {/* Card Profil */}
        <div className="bg-black/60 backdrop-blur-xl rounded-2xl border border-blue-500/20 p-6 mb-6">
          <div className="flex items-center gap-4 mb-6">
            <div className="w-20 h-20 bg-gradient-to-br from-blue-500 to-blue-700 rounded-full flex items-center justify-center text-3xl font-bold text-white">
              {profile?.username?.charAt(0).toUpperCase() || 'U'}
            </div>
            <div>
              <h2 className="text-xl font-semibold text-white">{profile?.username}</h2>
              <p className="text-gray-400">{profile?.email}</p>
              <span className={`inline-block mt-1 px-2 py-0.5 text-xs rounded ${
                profile?.role === 'admin' 
                  ? 'bg-purple-500/30 text-purple-300' 
                  : 'bg-blue-500/30 text-blue-300'
              }`}>
                {profile?.role}
              </span>
            </div>
          </div>

          {/* Info cont - read only */}
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-400 mb-1">Username</label>
              <div className="w-full px-4 py-2.5 bg-black/40 border border-gray-600 rounded-lg text-white">
                {profile?.username}
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-400 mb-1">Email</label>
              <div className="w-full px-4 py-2.5 bg-black/40 border border-gray-600 rounded-lg text-white">
                {profile?.email}
              </div>
            </div>
            <div className="flex gap-4">
              <div className="flex-1">
                <label className="block text-sm font-medium text-gray-400 mb-1">Rol</label>
                <div className="w-full px-4 py-2.5 bg-black/40 border border-gray-600 rounded-lg text-white capitalize">
                  {profile?.role}
                </div>
              </div>
              <div className="flex-1">
                <label className="block text-sm font-medium text-gray-400 mb-1">Status</label>
                <div className={`w-full px-4 py-2.5 bg-black/40 border border-gray-600 rounded-lg ${profile?.is_active ? 'text-green-400' : 'text-red-400'}`}>
                  {profile?.is_active ? 'Activ' : 'Inactiv'}
                </div>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-400 mb-1">Membru din</label>
              <div className="w-full px-4 py-2.5 bg-black/40 border border-gray-600 rounded-lg text-white">
                {profile?.created_at ? new Date(profile.created_at).toLocaleDateString('ro-RO', { 
                  year: 'numeric', 
                  month: 'long', 
                  day: 'numeric' 
                }) : '-'}
              </div>
            </div>
          </div>
        </div>

        {/* Schimbare parolă */}
        <div className="bg-black/60 backdrop-blur-xl rounded-2xl border border-blue-500/20 p-6 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-white">🔐 Schimbă parola</h3>
            <button
              onClick={() => setShowPasswordForm(!showPasswordForm)}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm transition-colors"
            >
              {showPasswordForm ? 'Anulează' : 'Schimbă parola'}
            </button>
          </div>

          {showPasswordForm && (
            <form onSubmit={handleChangePassword} className="space-y-4 mt-4">
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">Parola curentă</label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-4 py-2.5 bg-black/70 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  placeholder="Introdu parola curentă"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">Parola nouă</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-4 py-2.5 bg-black/70 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  placeholder="Minim 6 caractere"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">Confirmă parola nouă</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-4 py-2.5 bg-black/70 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  placeholder="Repetă parola nouă"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full bg-green-600 hover:bg-green-700 disabled:bg-green-900 text-white font-semibold py-2.5 rounded-lg transition-colors"
              >
                {saving ? 'Se schimbă...' : 'Confirmă schimbarea'}
              </button>
            </form>
          )}
        </div>

        {/* Logout */}
        <button
          onClick={handleLogout}
          className="w-full bg-red-600/20 hover:bg-red-600/40 border border-red-500/50 text-red-400 font-semibold py-3 rounded-lg transition-colors"
        >
          🚪 Deconectare
        </button>
      </div>
    </div>
  );
}
