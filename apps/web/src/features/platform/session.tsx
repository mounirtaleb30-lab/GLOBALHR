'use client';

import type { PlatformMe } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { type ReactNode, createContext, useContext, useEffect } from 'react';
import { usePathname, useRouter } from '@/i18n/navigation';
import { setSessionLostHandler } from '@/lib/api-client';
import { authApi, platformKeys } from './api';

const SessionContext = createContext<PlatformMe | null>(null);

/** Compte SuperAdmin connecté (garanti dans l'espace console) */
export function usePlatformMe(): PlatformMe {
  const me = useContext(SessionContext);
  if (!me) throw new Error('usePlatformMe must be used inside PlatformSessionProvider');
  return me;
}

/**
 * Affichage des actions de modification. Simple confort d'interface : l'API refuse
 * de toute façon les écritures au rôle SUPPORT (contrôle serveur, docs/07 §4).
 */
export function useCanWrite(): boolean {
  return usePlatformMe().role === 'SUPERADMIN';
}

export function PlatformSessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations('common');
  const me = useQuery({
    queryKey: platformKeys.me,
    queryFn: authApi.me,
    retry: false,
    staleTime: 60_000,
  });

  useEffect(() => {
    const toLogin = () => router.replace(`/platform/login?next=${encodeURIComponent(pathname)}`);
    setSessionLostHandler(toLogin);
    if (me.isError) toLogin();
  }, [me.isError, pathname, router]);

  if (!me.data) {
    return <p className="p-8 text-sm text-muted-foreground">{t('loading')}</p>;
  }
  return <SessionContext.Provider value={me.data}>{children}</SessionContext.Provider>;
}
