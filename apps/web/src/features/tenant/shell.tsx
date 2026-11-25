'use client';

import {
  type Branding,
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
  Banknote,
  BellRing,
  ClipboardCheck,
  Clock,
  Sparkles,
  UserSearch,
  Building,
  CalendarDays,
  Contact,
  ExternalLink,
  FileUp,
  GraduationCap,
  Home,
  LayoutDashboard,
  FileBarChart,
  Inbox,
  KeyRound,
  LogOut,
  Menu,
  Network,
  Palette,
  Receipt,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  Users,
  Workflow,
  X,
  Stamp,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { LocaleSwitcher } from '@/components/layout/locale-switcher';
import { ThemeSwitcher } from '@/components/layout/theme-switcher';
import { Button } from '@/components/ui/button';
import { ReauthDialog } from '@/features/auth/reauth-dialog';
import { NotificationBell } from '@/features/notifications/bell';
import { useLabel } from '@/features/shared/ui';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { useBrandColor, useThemeFromAccount } from '@/lib/appearance';
import { NavGroup, NavIndicator, navLinkClass } from '@/components/layout/nav-indicator';
import { accountApi, brandingApi, tenantAuthApi, tenantKeys } from './api';
import { TenantSessionProvider, useCan, useHasModule, useTenantMe } from './session';

/** Icône de chaque page du catalogue (conditions d'accès : SYSTEM_PAGES, @ghr/contracts) */
export const PAGE_ICONS: Record<SystemPageCode, typeof Home> = {
  home: Home,
  tasks: Inbox,
  analytics: LayoutDashboard,
  reports: FileBarChart,
  employees: Contact,
  imports: FileUp,
  attestations: Stamp,
  leave: CalendarDays,
  payroll: Banknote,
  payslips: Receipt,
  notifications: BellRing,
  training: GraduationCap,
  performance: ClipboardCheck,
  talent: Sparkles,
  recruitment: UserSearch,
  time: Clock,
  users: Users,
  roles: KeyRound,
  security: ShieldCheck,
  workflows: Workflow,
  builder: SlidersHorizontal,
  audit: ScrollText,
  branding: Palette,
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

const linkClass = navLinkClass;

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
      {active && <NavIndicator />}
      <Icon aria-hidden className="size-[1.05rem] shrink-0" />
      <span className="truncate">{labels ? label(labels, t(page)) : t(page)}</span>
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
      <ExternalLink aria-hidden className="size-[1.05rem] shrink-0" />
      <span className="truncate">{label(entry.labels)}</span>
      <span className="sr-only"> ({t('externalLink')})</span>
    </a>
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return (
    <p className="px-3 pb-1.5 pt-5 text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground/80">
      {children}
    </p>
  );
}

/**
 * Menu personnalisé (filtré par le serveur selon les droits) ou menu standard, organisé en
 * rubriques. Accueil et Mon compte restent toujours présents ; le menu n'accorde aucun accès
 * (pages et API gardent leurs contrôles).
 */
function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations('app.nav');
  const tg = useTranslations('app.navGroups');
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
  const pages = visible.filter((p) => !(SYSTEM_PAGES[p.key] as SystemPage).pinned);
  const groupOf = (key: SystemPageCode) => (SYSTEM_PAGES[key] as SystemPage).group;
  return (
    <NavGroup>
      <nav aria-label={t('label')} className="space-y-0.5">
        <PageLink page="home" onNavigate={onNavigate} />
        {standard && (
          <>
            {pages
              .filter((p) => !groupOf(p.key))
              .map((p) => (
                <PageLink key={p.key} page={p.key} onNavigate={onNavigate} />
              ))}
            {(['hr', 'admin'] as const).map((group) => {
              const items = pages.filter((p) => groupOf(p.key) === group);
              if (items.length === 0) return null;
              return (
                <div key={group} className="space-y-0.5">
                  <GroupLabel>{tg(group)}</GroupLabel>
                  {items.map((p) => (
                    <PageLink key={p.key} page={p.key} onNavigate={onNavigate} />
                  ))}
                </div>
              );
            })}
          </>
        )}
        {!standard &&
          menu.data?.items.map((entry, i) =>
            entry.type === 'GROUP' ? (
              <div key={i} role="group" aria-label={label(entry.labels)} className="space-y-0.5">
                <GroupLabel>{label(entry.labels)}</GroupLabel>
                {entry.children.map((child, j) => (
                  <LeafLink key={j} entry={child} onNavigate={onNavigate} />
                ))}
              </div>
            ) : (
              <LeafLink key={i} entry={entry} onNavigate={onNavigate} />
            ),
          )}
        <div className="pt-5">
          <PageLink page="account" onNavigate={onNavigate} />
        </div>
      </nav>
    </NavGroup>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');

/** Utilisateur connecté et déconnexion (pied du menu) */
function UserCard() {
  const me = useTenantMe();
  const t = useTranslations('app');
  const router = useRouter();
  const queryClient = useQueryClient();
  return (
    <div className="flex items-center gap-3">
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gradient-brand text-xs font-semibold text-primary-foreground shadow-[var(--shadow-glow)] ring-2 ring-card"
      >
        {initials(me.displayName)}
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-sm font-medium text-foreground">{me.displayName}</p>
        <p className="truncate text-xs text-muted-foreground">{me.email}</p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        title={t('signOut')}
        className="size-8 shrink-0"
        onClick={async () => {
          await tenantAuthApi.logout().catch(() => undefined);
          queryClient.removeQueries({ queryKey: ['tenant'] });
          router.replace(`/login?tenant=${encodeURIComponent(me.tenant.slug)}`);
        }}
      >
        <LogOut aria-hidden className="rtl:rotate-180" />
        <span className="sr-only">{t('signOut')}</span>
      </Button>
    </div>
  );
}

/** Ré-authentification avant les actions critiques (code TOTP si la MFA est activée) */
function TenantReauth() {
  const me = useTenantMe();
  return <ReauthDialog realm="tenant" requireCode={me.mfaEnabled} />;
}

/** Logo du client (ou son monogramme) et nom de l'espace */
function Brand({ logoVersion }: { logoVersion: string | null }) {
  const me = useTenantMe();
  const t = useTranslations('app');
  return (
    <Link href="/app" className="flex items-center gap-3 rounded-lg px-1 py-1">
      {logoVersion ? (
        <img
          src={brandingApi.logoUrl(logoVersion)}
          alt={t('logoAlt', { tenant: me.tenant.name })}
          className="h-9 max-w-[9.5rem] object-contain"
        />
      ) : (
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-brand text-sm font-bold text-primary-foreground shadow-[var(--shadow-glow)] ring-1 ring-inset ring-white/20"
        >
          {initials(me.tenant.name) || 'G'}
        </span>
      )}
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-sm font-semibold text-foreground">
          {me.tenant.name}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{t('name')}</span>
      </span>
    </Link>
  );
}

/**
 * Identité visuelle de l'espace : la dernière connue sur ce navigateur s'applique dès
 * l'affichage (pas de flash de la couleur de la plateforme), puis la réponse du serveur la
 * remplace et la mémorise. Simple confort : le serveur reste la référence.
 */
function useBranding() {
  const me = useTenantMe();
  const key = `ghr.branding.${me.tenant.id}`;
  return useQuery({
    queryKey: tenantKeys.branding,
    queryFn: async () => {
      const branding = await brandingApi.get();
      try {
        window.localStorage.setItem(key, JSON.stringify(branding));
      } catch {
        // stockage indisponible (navigation privée) : sans effet
      }
      return branding;
    },
    placeholderData: () => {
      try {
        const cached = window.localStorage.getItem(key);
        return cached ? (JSON.parse(cached) as Branding) : undefined;
      } catch {
        return undefined;
      }
    },
  });
}

/** Thème du compte et couleur du client appliqués à toute la page */
function Appearance() {
  const me = useTenantMe();
  useThemeFromAccount(me.themePreference);
  const branding = useBranding();
  useBrandColor(branding.data?.primaryColor);
  return null;
}

function Frame({ children }: { children: ReactNode }) {
  const t = useTranslations('app');
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const branding = useBranding();
  const logoVersion = branding.data?.logoVersion ?? null;
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-e bg-sidebar/80 backdrop-blur-xl md:flex">
        <div className="px-4 pb-2 pt-5">
          <Brand logoVersion={logoVersion} />
        </div>
        <div className="flex-1 overflow-y-auto px-3 pb-4">
          <Navigation />
        </div>
        <div className="border-t p-3">
          <UserCard />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b px-4 sm:px-6 after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-px after:h-px after:bg-[linear-gradient(90deg,transparent,color-mix(in_oklab,var(--color-brand)_45%,transparent),transparent)]">
          <div className="flex items-center gap-2 md:hidden">
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? <X aria-hidden /> : <Menu aria-hidden />}
              {t('menu')}
            </Button>
          </div>
          <div className="hidden md:block" />
          <div className="flex items-center gap-2">
            <NotificationBell />
            <ThemeSwitcher
              persist={(theme) =>
                accountApi.setTheme(theme).then((me) => queryClient.setQueryData(tenantKeys.me, me))
              }
            />
            <LocaleSwitcher />
          </div>
        </header>
        {menuOpen && (
          <div className="space-y-4 border-b bg-sidebar p-4 md:hidden">
            <Brand logoVersion={logoVersion} />
            <Navigation onNavigate={() => setMenuOpen(false)} />
            <div className="border-t pt-3">
              <UserCard />
            </div>
          </div>
        )}
        <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-8 sm:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}

export function TenantShell({ children }: { children: ReactNode }) {
  return (
    <TenantSessionProvider>
      <Appearance />
      <Frame>{children}</Frame>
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
  /** Au moins une de ces permissions (liste vide : tout utilisateur connecté) */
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
        className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning"
      >
        {t('moduleDisabled')}
      </p>
    );
  }
  const required = Array.isArray(permission) ? permission : [permission];
  // Liste vide : tout utilisateur connecté (la page filtre ensuite selon son rôle)
  if (required.length > 0 && !required.some((p) => can(p))) {
    return (
      <p
        role="alert"
        className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning"
      >
        {t('forbidden')}
      </p>
    );
  }
  return <>{children}</>;
}
