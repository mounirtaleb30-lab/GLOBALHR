'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { talentApi, talentKeys } from './api';
import { FeedbackPanel, MobilityPanel } from './feedback';
import { MePanel } from './me';
import { SessionsPanel } from './sessions';
import { SettingsPanel } from './settings';
import { PoolsPanel, PositionsPanel } from './succession';

/** Carrière et talents (ADR-070) : onglets selon les rôles */
export function TalentPage() {
  const t = useTranslations('talent');
  const can = useCan();
  const tab = useSearchParams().get('tab');
  const sessions = useQuery({ queryKey: talentKeys.sessions, queryFn: talentApi.sessions });
  const manageReviews = can('talent.review:manage');
  const succession = can('talent.succession:manage');
  const tabs = [
    { key: 'me', show: true, node: <MePanel /> },
    {
      key: 'reviews',
      show: manageReviews || (sessions.data ?? []).length > 0,
      node: <SessionsPanel canManage={manageReviews} />,
    },
    { key: 'positions', show: succession, node: <PositionsPanel /> },
    { key: 'pools', show: succession, node: <PoolsPanel /> },
    { key: 'mobility', show: can('talent.profile:read'), node: <MobilityPanel /> },
    { key: 'feedback', show: can('talent.feedback:manage'), node: <FeedbackPanel /> },
    { key: 'settings', show: manageReviews, node: <SettingsPanel /> },
  ].filter((x) => x.show);
  const initial = tabs.some((x) => x.key === tab) ? tab! : manageReviews ? 'reviews' : 'me';
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <Tabs defaultValue={initial} key={`${tabs.length}-${initial}`}>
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
