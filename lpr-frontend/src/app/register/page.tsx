'use client';
import React from 'react';
import RegisterForm from '@/components/RegisterForm';
import AnimatedBackground from '@/components/AnimatedBackground';

export default function RegisterPage() {
  return (
    <div className="flex items-center justify-center min-h-screen relative">
      <AnimatedBackground /> {/* Fundal animat uimitor */}
      <div className="bg-black/80 backdrop-blur-xl p-10 rounded-2xl shadow-2xl shadow-blue-600/50 w-full max-w-lg border border-blue-600/30">
        <h1 className="text-4xl font-extrabold text-center mb-8 text-blue-400 tracking-wide">Register for LPR</h1>
        <RegisterForm />
      </div>
    </div>
  );
}