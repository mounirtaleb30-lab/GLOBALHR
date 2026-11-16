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
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { LocaleSwitcher } from '@/components/layout/locale-switcher';
import { ThemeSwitcher } from '@/components/layout/theme-switcher';
import { Button } from '@/components/ui/button';
import { ReauthDialog } from '@/features/auth/reauth-dialog';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { useThemeFromAccount } from '@/lib/appearance';
import { NavGroup, NavIndicator, navLinkClass } from '@/components/layout/nav-indicator';
import { authApi, platformKeys } from './api';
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
    <NavGroup>
      <nav aria-label={t('dashboard')} className="space-y-0.5">
        {NAV.map(({ href, key, icon: Icon, ...rest }) => {
          const exact = 'exact' in rest && rest.exact;
          const active = exact ? pathname === href : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={navLinkClass(active)}
            >
              {active && <NavIndicator />}
              <Icon aria-hidden className="size-[1.05rem] shrink-0" />
              {t(key)}
            </Link>
          );
        })}
      </nav>
    </NavGroup>
  );
}

function UserCard() {
  const me = usePlatformMe();
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const initials = me.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
  return (
    <div className="flex items-center gap-3">
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gradient-brand text-xs font-semibold text-primary-foreground shadow-[var(--shadow-glow)] ring-2 ring-card"
      >
        {initials}
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-sm font-medium text-foreground">{me.displayName}</p>
        <p className="truncate text-xs text-muted-foreground">{t(`enums.role.${me.role}`)}</p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        title={t('platform.signOut')}
        className="size-8 shrink-0"
        onClick={async () => {
          await authApi.logout().catch(() => undefined);
          queryClient.clear();
          router.replace('/platform/login');
        }}
      >
        <LogOut aria-hidden className="rtl:rotate-180" />
        <span className="sr-only">{t('platform.signOut')}</span>
      </Button>
    </div>
  );
}

function ReadOnlyNotice() {
  const me = usePlatformMe();
  const t = useTranslations('platform');
  if (me.role === 'SUPERADMIN') return null;
  return (
    <p className="rounded-xl border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">
      {t('readOnly')}
    </p>
  );
}

function Brand() {
  const t = useTranslations();
  return (
    <Link href="/platform" className="flex items-center gap-3 rounded-lg px-1 py-1">
      <span className="flex size-9 items-center justify-center rounded-xl bg-gradient-brand text-primary-foreground shadow-[var(--shadow-glow)] ring-1 ring-inset ring-white/20">
        <Globe aria-hidden className="size-[1.1rem]" />
      </span>
      <span className="leading-tight">
        <span className="block text-sm font-semibold text-foreground">{t('app.name')}</span>
        <span className="block text-xs text-muted-foreground">{t('platform.title')}</span>
      </span>
    </Link>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const me = usePlatformMe();
  const queryClient = useQueryClient();
  useThemeFromAccount(me.themePreference);
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-e bg-sidebar/80 backdrop-blur-xl md:flex">
        <div className="px-4 pb-4 pt-5">
          <Brand />
        </div>
        <div className="flex-1 overflow-y-auto px-3">
          <Navigation />
        </div>
        <div className="border-t p-3">
          <UserCard />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b px-4 sm:px-6 after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-px after:h-px after:bg-[linear-gradient(90deg,transparent,color-mix(in_oklab,var(--color-brand)_45%,transparent),transparent)]">
          <Button
            variant="ghost"
            size="sm"
            className="md:hidden"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {menuOpen ? <X aria-hidden /> : <Menu aria-hidden />}
            {t('platform.menu')}
          </Button>
          <div className="hidden md:block" />
          <div className="flex items-center gap-2">
            <ThemeSwitcher
              persist={(theme) =>
                authApi
                  .setTheme(theme)
                  .then((updated) => queryClient.setQueryData(platformKeys.me, updated))
              }
            />
            <LocaleSwitcher />
          </div>
        </header>
        {menuOpen && (
          <div className="space-y-4 border-b bg-sidebar p-4 md:hidden">
            <Navigation onNavigate={() => setMenuOpen(false)} />
            <div className="border-t pt-3">
              <UserCard />
            </div>
          </div>
        )}
        <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-8 sm:px-8">
          <ReadOnlyNotice />
          {children}
        </main>
      </div>
    </div>
  );
}

export function PlatformShell({ children }: { children: ReactNode }) {
  return (
    <PlatformSessionProvider>
      <Frame>{children}</Frame>
      {/* MFA obligatoire pour l'éditeur : code toujours demandé */}
      <ReauthDialog realm="platform" requireCode />
    </PlatformSessionProvider>
  );
}
