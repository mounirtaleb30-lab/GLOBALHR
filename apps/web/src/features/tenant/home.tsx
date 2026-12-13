'use client';

import { PERMISSIONS } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CalendarDays, Inbox, ShieldAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { BlurFade, NumberTicker, SpotlightCard } from '@/components/effects';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { leaveApi, leaveKeys } from '@/features/leave/api';
import { workflowApi, workflowKeys } from '@/features/workflow/api';
import { Link } from '@/i18n/navigation';
import { useVisibleNav } from './shell';
import { useCan, useHasModule, useTenantMe } from './session';

/** Indicateur cliquable (données réelles uniquement) */
function Metric({
  href,
  icon: Icon,
  label,
  value,
  hint,
}: {
  href: string;
  icon: typeof Inbox;
  label: string;
  value: ReactNode;
  hint: string;
}) {
  return (
    <Link href={href} className="group block rounded-2xl">
      <SpotlightCard interactive className="flex items-center gap-4 p-5">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-gradient-brand text-primary-foreground shadow-[var(--shadow-glow)]">
          <Icon aria-hidden className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-muted-foreground">{label}</span>
          <span className="block text-3xl font-semibold tracking-tight text-foreground">
            {value}
          </span>
          <span className="block text-xs text-muted-foreground">{hint}</span>
        </span>
        <ArrowRight
          aria-hidden
          className="size-4 text-muted-foreground transition-transform group-hover:translate-x-1 group-hover:text-link rtl:rotate-180 rtl:group-hover:-translate-x-1"
        />
      </SpotlightCard>
    </Link>
  );
}

/** Tâches en attente et congés disponibles, selon les modules et droits de l'utilisateur */
function Metrics() {
  const t = useTranslations('app.home');
  const can = useCan();
  const hasModule = useHasModule();
  const leave = hasModule('leave') && can('leave.request:create');
  const tasks = useQuery({
    queryKey: workflowKeys.tasks({ status: 'OPEN', home: true }),
    queryFn: () => workflowApi.tasks({ status: 'OPEN', limit: 50 }),
  });
  const me = useQuery({ queryKey: leaveKeys.me, queryFn: leaveApi.me, enabled: leave });
  const year = new Date().getUTCFullYear();
  const available = me.data?.balances
    .filter((b) => b.periodStart.startsWith(String(year)))
    .reduce((sum, b) => sum + b.available, 0);
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <BlurFade delay={0.1}>
        <Metric
          href="/app/tasks"
          icon={Inbox}
          label={t('metrics.tasks')}
          value={
            tasks.data ? (
              <>
                <NumberTicker value={tasks.data.data.length} />
                {tasks.data.page.nextCursor ? '+' : ''}
              </>
            ) : (
              '—'
            )
          }
          hint={t('metrics.tasksHint')}
        />
      </BlurFade>
      {leave && me.data?.employee && (
        <BlurFade delay={0.16}>
          <Metric
            href="/app/leave"
            icon={CalendarDays}
            label={t('metrics.leave')}
            value={t('metrics.days', { count: available ?? 0 })}
            hint={t('metrics.leaveHint', { year })}
          />
        </BlurFade>
      )}
    </div>
  );
}

/** Bandeau d'accueil sobre (ADR-090) : liseré de la couleur du client, date, salutation */
function Hero({ title, subtitle }: { title: string; subtitle: string }) {
  const locale = useLocale();
  const today = new Intl.DateTimeFormat(locale, { dateStyle: 'full' }).format(new Date());
  return (
    <BlurFade>
      <section className="relative overflow-hidden rounded-2xl border bg-card px-6 py-6 shadow-card before:absolute before:inset-y-0 before:start-0 before:w-1 before:bg-primary sm:px-8">
        <p className="text-xs font-medium capitalize text-muted-foreground">{today}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{subtitle}</p>
      </section>
    </BlurFade>
  );
}

/**
 * Accueil : indicateurs réels (tâches, congés), accès rapides aux modules autorisés et
 * droits effectifs. Aucune donnée fictive.
 */
export function TenantHome() {
  const t = useTranslations('app');
  const tn = useTranslations('app.nav');
  const me = useTenantMe();
  const can = useCan();
  const locale = useLocale() as 'fr' | 'en' | 'ar';
  const sections = useVisibleNav().filter((n) => n.href !== '/app' && n.key !== 'account');
  const granted = PERMISSIONS.filter((p) => can(p.code));

  return (
    <div className="space-y-8">
      <Hero
        title={t('home.title', { name: me.displayName })}
        subtitle={t('home.subtitle', { tenant: me.tenant.name })}
      />
      {!me.mfaEnabled && (
        <p className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">
          <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {t('home.mfaAdvice')}{' '}
            <Link href="/app/account" className="font-medium underline underline-offset-4">
              {t('home.mfaAdviceLink')}
            </Link>
          </span>
        </p>
      )}
      <Metrics />
      {sections.length > 0 && (
        <section aria-labelledby="home-shortcuts" className="space-y-3">
          <h2 id="home-shortcuts" className="text-sm font-semibold text-foreground">
            {t('home.shortcuts')}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {sections.map(({ href, key, icon: Icon }, i) => (
              <BlurFade key={href} inView delay={Math.min(i, 9) * 0.04}>
                <Link href={href} className="group block h-full rounded-2xl">
                  <SpotlightCard interactive className="h-full">
                    <CardHeader className="items-center">
                      <CardTitle className="flex items-center gap-3">
                        <span className="flex size-9 items-center justify-center rounded-lg bg-primary-soft text-link ring-1 ring-inset ring-[color-mix(in_oklab,var(--color-brand)_22%,transparent)] transition-colors group-hover:bg-gradient-brand group-hover:text-primary-foreground">
                          <Icon aria-hidden className="size-4" />
                        </span>
                        {tn(key)}
                      </CardTitle>
                      <ArrowRight
                        aria-hidden
                        className="size-4 text-muted-foreground transition-transform group-hover:translate-x-1 group-hover:text-link rtl:rotate-180 rtl:group-hover:-translate-x-1"
                      />
                    </CardHeader>
                    <CardContent>{t(`home.sections.${key}`)}</CardContent>
                  </SpotlightCard>
                </Link>
              </BlurFade>
            ))}
          </div>
        </section>
      )}
      <Card>
        <CardHeader>
          <CardTitle>{t('home.access')}</CardTitle>
        </CardHeader>
        <CardContent>
          {granted.length === 0 ? (
            <p>{t('home.noAccess')}</p>
          ) : (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-foreground">
                {t('home.accessCount', { count: granted.length })}
              </summary>
              <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
                {granted.map((p) => (
                  <li key={p.code}>{p.labels[locale] ?? p.labels.fr}</li>
                ))}
              </ul>
            </details>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
