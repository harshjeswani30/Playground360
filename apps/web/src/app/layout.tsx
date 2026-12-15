import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { ToastProvider } from '@/components/ui/primitives';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Playground — one shared space to teach, build and collaborate',
    template: '%s · Playground',
  },
  description:
    'A real-time collaborative infinite workspace: canvas, documents, spreadsheets, presentations, code and live communication in one place.',
  applicationName: 'Playground',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // The canvas implements its own pinch-zoom; the browser's would fight it.
  maximumScale: 1,
  userScalable: false,
  themeColor: '#f7f1e3',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700;800&family=Inter:wght@400;500;600;700&family=Caveat:wght@500;600&family=JetBrains+Mono:wght@400;500&family=Source+Serif+4:opsz,wght@8..60,400;8..60,600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
