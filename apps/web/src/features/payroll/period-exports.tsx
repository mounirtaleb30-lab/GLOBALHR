'use client';

import type { PayrollExportCheck, PayrollPeriod } from '@ghr/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown, ListChecks } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useFormatDate } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';
import { IssuesList } from './export-templates';

/**
 * Fichiers de paie d'une période CLÔTURÉE (ADR-065) : contrôle (anomalies bloquantes,
 * avertissements), production du fichier, journal des fichiers produits (empreinte SHA-256).
 */
export function PeriodExports({ period }: { period: PayrollPeriod }) {
  const t = useTranslations('payroll.periodExports');
  const tk = useTranslations('payroll.exports');
  const can = useCan();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const { dateTime } = useFormatDate();
  const run = can('payroll.export:run');
  const closed = period.status === 'CLOSED';
  const templates = useQuery({
    queryKey: payrollKeys.exportTemplates,
    queryFn: payrollApi.exportTemplates,
    enabled: run && closed,
  });
  const history = useQuery({
    queryKey: payrollKeys.periodExports(period.id),
    queryFn: () => payrollApi.periodExports(period.id),
  });
  const applicable = (templates.data ?? []).filter(
    (x) =>
      x.active &&
      x.countryCode === period.company.countryCode &&
      (x.company === null || x.company.id === period.company.id),
  );
  const [templateId, setTemplateId] = useState('');
  const [paymentDate, setPaymentDate] = useState('');
  const [check, setCheck] = useState<PayrollExportCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const body = () => ({ templateId, ...(paymentDate ? { paymentDate } : {}) });

  const runCheck = () => {
    setBusy(true);
    payrollApi
      .checkExport(period.id, body())
      .then(setCheck)
      .catch((e: unknown) => toast.error(errorMessage(e)))
      .finally(() => setBusy(false));
  };
  const generate = () => {
    setBusy(true);
    payrollApi
      .generateExport(period.id, body())
      .then(async ({ blob, fileName }) => {
        saveAs(blob, fileName);
        toast.success(t('generated'));
        await queryClient.invalidateQueries({ queryKey: payrollKeys.periodExports(period.id) });
      })
      .catch((e: unknown) => toast.error(errorMessage(e)))
      .finally(() => setBusy(false));
  };

  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!closed ? (
          <p className="text-sm text-muted-foreground">{t('notClosed')}</p>
        ) : run ? (
          <>
            <p className="text-sm text-muted-foreground">{t('intro')}</p>
            {templates.data && applicable.length === 0 && (
              <p className="text-sm text-muted-foreground">{t('noTemplate')}</p>
            )}
            {applicable.length > 0 && (
              <div className="flex flex-wrap items-end gap-3">
                <Field id="export-template" label={t('template')}>
                  <Select
                    id="export-template"
                    value={templateId}
                    onChange={(e) => {
                      setTemplateId(e.target.value);
                      setCheck(null);
                    }}
                  >
                    <option value="">{t('chooseTemplate')}</option>
                    {applicable.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} — {tk(`kinds.${x.kind}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field id="export-payment" label={t('paymentDate')} hint={t('paymentDateHint')}>
                  <Input
                    id="export-payment"
                    type="date"
                    value={paymentDate}
                    onChange={(e) => {
                      setPaymentDate(e.target.value);
                      setCheck(null);
                    }}
                  />
                </Field>
                <Button variant="outline" disabled={!templateId || busy} onClick={runCheck}>
                  <ListChecks aria-hidden />
                  {t('check')}
                </Button>
                <Button disabled={!check || check.anomalies.length > 0 || busy} onClick={generate}>
                  <FileDown aria-hidden />
                  {t('generate')}
                </Button>
              </div>
            )}
            {check && (
              <div className="space-y-2">
                <p className="text-xs">
                  <code>{check.fileName}</code> — {tk('rowCount', { count: check.rowCount })}
                </p>
                <IssuesList anomalies={check.anomalies} warnings={check.warnings} />
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t('noRight')}</p>
        )}
        {history.data && history.data.length > 0 && (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('history')}</caption>
              <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('file')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    {t('lines')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('fingerprint')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('producedBy')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {history.data.map((h) => (
                  <tr key={h.id} className="border-t">
                    <td className="px-3 py-2">
                      <code className="text-xs">{h.fileName}</code>
                      <span className="block text-xs text-muted-foreground">{h.template.name}</span>
                    </td>
                    <td className="px-3 py-2 text-end tabular-nums">{h.rowCount}</td>
                    <td className="px-3 py-2">
                      <code className="text-xs" title={h.sha256}>
                        {h.sha256.slice(0, 16)}…
                      </code>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {h.createdBy?.displayName ?? '—'}
                      <span className="block text-muted-foreground">{dateTime(h.createdAt)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
