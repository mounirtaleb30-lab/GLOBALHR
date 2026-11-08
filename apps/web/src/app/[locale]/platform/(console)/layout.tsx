import type { ReactNode } from 'react';
import { PlatformShell } from '@/features/platform/shell';

/** Espace SuperAdmin : la session est vérifiée par l'API à chaque requête */
export default function PlatformConsoleLayout({ children }: { children: ReactNode }) {
  return <PlatformShell>{children}</PlatformShell>;
}
