import type { ReactNode } from 'react';
import { AppHeader } from '@/components/layout/app-header';

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
    </>
  );
}
