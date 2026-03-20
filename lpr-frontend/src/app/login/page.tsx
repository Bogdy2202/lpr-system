'use client';
import React from 'react';
import LoginForm from '@/components/LoginForm';
import AuthLinks from '@/components/AuthLinks';
import AnimatedBackground from '@/components/AnimatedBackground';

export default function LoginPage() {
  return (
    <div className="flex items-center justify-center min-h-screen relative">
      <AnimatedBackground />
      <div className="bg-black/60 backdrop-blur-2xl p-8 rounded-2xl shadow-[0_0_20px_5px_rgba(59,130,246,0.3)] w-full max-w-md border border-blue-600/20 z-10 transform hover:scale-105 transition-all duration-300">
        <h1 className="text-3xl font-extrabold text-center mb-6 text-blue-400 tracking-wide">LPR_Login</h1>
        <LoginForm />
        <AuthLinks />
      </div>
    </div>
  );
}