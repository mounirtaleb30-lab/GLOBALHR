'use client';

import type { PayrollOvertime, PayrollOvertimeImport, PayrollPeriod } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useCan, useHasModule } from '@/features/tenant/session';
import { api } from '@/lib/api-client';
import { useApiErrorMessage } from '@/lib/use-api-error';

const P = '/api/v1/payroll/periods';
const key = (id: string) => ['tenant', 'payroll', 'period', id, 'overtime'] as const;

/**
 * Heures supplémentaires validées en paiement (ADR-074) : aperçu par personne et par variable,
 * puis envoi dans les variables de la période (répétable tant que la période est ouverte).
 */
export function PeriodOvertime({ period }: { period: PayrollPeriod }) {
  const t = useTranslations('payroll.periods.overtime');
  const can = useCan();
  const hasModule = useHasModule();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const enabled = hasModule('time') && can('payroll.period:manage');
  const summary = useQuery({
    queryKey: key(period.id),
    queryFn: () => api<PayrollOvertime>(`${P}/${period.id}/overtime`),
    enabled,
  });
  const transfer = useMutation({
    mutationFn: () => api<PayrollOvertimeImport>(`${P}/${period.id}/overtime`, { method: 'POST' }),
    onSuccess: (r) => {
      toast.success(t('transferred', { employments: r.employments, weeks: r.weeks }));
      if (r.skipped.length) toast.warning(t('skipped', { count: r.skipped.length }));
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'payroll', 'period', period.id] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!enabled) return null;
  const s = summary.data;
  const open = period.status === 'OPEN';
  const pendingTransfer = s?.lines.some((l) => !l.transferred) ?? false;
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <Clock aria-hidden className="size-4 text-link" />
          {t('title')}
        </CardTitle>
        {open && (
          <Button
            size="sm"
            disabled={transfer.isPending || !s?.lines.length || (s?.missingCodes.length ?? 0) > 0}
            onClick={() => transfer.mutate()}
          >
            <Send aria-hidden />
            {pendingTransfer ? t('transfer') : t('transferAgain')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">{t('intro')}</p>
        {s && s.missingCodes.length > 0 && (
          <p role="alert" className="text-destructive">
            {t('missing', { codes: s.missingCodes.join(', ') })}
          </p>
        )}
        {s && s.pendingValidation > 0 && (
          <p role="status" className="text-warning">
            {t('pendingValidation', { count: s.pendingValidation })}
          </p>
        )}
        {s && s.lines.length === 0 && <p className="text-muted-foreground">{t('none')}</p>}
        {s && s.lines.length > 0 && (
          <table className="w-full">
            <caption className="sr-only">{t('title')}</caption>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 text-start font-medium">{t('person')}</th>
                {s.codes.map((c) => (
                  <th key={c} className="py-1 text-end font-mono text-[11px] font-medium" dir="ltr">
                    {c}
                  </th>
                ))}
                <th className="py-1 text-end font-medium">{t('status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {s.lines.map((l) => (
                <tr key={l.person.employmentId}>
                  <td className="py-1.5">
                    {l.person.displayName}
                    <span className="block text-xs text-muted-foreground">
                      {t('weeks', { count: l.weeks })}
                    </span>
                  </td>
                  {s.codes.map((c) => (
                    <td key={c} className="py-1.5 text-end tabular-nums">
                      {l.hours[c] ?? '—'}
                    </td>
                  ))}
                  <td className="py-1.5 text-end">
                    <Badge tone={l.transferred ? 'success' : 'warning'}>
                      {l.transferred ? t('sent') : t('toSend')}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
