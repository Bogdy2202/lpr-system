'use client';
import Link from 'next/link';

export default function AuthLinks() {
  return (
    <div className="mt-6 text-center">
      <Link href="/register" className="text-blue-400 hover:text-blue-300 transition-colors duration-300">
        Register
      </Link>
      <span className="mx-2 text-gray-500">|</span>
      <Link href="/forgot-password" className="text-blue-400 hover:text-blue-300 transition-colors duration-300">
        Forgot Password?
      </Link>
    </div>
  );
}