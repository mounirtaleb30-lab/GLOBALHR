'use client';

import { TENANT_STATUSES } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Building2, CalendarClock, ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { BlurFade, NumberTicker, SpotlightCard } from '@/components/effects';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { platformApi, platformKeys } from './api';
import { PageHeader, TenantStatusBadge, useFormatDate } from './ui';

export function PlatformDashboard() {
  const t = useTranslations('dashboard');
  const tc = useTranslations('common');
  const te = useTranslations('enums');
  const errorMessage = useApiErrorMessage();
  const format = useFormatDate();
  const { data, isPending, error } = useQuery({
    queryKey: platformKeys.dashboard,
    queryFn: platformApi.dashboard,
  });

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      {isPending && <p className="text-sm text-muted-foreground">{tc('loading')}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(error)}
        </p>
      )}
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <BlurFade delay={0.0}>
              <SpotlightCard className="h-full">
                <CardHeader>
                  <CardTitle>{t('clients')}</CardTitle>
                  <Building2 aria-hidden className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <p className="text-3xl font-semibold tracking-tight text-foreground">
                    <NumberTicker value={data.clients.total} />
                  </p>
                  <p>{t('activeClients', { count: data.clients.active })}</p>
                </CardContent>
              </SpotlightCard>
            </BlurFade>
            <BlurFade delay={0.06}>
              <SpotlightCard className="h-full">
                <CardHeader>
                  <CardTitle>{t('tenantsByStatus')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-1.5">
                    {TENANT_STATUSES.filter((s) => s !== 'PROVISIONING').map((status) => (
                      <li key={status} className="flex items-center justify-between">
                        <TenantStatusBadge status={status} />
                        <span className="font-medium text-foreground">{data.tenants[status]}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </SpotlightCard>
            </BlurFade>
            <BlurFade delay={0.12}>
              <SpotlightCard className="h-full">
                <CardHeader>
                  <CardTitle>{t('failedLogins')}</CardTitle>
                  <ShieldAlert aria-hidden className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <p
                    className={`text-3xl font-semibold ${data.failedLoginsLast24h > 0 ? 'text-warning' : 'text-foreground'}`}
                  >
                    <NumberTicker value={data.failedLoginsLast24h} />
                  </p>
                </CardContent>
              </SpotlightCard>
            </BlurFade>
          </div>

          <BlurFade delay={0.2} className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{t('expiringLicenses')}</CardTitle>
                <CalendarClock aria-hidden className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                {data.expiringLicenses.length === 0 ? (
                  <p>{t('noExpiring')}</p>
                ) : (
                  <ul className="divide-y">
                    {data.expiringLicenses.map((l) => (
                      <li
                        key={l.licenseId}
                        className="flex items-center justify-between gap-3 py-2"
                      >
                        <Link
                          href={`/platform/tenants/${l.tenantId}`}
                          className="font-medium text-foreground hover:underline"
                        >
                          {l.tenantName}
                        </Link>
                        <Badge tone="warning">{t('endsOn', { date: format.date(l.endsOn) })}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t('recentActivity')}</CardTitle>
                <Link
                  href="/platform/audit"
                  className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
                >
                  {t('viewAudit')}
                  <ArrowRight aria-hidden className="size-3 rtl:rotate-180" />
                </Link>
              </CardHeader>
              <CardContent>
                <ul className="divide-y">
                  {data.recentActivity.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <p dir="ltr" className="truncate font-mono text-xs text-foreground">
                          {a.action}
                        </p>
                        <p className="truncate text-xs">{a.actorEmail ?? tc('none')}</p>
                      </div>
                      <div className="shrink-0 text-end text-xs">
                        <Badge
                          tone={
                            a.outcome === 'SUCCESS'
                              ? 'success'
                              : a.outcome === 'DENIED'
                                ? 'warning'
                                : 'destructive'
                          }
                        >
                          {te(`outcome.${a.outcome}`)}
                        </Badge>
                        <p className="mt-1">{format.dateTime(a.occurredAt)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </BlurFade>
        </>
      )}
    </div>
  );
}
