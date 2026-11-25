'use client';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { AttendancePanel, TimesheetsPanel } from './attendance';
import { ConnectorsPanel } from './connectors';
import { MePanel } from './me';
import { OvertimePanel } from './overtime';
import { PlanningPanel } from './planning';
import { SettingsPanel } from './settings';

/** Temps et présences (ADR-071) : onglets selon les rôles */
export function TimePage() {
  const t = useTranslations('time');
  const can = useCan();
  const tab = useSearchParams().get('tab');
  const tabs = [
    { key: 'me', show: true, node: <MePanel /> },
    {
      key: 'planning',
      show: can('time.planning:manage') || can('time.attendance:read'),
      node: <PlanningPanel />,
    },
    { key: 'attendance', show: can('time.attendance:read'), node: <AttendancePanel /> },
    { key: 'timesheets', show: can('time.attendance:manage'), node: <TimesheetsPanel /> },
    { key: 'overtime', show: can('time.overtime:read'), node: <OvertimePanel /> },
    { key: 'connectors', show: can('time.connector:manage'), node: <ConnectorsPanel /> },
    { key: 'settings', show: can('time.settings:manage'), node: <SettingsPanel /> },
  ].filter((x) => x.show);
  const initial = tabs.some((x) => x.key === tab) ? tab! : 'me';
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
