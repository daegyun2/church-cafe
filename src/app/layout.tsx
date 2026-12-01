import type { Metadata } from 'next';
import ClientOnly from '@/components/ClientOnly';
import './globals.css';

export const metadata: Metadata = {
  title: '첨단겨자씨교회 선교카페 | 스마트 주문 & POS 시스템',
  description: '첨단겨자씨교회 선교카페용 모바일 QR 주문 및 태블릿 카운터 POS 시스템',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    title: '선교카페',
    statusBarStyle: 'default',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <body className="min-h-screen font-sans" suppressHydrationWarning>
        <ClientOnly>{children}</ClientOnly>
      </body>
    </html>
  );
}
