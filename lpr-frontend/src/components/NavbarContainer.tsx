"use client";
import React from 'react';
import Navbar from './Navbar';
import { usePathname } from 'next/navigation';

export default function NavbarContainer({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  // Ascunde navbar pe login, register și forgot password
  const hideNavbar = pathname === '/login' || pathname === '/register' || pathname === '/forgot-password';

  return (
    <>
      {!hideNavbar && <Navbar />}
      <main>{children}</main>
    </>
  );
}