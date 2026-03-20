'use client';
import React, { useState } from 'react';
import AnimatedBackground from '@/components/AnimatedBackground';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // Logică mock-up pentru trimitere email (poți integra un API aici)
    console.log('Reset password request for:', email);
    setMessage('A reset link has been sent to your email.');
  };

  return (
    <div className="flex items-center justify-center min-h-screen relative">
      <AnimatedBackground />  {/* Fundal animat uimitor */}
      <div className="bg-black/80 backdrop-blur-xl p-10 rounded-2xl shadow-2xl shadow-blue-600/50 w-full max-w-lg border border-blue-600/30">
        <h1 className="text-4xl font-extrabold text-center mb-8 text-blue-400 tracking-wide">Forgot Password</h1>
        <form onSubmit={handleSubmit} className="space-y-6">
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
          <button
            type="submit"
            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-4 rounded-lg transition-all duration-300 shadow-md hover:shadow-blue-600/50"
          >
            Send Reset Link
          </button>
          {message && <p className="text-center text-green-400 mt-4">{message}</p>}
        </form>
      </div>
    </div>
  );
}