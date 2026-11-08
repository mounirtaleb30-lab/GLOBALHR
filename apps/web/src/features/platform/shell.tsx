'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  Server,
  Settings2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { LocaleSwitcher } from '@/components/layout/locale-switcher';
import { Button } from '@/components/ui/button';
import { ReauthDialog } from '@/features/auth/reauth-dialog';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { authApi } from './api';
import { PlatformSessionProvider, usePlatformMe } from './session';

const NAV = [
  { href: '/platform', key: 'dashboard', icon: LayoutDashboard, exact: true },
  { href: '/platform/clients', key: 'clients', icon: Building2 },
  { href: '/platform/tenants', key: 'tenants', icon: Server },
  { href: '/platform/settings', key: 'settings', icon: Settings2 },
  { href: '/platform/audit', key: 'audit', icon: ScrollText },
] as const;

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations('platform.nav');
  const pathname = usePathname();
  return (
    <nav aria-label={t('dashboard')} className="space-y-1">
      {NAV.map(({ href, key, icon: Icon, ...rest }) => {
        const exact = 'exact' in rest && rest.exact;
        const active = exact ? pathname === href : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
              active
                ? 'bg-primary/10 text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <Icon aria-hidden className="size-4" />
            {t(key)}
          </Link>
        );
      })}
    </nav>
  );
}

function UserBar() {
  const me = usePlatformMe();
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  return (
    <div className="flex items-center gap-3">
      <div className="hidden text-end leading-tight sm:block">
        <p className="text-sm font-medium">{me.displayName}</p>
        <p className="text-xs text-muted-foreground">{t(`enums.role.${me.role}`)}</p>
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={async () => {
          await authApi.logout().catch(() => undefined);
          queryClient.clear();
          router.replace('/platform/login');
        }}
      >
        <LogOut aria-hidden className="rtl:rotate-180" />
        <span className="hidden sm:inline">{t('platform.signOut')}</span>
      </Button>
    </div>
  );
}

function ReadOnlyNotice() {
  const me = usePlatformMe();
  const t = useTranslations('platform');
  if (me.role === 'SUPERADMIN') return null;
  return (
    <p className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">
      {t('readOnly')}
    </p>
  );
}

export function PlatformShell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <PlatformSessionProvider>
      <div className="flex min-h-screen">
        <aside className="hidden w-60 shrink-0 border-e bg-card p-4 md:block">
          <div className="mb-6 flex items-center gap-2 px-2">
            <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Globe aria-hidden className="size-4" />
            </span>
            <div className="leading-tight">
              <p className="text-sm font-semibold">{t('app.name')}</p>
              <p className="text-xs text-muted-foreground">{t('platform.title')}</p>
            </div>
          </div>
          <Navigation />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-3 border-b bg-card/90 px-4 backdrop-blur sm:px-6">
            <Button
              variant="ghost"
              size="sm"
              className="md:hidden"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Menu aria-hidden />
              {t('platform.menu')}
            </Button>
            <div className="hidden md:block" />
            <div className="flex items-center gap-3">
              <LocaleSwitcher />
              <UserBar />
            </div>
          </header>
          {menuOpen && (
            <div className="border-b bg-card p-4 md:hidden">
              <Navigation onNavigate={() => setMenuOpen(false)} />
            </div>
          )}
          <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-8 sm:px-6">
            <ReadOnlyNotice />
            {children}
          </main>
        </div>
      </div>
      {/* MFA obligatoire pour l'éditeur : code toujours demandé */}
      <ReauthDialog realm="platform" requireCode />
    </PlatformSessionProvider>
  );
}
