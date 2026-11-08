'use client';

import { Toaster as Sonner } from 'sonner';

/** Notifications éphémères (succès / erreurs des actions) */
export function Toaster({ dir }: { dir: 'ltr' | 'rtl' }) {
  return (
    <Sonner richColors closeButton dir={dir} position={dir === 'rtl' ? 'top-left' : 'top-right'} />
  );
}
