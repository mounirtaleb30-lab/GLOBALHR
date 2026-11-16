'use client';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { CandidatesPanel } from './candidates';
import { MyInterviewsPanel, StatsPanel } from './insights';
import { OpeningsPanel } from './openings';
import { RequisitionsPanel } from './requisitions';
import { SettingsPanel } from './settings';

/** Recrutement (ADR-072) : onglets selon les rôles ; « Mes entretiens » pour tous */
export function RecruitmentPage() {
  const t = useTranslations('recruitment');
  const can = useCan();
  const tab = useSearchParams().get('tab');
  const manage = can('recruitment.process:manage');
  const tabs = [
    {
      key: 'requisitions',
      show: can('recruitment.requisition:create') || can('recruitment.requisition:read') || manage,
      node: <RequisitionsPanel />,
    },
    {
      key: 'openings',
      show: manage || can('recruitment.requisition:create'),
      node: <OpeningsPanel />,
    },
    { key: 'candidates', show: manage, node: <CandidatesPanel /> },
    { key: 'interviews', show: true, node: <MyInterviewsPanel /> },
    { key: 'stats', show: manage || can('recruitment.requisition:read'), node: <StatsPanel /> },
    { key: 'settings', show: can('recruitment.settings:manage'), node: <SettingsPanel /> },
  ].filter((x) => x.show);
  const initial = tabs.some((x) => x.key === tab) ? tab! : tabs[0]!.key;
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
