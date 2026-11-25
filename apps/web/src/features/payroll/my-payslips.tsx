'use client';

import { useQuery } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader, useFormatDate } from '@/features/shared/ui';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';
import { usePayrollFormat } from './format';

/**
 * Mes bulletins (ADR-064) : bulletins des périodes CLÔTURÉES uniquement (calcul retenu à la
 * clôture), en PDF. Chaque téléchargement est journalisé.
 */
export function MyPayslipsPage() {
  const t = useTranslations('payroll.mine');
  const locale = useLocale();
  const errorMessage = useApiErrorMessage();
  const { amount } = usePayrollFormat();
  const { date } = useFormatDate();
  const [downloading, setDownloading] = useState<string | null>(null);
  const payslips = useQuery({ queryKey: payrollKeys.myPayslips, queryFn: payrollApi.myPayslips });
  const month = (period: string) =>
    new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(`${period}-01T00:00:00Z`),
    );
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <Card>
        <CardContent className="space-y-3 pt-6">
          {payslips.error && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(payslips.error)}
            </p>
          )}
          {payslips.data && payslips.data.length === 0 && (
            <p className="text-sm text-muted-foreground">{t('empty')}</p>
          )}
          {payslips.data && payslips.data.length > 0 && (
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('title')}</caption>
                <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('period')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('company')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-end font-medium">
                      {t('netPay')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('closedAt')}
                    </th>
                    <th scope="col" className="px-3 py-2">
                      <span className="sr-only">{t('download')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {payslips.data.map((p) => (
                    <tr key={p.resultId} className="border-t">
                      <td className="px-3 py-2 font-medium capitalize">
                        {month(p.period)}
                        {p.kind === 'CORRECTED' && (
                          <Badge tone="brand" className="ms-2 normal-case">
                            {t('corrected')}
                          </Badge>
                        )}
                        {p.status !== 'VALID' && (
                          <Badge tone="neutral" className="ms-2 normal-case">
                            {t(`status.${p.status}`)}
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2">{p.company.legalName}</td>
                      <td className="px-3 py-2 text-end tabular-nums">
                        {amount(p.netPay, p.currency)}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{date(p.closedAt)}</td>
                      <td className="px-3 py-2 text-end">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={downloading === p.resultId}
                          onClick={() => {
                            setDownloading(p.resultId);
                            payrollApi
                              .myPayslipPdf(p.resultId)
                              .then(({ blob, fileName }) => saveAs(blob, fileName))
                              .catch((e: unknown) => toast.error(errorMessage(e)))
                              .finally(() => setDownloading(null));
                          }}
                        >
                          <FileDown aria-hidden />
                          {t('download')}
                          <span className="sr-only"> — {month(p.period)}</span>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
