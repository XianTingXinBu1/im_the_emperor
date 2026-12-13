import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { PreferencesProvider } from './settings/preferences';
import './globals.css';

export const metadata: Metadata = {
  title: '皇帝模拟器',
};

export const viewport: Viewport = {
  themeColor: '#181612',
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-Hans">
      <body>
        <PreferencesProvider>{children}</PreferencesProvider>
      </body>
    </html>
  );
}
