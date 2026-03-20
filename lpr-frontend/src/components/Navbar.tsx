'use client';
import React from 'react';
import Link from 'next/link';

export default function Navbar() {
  return (
    <nav className="fixed top-0 left-0 w-full bg-black/90 backdrop-blur-md p-4 z-20 shadow-[0_2px_10px_rgba(59,130,246,0.2)]">
      <div className="container mx-auto flex justify-between items-center">
        <Link href="/dashboard" className="text-2xl font-bold text-blue-400 hover:text-blue-300 transition-colors">
          LPR System
        </Link>
        <div className="space-x-4">
          <Link href="/dashboard" className="text-blue-400 hover:text-blue-300 transition-colors">
            Dashboard
          </Link>
          <Link href="/profile" className="text-blue-400 hover:text-blue-300 transition-colors">
            Profile
          </Link>
          <Link href="/logout" className="text-blue-400 hover:text-blue-300 transition-colors">
            Logout
          </Link>
        </div>
      </div>
    </nav>
  );
}