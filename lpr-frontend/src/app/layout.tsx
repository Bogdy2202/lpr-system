import type { Metadata } from 'next';
import './globals.css';
import NavbarContainer from '@/components/NavbarContainer';

export const metadata: Metadata = {
  title: 'LPR Dashboard',
  description: 'License Plate Recognition System Dashboard',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-black text-white relative">
        <NavbarContainer>{children}</NavbarContainer>
      </body>
    </html>
  );
}