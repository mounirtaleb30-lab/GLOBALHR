'use client';

import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useRouter } from '@/i18n/navigation';
import { performanceApi, performanceKeys } from './api';
import { CampaignDialog } from './campaigns';
import { ReviewsTable } from './reviews-table';
import { TemplatesPanel } from './templates';

function ReviewsTab({ scope }: { scope: 'mine' | 'team' | 'all' }) {
  const t = useTranslations('performance');
  const list = useQuery({
    queryKey: performanceKeys.reviews(scope),
    queryFn: () => performanceApi.reviews(scope),
  });
  return (
    <ReviewsTable rows={list.data ?? []} loading={list.isLoading} caption={t(`tabs.${scope}`)} />
  );
}

function CampaignsTab() {
  const t = useTranslations('performance');
  const label = useLabel();
  const format = useFormatDate();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const campaigns = useQuery({
    queryKey: performanceKeys.campaigns,
    queryFn: performanceApi.campaigns,
  });
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          {t('campaigns.new')}
        </Button>
      </div>
      {(campaigns.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('campaigns.empty')}</p>
      )}
      <ul className="divide-y rounded-xl border bg-card">
        {(campaigns.data ?? []).map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-start hover:bg-muted/50"
              onClick={() => router.push(`/app/performance/campaigns/${c.id}`)}
            >
              <span className="min-w-0">
                <span className="block font-medium">{label(c.labels)}</span>
                <span className="block text-xs text-muted-foreground">
                  {c.code} · {t(`kind.${c.kind}`)} · {c.year} ·{' '}
                  {t('campaigns.dueOn', { date: format.date(c.dueDate) })}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                <Badge
                  tone={
                    c.status === 'LAUNCHED'
                      ? 'warning'
                      : c.status === 'CLOSED'
                        ? 'neutral'
                        : 'neutral'
                  }
                >
                  {t(`campaignStatus.${c.status}`)}
                </Badge>
                {c.counts['COMPLETED'] !== undefined && (
                  <Badge tone="success">
                    {t('campaigns.completedCount', { count: c.counts['COMPLETED'] })}
                  </Badge>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <CampaignDialog
          campaign={null}
          onClose={() => setOpen(false)}
          onSaved={(c) => router.push(`/app/performance/campaigns/${c.id}`)}
        />
      )}
    </div>
  );
}

/** Entretiens et performance (ADR-068) : onglets selon les rôles */
export function PerformancePage() {
  const t = useTranslations('performance');
  const can = useCan();
  const team = useQuery({
    queryKey: performanceKeys.reviews('team'),
    queryFn: () => performanceApi.reviews('team'),
  });
  const manageCampaigns = can('performance.campaign:manage');
  const tabs = [
    { key: 'mine', show: true, node: <ReviewsTab scope="mine" /> },
    { key: 'team', show: (team.data ?? []).length > 0, node: <ReviewsTab scope="team" /> },
    { key: 'all', show: can('performance.review:read'), node: <ReviewsTab scope="all" /> },
    { key: 'campaigns', show: manageCampaigns, node: <CampaignsTab /> },
    { key: 'templates', show: manageCampaigns, node: <TemplatesPanel /> },
  ].filter((x) => x.show);
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <Tabs
        defaultValue={manageCampaigns ? 'campaigns' : (team.data ?? []).length ? 'team' : 'mine'}
        key={tabs.length}
      >
        <TabsList>
          {tabs.map((x) => (
            <TabsTrigger key={x.key} value={x.key}>
              {t(`tabs.${x.key}`)}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((x) => (
          <TabsContent key={x.key} value={x.key} className="pt-4">
            {x.node}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
