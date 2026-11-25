'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { payrollApi, payrollKeys } from './api';
import { DeclarationsPanel } from './declarations';
import { FixedElementsPanel } from './fixed-elements';
import { PayrollExportTemplates } from './export-templates';
import { PayslipTemplates } from './payslip-templates';
import { PendingCorrections, RetroSettingsCard } from './period-corrections';
import { PayrollPeriods } from './periods';
import { PayrollRules } from './rules';
import { PayrollSimulation } from './simulation';

/**
 * Paie (ADR-062 à 064) : périodes, règles versionnées par pays, modèles de bulletin et
 * simulation expliquée d'un bulletin. Les droits sont contrôlés par le serveur ; l'interface n'affiche
 * que les actions permises.
 */
export function PayrollPage() {
  const t = useTranslations('payroll');
  const can = useCan();
  const readRules = can('payroll.rules:read');
  const simulate = can('payroll.simulation:run');
  const periods = can('payroll.period:manage') || can('payroll.period:close');
  const exportsTab = readRules || can('payroll.export:manage') || can('payroll.export:run');
  const declarations = can('payroll.declaration:manage');
  // Lien d'une notification : /app/payroll?tab=declarations
  const requested = useSearchParams().get('tab');
  const sets = useQuery({
    queryKey: payrollKeys.ruleSets,
    queryFn: payrollApi.ruleSets,
    enabled: readRules,
  });
  const hasVersions = (sets.data ?? []).some((s) => s.versions.length > 0);
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <Tabs
        defaultValue={
          requested === 'declarations' && declarations
            ? 'declarations'
            : periods
              ? 'periods'
              : readRules
                ? 'rules'
                : declarations
                  ? 'declarations'
                  : 'simulation'
        }
      >
        <TabsList>
          {periods && <TabsTrigger value="periods">{t('tabs.periods')}</TabsTrigger>}
          {readRules && <TabsTrigger value="rules">{t('tabs.rules')}</TabsTrigger>}
          {readRules && <TabsTrigger value="fixed">{t('tabs.fixed')}</TabsTrigger>}
          {readRules && <TabsTrigger value="payslips">{t('tabs.payslips')}</TabsTrigger>}
          {exportsTab && <TabsTrigger value="exports">{t('tabs.exports')}</TabsTrigger>}
          {declarations && <TabsTrigger value="declarations">{t('tabs.declarations')}</TabsTrigger>}
          {simulate && readRules && (
            <TabsTrigger value="simulation" disabled={!hasVersions}>
              {t('tabs.simulation')}
            </TabsTrigger>
          )}
        </TabsList>
        {periods && (
          <TabsContent value="periods" className="space-y-4 pt-4">
            <PendingCorrections />
            <PayrollPeriods />
            <RetroSettingsCard />
          </TabsContent>
        )}
        {readRules && (
          <TabsContent value="rules" className="pt-4">
            <PayrollRules />
          </TabsContent>
        )}
        {readRules && (
          <TabsContent value="fixed" className="pt-4">
            {sets.data && <FixedElementsPanel ruleSets={sets.data} />}
          </TabsContent>
        )}
        {readRules && (
          <TabsContent value="payslips" className="pt-4">
            {sets.data && <PayslipTemplates ruleSets={sets.data} />}
          </TabsContent>
        )}
        {exportsTab && (
          <TabsContent value="exports" className="pt-4">
            <PayrollExportTemplates ruleSets={sets.data ?? []} />
          </TabsContent>
        )}
        {declarations && (
          <TabsContent value="declarations" className="pt-4">
            <DeclarationsPanel />
          </TabsContent>
        )}
        {simulate && readRules && (
          <TabsContent value="simulation" className="pt-4">
            {sets.data && <PayrollSimulation ruleSets={sets.data} />}
          </TabsContent>
        )}
      </Tabs>
      {simulate && !readRules && <p className="text-sm text-muted-foreground">{t('needsRules')}</p>}
    </div>
  );
}
