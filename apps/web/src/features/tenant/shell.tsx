'use client';

import {
  type MenuLeaf,
  type PermissionCode,
  SYSTEM_PAGES,
  SYSTEM_PAGE_CODES,
  type SystemPage,
  type SystemPageCode,
  canOpenSystemPage,
} from '@ghr/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building,
  CalendarDays,
  Contact,
  ExternalLink,
  FileUp,
  Globe,
  Home,
  Inbox,
  KeyRound,
  LogOut,
  Menu,
  Network,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  Users,
  Workflow,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { LocaleSwitcher } from '@/components/layout/locale-switcher';
import { Button } from '@/components/ui/button';
import { ReauthDialog } from '@/features/auth/reauth-dialog';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { useLabel } from '@/features/shared/ui';
import { accountApi, tenantAuthApi, tenantKeys } from './api';
import { TenantSessionProvider, useCan, useHasModule, useTenantMe } from './session';

/** Icône de chaque page du catalogue (conditions d'accès : SYSTEM_PAGES, @ghr/contracts) */
export const PAGE_ICONS: Record<SystemPageCode, typeof Home> = {
  home: Home,
  tasks: Inbox,
  employees: Contact,
  imports: FileUp,
  leave: CalendarDays,
  users: Users,
  roles: KeyRound,
  security: ShieldCheck,
  workflows: Workflow,
  builder: SlidersHorizontal,
  audit: ScrollText,
  organization: Network,
  companies: Building,
  account: UserCog,
};

/** Pages utiles à l'utilisateur (permissions et modules activés), ordre du catalogue */
export function useVisibleNav() {
  const can = useCan();
  const hasModule = useHasModule();
  return SYSTEM_PAGE_CODES.filter((code) => canOpenSystemPage(code, can, hasModule)).map(
    (code) => ({ key: code, href: SYSTEM_PAGES[code].href, icon: PAGE_ICONS[code] }),
  );
}

const linkClass = (active: boolean) =>
  cn(
    'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
    active
      ? 'bg-primary/10 text-primary'
      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
  );

function PageLink({
  page,
  labels,
  onNavigate,
}: {
  page: SystemPageCode;
  labels?: Record<string, string> | undefined;
  onNavigate?: (() => void) | undefined;
}) {
  const t = useTranslations('app.nav');
  const label = useLabel();
  const pathname = usePathname();
  const href = SYSTEM_PAGES[page].href;
  const active = page === 'home' ? pathname === href : pathname.startsWith(href);
  const Icon = PAGE_ICONS[page];
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={linkClass(active)}
    >
      <Icon aria-hidden className="size-4" />
      {labels ? label(labels, t(page)) : t(page)}
    </Link>
  );
}

function LeafLink({ entry, onNavigate }: { entry: MenuLeaf; onNavigate?: () => void }) {
  const t = useTranslations('app.nav');
  const label = useLabel();
  if (entry.type === 'SYSTEM_PAGE') {
    return <PageLink page={entry.page} labels={entry.labels} onNavigate={onNavigate} />;
  }
  // Lien externe : nouvel onglet, sans transmission de la page d'origine ni accès à window
  return (
    <a
      href={entry.url}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      className={linkClass(false)}
    >
      <ExternalLink aria-hidden className="size-4" />
      {label(entry.labels)}
      <span className="sr-only"> ({t('externalLink')})</span>
    </a>
  );
}

/**
 * Menu personnalisé (filtré par le serveur selon les droits) ou menu standard. Accueil et
 * Mon compte restent toujours présents ; le menu n'accorde aucun accès (pages et API
 * gardent leurs contrôles).
 */
