'use client';

import type { DependencyCheck, Readiness } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import {
  CircleCheck,
  CircleMinus,
  CircleX,
  Database,
  HardDrive,
  Layers,
  ListOrdered,
  RefreshCw,
  Server,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { fetchReadiness, formatDuration } from './fetch-readiness';

export const REFRESH_INTERVAL_MS = 15_000;

const STATE_STYLE: Record<
  DependencyCheck['status'],
  { tone: 'success' | 'destructive' | 'neutral'; icon: LucideIcon }
> = {
  up: { tone: 'success', icon: CircleCheck },
  down: { tone: 'destructive', icon: CircleX },
  not_configured: { tone: 'neutral', icon: CircleMinus },
};

function StateBadge({ status }: { status: DependencyCheck['status'] }) {
  const t = useTranslations('status.state');
  const { tone, icon: Icon } = STATE_STYLE[status];
  return (
    <Badge tone={tone}>
      <Icon aria-hidden className="size-3.5" />
      {t(status)}
    </Badge>
  );
}

function ComponentCard({
  icon: Icon,
  title,
  check,
  children,
}: {
  icon: LucideIcon;
  title: string;
  check: DependencyCheck;
  children?: ReactNode;
}) {
  const t = useTranslations('status');
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Icon aria-hidden className="size-4 text-muted-foreground" />
          <CardTitle>{title}</CardTitle>
        </div>
        <StateBadge status={check.status} />
      </CardHeader>
      <CardContent>
        {check.latencyMs !== undefined && <p>{t('latency', { ms: check.latencyMs })}</p>}
        {check.message && <p>{check.message}</p>}
        {children}
      </CardContent>
    </Card>
  );
}

const OVERALL_STYLE = {
  ok: { className: 'border-success/30 bg-success-soft text-success', icon: CircleCheck },
  degraded: { className: 'border-warning/30 bg-warning-soft text-warning', icon: TriangleAlert },
  down: { className: 'border-destructive/30 bg-destructive-soft text-destructive', icon: CircleX },
  unreachable: {
    className: 'border-destructive/30 bg-destructive-soft text-destructive',
    icon: CircleX,
  },
} as const;

function OverallBanner({ state }: { state: keyof typeof OVERALL_STYLE }) {
  const t = useTranslations('status');
  const { className, icon: Icon } = OVERALL_STYLE[state];
  return (
    <div role="status" className={cn('flex items-start gap-3 rounded-lg border p-4', className)}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div>
        <p className="font-semibold">{t(`overall.${state}`)}</p>
        {state === 'unreachable' && <p className="text-sm opacity-90">{t('unreachableHint')}</p>}
      </div>
    </div>
  );
}

function ReadinessDetails({ data }: { data: Readiness }) {
  const t = useTranslations('status');
  const locale = useLocale();
  const apiCheck: DependencyCheck = { status: 'up' };
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <ComponentCard icon={Server} title={t('components.api')} check={apiCheck}>
        <p>{t('version', { version: data.version })}</p>
        <p>{t('uptime', { duration: formatDuration(data.uptimeSeconds, locale) })}</p>
      </ComponentCard>
      <ComponentCard
        icon={Database}
        title={t('components.database')}
        check={data.checks.database}
      />
      <ComponentCard
        icon={Layers}
        title={t('components.migrations')}
        check={data.checks.migrations}
      />
      <ComponentCard icon={ListOrdered} title={t('components.redis')} check={data.checks.redis} />
      <ComponentCard icon={HardDrive} title={t('components.storage')} check={data.checks.storage} />
      <ComponentCard
        icon={ShieldCheck}
        title={t('components.antivirus')}
        check={data.checks.antivirus}
      />
    </div>
  );
}

export function SystemStatus() {
  const t = useTranslations('status');
  const format = useFormatter();
  const query = useQuery({
    queryKey: ['health', 'ready'],
    queryFn: ({ signal }) => fetchReadiness(signal),
    refetchInterval: REFRESH_INTERVAL_MS,
  });

  const overall = query.isError ? 'unreachable' : query.data?.status;

  return (
    <section aria-labelledby="status-title" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 id="status-title" className="text-2xl font-semibold tracking-tight">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>
          <RefreshCw aria-hidden className={cn(query.isFetching && 'animate-spin')} />
          {query.isFetching ? t('refreshing') : t('refresh')}
        </Button>
      </div>

      {query.isPending ? (
        <p className="text-sm text-muted-foreground">{t('loading')}</p>
      ) : (
        <>
          {overall && <OverallBanner state={overall} />}
          {query.data && !query.isError && <ReadinessDetails data={query.data} />}
          <p className="text-xs text-muted-foreground">
            {query.dataUpdatedAt > 0 &&
              t('lastChecked', {
                time: format.dateTime(new Date(query.dataUpdatedAt), { timeStyle: 'medium' }),
              })}
            {' · '}
            {t('autoRefresh', { seconds: REFRESH_INTERVAL_MS / 1000 })}
          </p>
        </>
      )}
    </section>
  );
}
