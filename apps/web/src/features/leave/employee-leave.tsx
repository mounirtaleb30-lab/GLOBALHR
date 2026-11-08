'use client';

import type { EmployeeDetail } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useCan, useHasModule, useTenantMe } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { leaveApi, leaveKeys } from './api';
import { BalancesDialog } from './leave-page';
import { BalancesList, RequestDialog, RequestsList } from './requests';

/**
 * Congés sur la fiche collaborateur (module « leave ») : soldes, demandes et, pour un
 * gestionnaire du dossier, saisie d'une absence et écritures sur le solde. Les droits restent
 * contrôlés par le serveur (périmètres, jamais sur son propre dossier).
 */
export function EmployeeLeaveCard({ employee }: { employee: EmployeeDetail }) {
  const t = useTranslations('leave');
  const can = useCan();
  const hasModule = useHasModule();
  const me = useTenantMe();
  const errorMessage = useApiErrorMessage();
  const [mode, setMode] = useState<'request' | 'balances' | null>(null);
  const visible = hasModule('leave') && can('leave.request:read');
  const self = employee.user?.id === me.id;
  const balances = useQuery({
    queryKey: leaveKeys.balances(employee.id),
    queryFn: () => leaveApi.balances(employee.id),
    enabled: visible,
  });
  if (!visible) return null;
  const current = employee.employments.filter((m) => m.status !== 'TERMINATED');
  const manage = can('leave.request:manage') && !self && current.length > 0;
  const primary = current[0];
  return (
    <Card role="region" aria-label={t('employeeCard')}>
      <CardHeader>
        <CardTitle>{t('employeeCard')}</CardTitle>
        {manage && primary && (
          <span className="flex gap-2">
            <Button size="sm" onClick={() => setMode('request')}>
              <Plus aria-hidden />
              {t('recordAbsence')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setMode('balances')}>
              {t('adjustTitle')}
            </Button>
          </span>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {balances.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(balances.error)}
          </p>
        )}
        {balances.data && <BalancesList balances={balances.data} />}
        <RequestsList
          view={self ? 'mine' : 'team'}
          employeeId={employee.id}
          title={t('employeeRequests')}
        />
      </CardContent>
      {mode === 'request' && (
        <RequestDialog
          employments={current.map((m) => ({
            id: m.id,
            label: `${m.company.legalName} · ${m.employeeNumber}`,
          }))}
          onClose={() => setMode(null)}
        />
      )}
      {mode === 'balances' && primary && (
        <BalancesDialog
          employee={{
            employeeId: employee.id,
            employmentId: primary.id,
            displayName: employee.displayName,
          }}
          onClose={() => setMode(null)}
        />
      )}
    </Card>
  );
}
