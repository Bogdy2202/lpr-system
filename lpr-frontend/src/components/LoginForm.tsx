'use client';
import React, { useState, useEffect } from 'react';
import { login, on, connect, setToken } from '@/lib/socket';

export default function LoginForm() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const handleError = (msg: any) => {
      setError(msg.error || 'Login eșuat');
      setLoading(false);
    };

    const handleLoggedIn = (msg: any) => {
      setToken(msg.token); // Folosim setToken pentru a salva în localStorage
      window.location.href = '/dashboard';
    };

    const cleanupError = on('error', handleError);
    const cleanupLoggedIn = on('logged_in', handleLoggedIn);

    return () => {
      cleanupError();
      cleanupLoggedIn();
    };
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    connect();
    login(username, password);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div>
        <label className="block text-sm font-medium text-gray-300">Username</label>
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="mt-2 block w-full px-4 py-2.5 bg-black/70 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 transition-all duration-300 shadow-inner shadow-blue-900/20"
          placeholder="Enter your username"
          required
          disabled={loading}
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-300">Password</label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-2 block w-full px-4 py-2.5 bg-black/70 border border-blue-500/30 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 transition-all duration-300 shadow-inner shadow-blue-900/20"
          placeholder="Enter your password"
          required
          disabled={loading}
        />
      </div>

      {error && <p className="text-red-500 text-center font-medium">{error}</p>}

      <button
        type="submit"
        disabled={loading}
        className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-900 text-white font-semibold py-2.5 rounded-lg transition-all duration-300 shadow-md hover:shadow-blue-600/40 transform hover:-translate-y-1 disabled:transform-none"
      >
        {loading ? 'Logging in...' : 'Login'}
      </button>
    </form>
  );
}