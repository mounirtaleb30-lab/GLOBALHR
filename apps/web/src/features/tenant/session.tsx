'use client';

import type { Capabilities, PermissionCode, TenantMe } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { type ReactNode, createContext, useContext, useEffect } from 'react';
import { usePathname, useRouter } from '@/i18n/navigation';
import { setSessionLostHandler } from '@/lib/api-client';
import { accountApi, tenantKeys } from './api';

interface TenantSession {
  me: TenantMe;
  capabilities: Capabilities;
}

const SessionContext = createContext<TenantSession | null>(null);

function useSession(): TenantSession {
  const session = useContext(SessionContext);
  if (!session) throw new Error('Tenant session hooks must be used inside TenantSessionProvider');
  return session;
}

export function useTenantMe(): TenantMe {
  return useSession().me;
}

/**
 * Affichage conditionnel selon les permissions effectives. Simple confort d'interface :
 * l'API contrôle chaque requête (garde + périmètres côté serveur).
 */
export function useCan(): (permission: PermissionCode) => boolean {
  const { capabilities } = useSession();
  return (permission) => capabilities.permissions.includes(permission);
}

/** Module activé pour le client (licence) — confort d'affichage, l'API contrôle aussi */
export function useHasModule(): (moduleCode: string) => boolean {
  const { capabilities } = useSession();
  return (moduleCode) => capabilities.modules.includes(moduleCode);
}

export function TenantSessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations('common');
  const me = useQuery({
    queryKey: tenantKeys.me,
    queryFn: accountApi.me,
    retry: false,
    staleTime: 60_000,
  });
  // Les droits suivent les modifications d'attribution (cache serveur de 60 s au plus)
  const capabilities = useQuery({
    queryKey: tenantKeys.capabilities,
    queryFn: accountApi.capabilities,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  useEffect(() => {
    const toLogin = () => router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    setSessionLostHandler(toLogin, 'tenant');
    if (me.isError || capabilities.isError) toLogin();
  }, [me.isError, capabilities.isError, pathname, router]);

  if (!me.data || !capabilities.data) {
    return <p className="p-8 text-sm text-muted-foreground">{t('loading')}</p>;
  }
  return (
    <SessionContext.Provider value={{ me: me.data, capabilities: capabilities.data }}>
      {children}
    </SessionContext.Provider>
  );
}
