import type { ReactNode } from 'react';
import { Aurora } from '@/components/effects';
import { AppHeader } from '@/components/layout/app-header';

/** Pages publiques (accueil, page carrière) : quadrillage et halos de la couleur d'accent */
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-x-clip">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[38rem]">
        <Aurora className="opacity-70" />
        <div className="absolute inset-0 bg-grid" />
      </div>
      <AppHeader />
      <main className="relative mx-auto max-w-6xl px-4 py-10 sm:px-6">{children}</main>
    </div>
  );
}
