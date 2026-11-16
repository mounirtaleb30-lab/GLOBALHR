'use client';

import { Toaster as Sonner } from 'sonner';
import { useColorMode } from '@/lib/appearance';

/**
 * Notifications éphémères (succès / erreurs des actions), en BAS de l'écran : en haut, elles
 * masquaient les actions des en-têtes de page (et le survol suspend leur disparition).
 * Elles suivent le thème affiché.
 */
export function Toaster({ dir }: { dir: 'ltr' | 'rtl' }) {
  const theme = useColorMode();
  return (
    <Sonner
      richColors
      closeButton
      theme={theme}
      dir={dir}
      position={dir === 'rtl' ? 'bottom-left' : 'bottom-right'}
    />
  );
}
