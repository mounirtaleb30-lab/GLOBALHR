'use client';

import { FileUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/features/shared/ui';
import { useCan, useHasModule } from '@/features/tenant/session';
import { useRouter } from '@/i18n/navigation';
import { CatalogPanel } from './catalog';
import { MyTrainingPanel } from './my-training';
import { PlansPanel } from './plans';
import { RequestsPanel } from './requests';
import { SessionsPanel } from './sessions';
import { TrainingSettingsPanel } from './settings';

/** Formation (ADR-067) : onglets selon les droits de chacun */
export function TrainingPage() {
  const t = useTranslations('training');
  const can = useCan();
  const hasModule = useHasModule();
  const router = useRouter();
  const catalogManage = can('training.catalog:manage');
  const skillsManage = hasModule('skill') && can('skill.referential:manage');
  const tabs = [
    { key: 'mine', show: true, node: <MyTrainingPanel /> },
    {
      key: 'requests',
      show:
        can('training.request:create') ||
        can('training.request:read') ||
        can('training.request:manage'),
      node: (
        <RequestsPanel
          canRequest={can('training.request:create') || can('training.request:manage')}
        />
      ),
    },
    { key: 'sessions', show: can('training.session:manage'), node: <SessionsPanel /> },
    {
      key: 'catalog',
      show: can('training.catalog:read') || catalogManage,
      node: <CatalogPanel canManage={catalogManage} />,
    },
    { key: 'plans', show: can('training.plan:manage'), node: <PlansPanel /> },
    {
      key: 'settings',
      show: catalogManage || skillsManage,
      node: <TrainingSettingsPanel catalog={catalogManage} skills={skillsManage} />,
    },
  ].filter((x) => x.show);
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          can('training.import:manage') ? (
            <Button
              variant="outline"
              onClick={() => router.push('/app/imports?kind=TRAINING_COURSES')}
            >
              <FileUp className="size-4" aria-hidden />
              {t('import')}
            </Button>
          ) : undefined
        }
      />
      <Tabs defaultValue={tabs.length > 1 && can('training.session:manage') ? 'sessions' : 'mine'}>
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