function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations('app.nav');
  const label = useLabel();
  const hasModule = useHasModule();
  const visible = useVisibleNav();
  const custom = hasModule('builder');
  const menu = useQuery({
    queryKey: tenantKeys.menu,
    queryFn: accountApi.menu,
    enabled: custom,
    staleTime: 60_000,
  });
  const standard = !custom || menu.isError || (menu.isSuccess && menu.data === null);
  return (
    <nav aria-label={t('label')} className="space-y-1">
      <PageLink page="home" onNavigate={onNavigate} />
      {standard &&
        visible
          .filter((p) => !(SYSTEM_PAGES[p.key] as SystemPage).pinned)
          .map((p) => <PageLink key={p.key} page={p.key} onNavigate={onNavigate} />)}
      {!standard &&
        menu.data?.items.map((entry, i) =>
          entry.type === 'GROUP' ? (
            <div key={i} role="group" aria-label={label(entry.labels)} className="pt-3">
              <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {label(entry.labels)}
              </p>
              {entry.children.map((child, j) => (
                <LeafLink key={j} entry={child} onNavigate={onNavigate} />
              ))}
            </div>
          ) : (
            <LeafLink key={i} entry={entry} onNavigate={onNavigate} />
          ),
        )}
      <div className={standard || menu.data ? 'pt-3' : undefined}>
        <PageLink page="account" onNavigate={onNavigate} />
      </div>
    </nav>
  );
}

function UserBar() {
  const me = useTenantMe();
  const t = useTranslations('app');
  const router = useRouter();
  const queryClient = useQueryClient();
  return (
    <div className="flex items-center gap-3">
      <div className="hidden text-end leading-tight sm:block">
        <p className="text-sm font-medium">{me.displayName}</p>
        <p className="text-xs text-muted-foreground">{me.email}</p>
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={async () => {
          await tenantAuthApi.logout().catch(() => undefined);
          queryClient.removeQueries({ queryKey: ['tenant'] });
          router.replace(`/login?tenant=${encodeURIComponent(me.tenant.slug)}`);
        }}
      >
        <LogOut aria-hidden className="rtl:rotate-180" />
        <span className="hidden sm:inline">{t('signOut')}</span>
      </Button>
    </div>
  );
}

/** Ré-authentification avant les actions critiques (code TOTP si la MFA est activée) */
function TenantReauth() {
  const me = useTenantMe();
  return <ReauthDialog realm="tenant" requireCode={me.mfaEnabled} />;
}

function Brand() {
  const me = useTenantMe();
  const t = useTranslations('app');
  return (
    <div className="mb-6 flex items-center gap-2 px-2">
      <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <Globe aria-hidden className="size-4" />
      </span>
      <div className="min-w-0 leading-tight">
        <p className="truncate text-sm font-semibold">{me.tenant.name}</p>
        <p className="text-xs text-muted-foreground">{t('name')}</p>
      </div>
    </div>
  );
}

export function TenantShell({ children }: { children: ReactNode }) {
  const t = useTranslations('app');
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <TenantSessionProvider>
      <div className="flex min-h-screen">
        <aside className="hidden w-60 shrink-0 border-e bg-card p-4 md:block">
          <Brand />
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
              {t('menu')}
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
            {children}
          </main>
        </div>
      </div>
      <TenantReauth />
    </TenantSessionProvider>
  );
}

/** Page réservée : message explicite plutôt qu'un écran vide si la permission manque */
export function RequirePermission({
  permission,
  module,
  children,
}: {
  /** Au moins une de ces permissions */
  permission: PermissionCode | PermissionCode[];
  /** Module soumis à licence qui doit être activé */
  module?: string;
  children: ReactNode;
}) {
  const can = useCan();
  const hasModule = useHasModule();
  const t = useTranslations('app');
  if (module && !hasModule(module)) {
    return (
      <p
        role="alert"
        className="rounded-md border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning"
      >
        {t('moduleDisabled')}
      </p>
    );
  }
  if (!(Array.isArray(permission) ? permission : [permission]).some((p) => can(p))) {
    return (
      <p
        role="alert"
        className="rounded-md border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning"
      >
        {t('forbidden')}
      </p>
    );
  }
  return <>{children}</>;
}
