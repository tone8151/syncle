import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Dialogue',
  description: 'A conversation shaped by a philosophy.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
