'use client';

import type { PayrollPeriod, PayrollRunStatus } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { useCan } from '@/features/tenant/session';
import { Link, useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';
import { currentMonth } from './format';

const RUN_TONE: Record<PayrollRunStatus, 'success' | 'warning' | 'destructive' | 'neutral'> = {
  QUEUED: 'neutral',
  RUNNING: 'neutral',
  COMPLETED: 'success',
  COMPLETED_WITH_ERRORS: 'warning',
  FAILED: 'destructive',
};

export function PeriodBadges({ period }: { period: PayrollPeriod }) {
  const t = useTranslations('payroll.periods');
  return (
    <span className="flex flex-wrap gap-1.5">
      <Badge tone={period.status === 'CLOSED' ? 'success' : 'neutral'}>
        {t(`status.${period.status}`)}
      </Badge>
      {period.lastRun && (
        <Badge tone={RUN_TONE[period.lastRun.status]}>{t(`run.${period.lastRun.status}`)}</Badge>
      )}
      {period.stale && <Badge tone="warning">{t('stale')}</Badge>}
    </span>
  );
}

/** Périodes de paie (une par société et par mois) */
export function PayrollPeriods() {
  const t = useTranslations('payroll.periods');
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const [creating, setCreating] = useState(false);
  const periods = useQuery({ queryKey: payrollKeys.periods, queryFn: payrollApi.periods });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        {can('payroll.period:manage') && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus aria-hidden />
            {t('create')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{t('intro')}</p>
        {periods.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(periods.error)}
          </p>
        )}
        {periods.data && periods.data.length === 0 && (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        )}
        {periods.data && periods.data.length > 0 && (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('title')}</caption>
              <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('month')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('company')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('state')}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    <span className="sr-only">{t('open')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {periods.data.map((p) => (
                  <tr key={p.id} className="border-t">
                    <td className="px-3 py-2 font-medium">{p.period}</td>
                    <td className="px-3 py-2">{p.company.legalName}</td>
                    <td className="px-3 py-2">
                      <PeriodBadges period={p} />
                    </td>
                    <td className="px-3 py-2 text-end">
                      <Link
                        href={`/app/payroll/periods/${p.id}`}
                        className="text-sm font-medium text-link hover:underline"
                        aria-label={t('openPeriod', {
                          period: p.period,
                          company: p.company.legalName,
                        })}
                      >
                        {t('open')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
      {creating && <CreatePeriodDialog onClose={() => setCreating(false)} />}
    </Card>
  );
}

function CreatePeriodDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('payroll.periods');
  const tc = useTranslations('common');
  const router = useRouter();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const companies = useQuery({
    queryKey: tenantKeys.companies({ limit: 100 }),
    queryFn: () => iamApi.companies({ limit: 100 }),
  });
  const [companyId, setCompanyId] = useState('');
  const [month, setMonth] = useState(currentMonth());
  const create = useMutation({
    mutationFn: () => payrollApi.createPeriod({ companyId, period: month }),
    onSuccess: async (period) => {
      await queryClient.invalidateQueries({ queryKey: payrollKeys.periods });
      toast.success(t('created'));
      router.push(`/app/payroll/periods/${period.id}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('create')} description={t('createIntro')} closeLabel={tc('close')}>
        <div className="space-y-4">
          <Field id="period-company" label={t('company')}>
            <Select
              id="period-company"
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
            >
              <option value="">{t('chooseCompany')}</option>
              {(companies.data?.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.legalName} ({c.code})
                </option>
              ))}
            </Select>
          </Field>
          <Field id="period-month" label={t('month')}>
            <Input
              id="period-month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!companyId || !month || create.isPending}
            onClick={() => create.mutate()}
          >
            {t('create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
