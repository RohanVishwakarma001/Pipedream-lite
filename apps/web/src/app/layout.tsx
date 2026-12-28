import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import './globals.css';

export const metadata: Metadata = {
  title: 'Pipedream-lite: visual webhook pipelines',
  description:
    'Wire Razorpay, WhatsApp, Shiprocket and your own APIs together. Draw the flow, deploy it, and read every run.',
};

export const viewport: Viewport = { themeColor: '#09090B', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${GeistSans.variable} ${GeistMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
