import type { ReactNode } from 'react';
import { TenantShell } from '@/features/tenant/shell';

export const metadata = { robots: { index: false, follow: false } };

/** Application des utilisateurs clients : session et droits vérifiés par l'API à chaque requête */
export default function TenantAppLayout({ children }: { children: ReactNode }) {
  return <TenantShell>{children}</TenantShell>;
}
