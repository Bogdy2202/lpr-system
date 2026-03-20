'use client';
import React, { useState } from 'react';

export default function RegisterForm() {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showTooltip, setShowTooltip] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('');
    setError('');
    setLoading(true);

    // Validări locale (păstrăm ce aveai tu)
    if (password !== confirmPassword) {
      setError('Parolele nu se potrivesc');
      setLoading(false);
      return;
    }

    if (!/[A-Z]/.test(password)) {
      setError('Parola trebuie să aibă cel puțin o literă mare');
      setLoading(false);
      return;
    }

    if (!/[a-z]/.test(password)) {
      setError('Parola trebuie să aibă cel puțin o literă mică');
      setLoading(false);
      return;
    }

    if (!/\d/.test(password)) {
      setError('Parola trebuie să aibă cel puțin o cifră');
      setLoading(false);
      return;
    }

    // Trimitere la backend
    try {
      const res = await fetch('http://localhost:8080/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, email, password }),
      });

      const data = await res.json();

      if (res.ok) {
        setMessage('Cont creat cu succes! Redirecționare la login...');
        setTimeout(() => {
          window.location.href = '/login';
        }, 2000);
      } else {
        setError(data.error || 'Eroare la înregistrare');
      }
    } catch (err) {
      setError('Nu am putut contacta serverul');
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div>
        <label htmlFor="username" className="block text-sm font-medium text-gray-400">
          Username
        </label>
        <input
          type="text"
          id="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="mt-2 block w-full px-4 py-3 bg-black/60 border border-blue-500 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-300 shadow-inner shadow-blue-900/40"
          placeholder="Enter your username"
          required
        />
      </div>
      <div>
        <label htmlFor="email" className="block text-sm font-medium text-gray-400">
          Email
        </label>
        <input
          type="email"
          id="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-2 block w-full px-4 py-3 bg-black/60 border border-blue-500 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-300 shadow-inner shadow-blue-900/40"
          placeholder="Enter your email"
          required
        />
      </div>
      <div className="relative">
        <label htmlFor="password" className="block text-sm font-medium text-gray-400">
          Password
        </label>
        <input
          type="password"
          id="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onMouseEnter={() => setShowTooltip(true)}
          onMouseLeave={() => setShowTooltip(false)}
          className="mt-2 block w-full px-4 py-3 bg-black/60 border border-blue-500 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-300 shadow-inner shadow-blue-900/40"
          placeholder="Enter your password"
          required
        />
        {showTooltip && (
          <div className="absolute top-full left-0 mt-2 p-2 bg-gray-800 border border-blue-500 rounded-md text-sm text-gray-300 shadow-lg">
            Password must contain:<br />
            - At least one uppercase letter<br />
            - At least one lowercase letter<br />
            - At least one number
          </div>
        )}
      </div>
      <div>
        <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-400">
          Confirm Password
        </label>
        <input
          type="password"
          id="confirmPassword"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          className="mt-2 block w-full px-4 py-3 bg-black/60 border border-blue-500 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-300 shadow-inner shadow-blue-900/40"
          placeholder="Confirm your password"
          required
        />
      </div>

      {error && <p className="text-red-500 text-center">{error}</p>}
      {message && <p className="text-green-400 text-center font-medium">{message}</p>}

      <button
        type="submit"
        disabled={loading}
        className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-900 text-white font-bold py-3 rounded-lg transition-all duration-300 shadow-md hover:shadow-blue-600/40 transform hover:-translate-y-1 disabled:transform-none"
      >
        {loading ? 'Se creează contul...' : 'Register'}
      </button>
    </form>
  );
}