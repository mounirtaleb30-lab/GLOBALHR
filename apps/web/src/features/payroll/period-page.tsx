'use client';

import type { PayrollContent, PayrollPeriodEmployee, PayrollResult } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Calculator, Eye, FileDown, Lock, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form-controls';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { Link } from '@/i18n/navigation';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';
import { toDecimal, usePayrollFormat } from './format';
import { PeriodExports } from './period-exports';
import { CorrectionsCard, RetrosCard } from './period-corrections';
import { PeriodOvertime } from './period-overtime';
import { PeriodBadges } from './periods';
import { Payslip } from './simulation';

type Variable = PayrollContent['inputs'][number];

/**
 * Période de paie (ADR-063) : variables du mois, calcul par lots (suivi en direct), résultats
 * (montants C3 : lecture journalisée après authentification récente), clôture par une autre
 * personne que celle qui a lancé le calcul.
 */
export function PayrollPeriodPage({ id }: { id: string }) {
  const t = useTranslations('payroll.periods');
  const can = useCan();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const { dateTime } = useFormatDate();
  const [showResults, setShowResults] = useState(false);
  const period = useQuery({
    queryKey: payrollKeys.period(id),
    queryFn: () => payrollApi.period(id),
    // Calcul en cours : suivi de la progression
    refetchInterval: (q) =>
      q.state.data?.lastRun && ['QUEUED', 'RUNNING'].includes(q.state.data.lastRun.status)
        ? 1500
        : false,
  });
  const p = period.data;
  const running = !!p?.lastRun && ['QUEUED', 'RUNNING'].includes(p.lastRun.status);
  const employees = useQuery({
    queryKey: [...payrollKeys.periodEmployees(id), p?.lastRun?.status ?? 'none'],
    queryFn: () => payrollApi.periodEmployees(id),
    enabled: !!p,
  });
  const version = useQuery({
    queryKey: payrollKeys.version(p?.inForce?.id ?? 'none'),
    queryFn: () => payrollApi.version(p!.inForce!.id),
    enabled: !!p?.inForce,
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['tenant', 'payroll', 'period', id] });
  const launch = useMutation({
    mutationFn: () => payrollApi.launch(id),
    onSuccess: async () => {
      toast.success(t('launched'));
      setShowResults(false);
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (period.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(period.error)}
      </p>
    );
  }
  if (!p) return null;
  const open = p.status === 'OPEN';
  const variables = (version.data?.content.inputs ?? []).filter((i) => i.source === 'VARIABLE');

  return (
    <div className="space-y-6">
      <Link
        href="/app/payroll"
        className="inline-flex items-center gap-1 text-sm text-link hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {t('back')}
      </Link>
      <PageHeader
        title={t('pageTitle', { period: p.period, company: p.company.legalName })}
        actions={
          <>
            {open && can('payroll.period:manage') && (
              <Button
                disabled={running || launch.isPending || !p.inForce}
                onClick={() => launch.mutate()}
              >
                <Calculator aria-hidden />
                {p.lastRun ? t('recalculate') : t('calculate')}
              </Button>
            )}
            {open && can('payroll.period:close') && p.lastRun?.status === 'COMPLETED' && (
              <ConfirmDialog
                trigger={(show) => (
                  <Button variant="outline" onClick={show}>
                    <Lock aria-hidden />
                    {t('close')}
                  </Button>
                )}
                title={t('closeTitle')}
                description={t('closeIntro')}
                confirmLabel={t('close')}
                onConfirm={async () => {
                  try {
                    await payrollApi.close(id, p.lastRun!.id);
                    toast.success(t('closed'));
                    await refresh();
                    await queryClient.invalidateQueries({ queryKey: payrollKeys.periods });
                  } catch (e) {
                    toast.error(errorMessage(e));
                    throw e;
                  }
                }}
              />
            )}
          </>
        }
      />
      <Card>
        <CardContent className="space-y-3 pt-6 text-sm">
          <PeriodBadges period={p} />
          {!p.inForce ? (
            <p role="alert" className="text-destructive">
              {t('noRules')}
            </p>
          ) : p.inForce.validationStatus !== 'VALIDATED' ? (
            <p role="note" className="rounded-xl border bg-muted px-4 py-3 text-muted-foreground">
              {t('rulesNotValidated', { number: p.inForce.versionNumber })}
            </p>
          ) : (
            <p className="text-muted-foreground">
              {t('rulesValidated', { number: p.inForce.versionNumber })}
            </p>
          )}
          {p.lastRun && (
            <p role="status">
              {t('runSummary', {
                status: t(`run.${p.lastRun.status}`),
                processed: p.lastRun.processed,
                total: p.lastRun.total,
                failed: p.lastRun.failed,
                name: p.lastRun.requestedBy?.displayName ?? '—',
                date: dateTime(p.lastRun.createdAt),
              })}
            </p>
          )}
          {p.stale && <p className="text-warning">{t('staleHint')}</p>}
          {p.status === 'CLOSED' && (
            <p className="text-success">
              {t('closedBy', { name: p.closedBy?.displayName ?? '—', date: dateTime(p.closedAt) })}
            </p>
          )}
          {open && can('payroll.period:close') && !can('payroll.period:manage') && (
            <p className="text-muted-foreground">{t('sodHint')}</p>
          )}
        </CardContent>
      </Card>

      <RetrosCard period={p} />
      <CorrectionsCard period={p} />
      <PeriodOvertime period={p} />

      <EmployeesCard
        periodId={id}
        open={open && can('payroll.period:manage')}
        variables={variables}
        rows={employees.data ?? []}
        loading={employees.isLoading}
      />

      {p.lastRun && !running && (
        <Card role="region" aria-label={t('results')}>
          <CardHeader>
            <CardTitle>{t('results')}</CardTitle>
            {!showResults && (
              <Button size="sm" variant="outline" onClick={() => setShowResults(true)}>
                <Eye aria-hidden />
                {t('showResults')}
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {showResults ? (
              <Results periodId={id} period={p.period} currency={p.currency} />
            ) : (
              <p className="text-xs text-muted-foreground">{t('resultsHint')}</p>
            )}
          </CardContent>
        </Card>
      )}
      <PeriodExports period={p} />
    </div>
  );
}

function EmployeesCard({
  periodId,
  open,
  variables,
  rows,
  loading,
}: {
  periodId: string;
  open: boolean;
  variables: Variable[];
  rows: PayrollPeriodEmployee[];
  loading: boolean;
}) {
  const t = useTranslations('payroll.periods');
  const tc = useTranslations('common');
  const tCalc = useTranslations('errors.payrollCalc');
  const label = useLabel();
  const { date } = useFormatDate();
  const [editing, setEditing] = useState<PayrollPeriodEmployee | null>(null);
  const variableLabel = (code: string) =>
    label(variables.find((v) => v.code === code)?.label, code);
  return (
    <Card role="region" aria-label={t('employees')}>
      <CardHeader>
        <CardTitle>
          {t('employees')} ({rows.length})
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <p className="text-sm text-muted-foreground">{tc('loading')}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('employees')}</caption>
              <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('employee')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('presence')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('variables')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('calculation')}
                  </th>
                  {open && (
                    <th scope="col" className="px-3 py-2">
                      <span className="sr-only">{t('editVariables')}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.employmentId} className="border-t align-top">
                    <td className="px-3 py-2">
                      {row.displayName}{' '}
                      <span className="text-xs text-muted-foreground">{row.employeeNumber}</span>
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {t('presenceFrom', { date: date(row.hireDate) })}
                      {row.terminationDate ? ` → ${date(row.terminationDate)}` : ''}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {row.variables === null ? (
                        <span className="text-muted-foreground">{t('restricted')}</span>
                      ) : Object.keys(row.variables).length === 0 ? (
                        '—'
                      ) : (
                        Object.entries(row.variables).map(([code, value]) => (
                          <div key={code}>
                            {variableLabel(code)} : <strong>{value}</strong>
                          </div>
                        ))
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {row.result === null ? (
                        '—'
                      ) : row.result.status === 'OK' ? (
                        <Badge tone="success">{t('resultOk')}</Badge>
                      ) : (
                        <span className="space-y-1">
                          <Badge tone="destructive">{t('resultError')}</Badge>
                          <span className="block text-xs text-destructive">
                            {tCalc.has(row.result.errorCode ?? '')
                              ? tCalc(row.result.errorCode ?? '', {
                                  subject: row.result.errorSubject ?? '',
                                })
                              : row.result.errorCode}
                          </span>
                        </span>
                      )}
                    </td>
                    {open && (
                      <td className="px-3 py-2 text-end">
                        {row.variables !== null && variables.length > 0 && (
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={t('editVariablesOf', { name: row.displayName })}
                            onClick={() => setEditing(row)}
                          >
                            <Pencil aria-hidden />
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
      {editing && (
        <VariablesDialog
          periodId={periodId}
          employee={editing}
          variables={variables}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

function VariablesDialog({
  periodId,
  employee,
  variables,
  onClose,
}: {
  periodId: string;
  employee: PayrollPeriodEmployee;
  variables: Variable[];
  onClose: () => void;
}) {
  const t = useTranslations('payroll.periods');
  const tc = useTranslations('common');
  const label = useLabel();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const [values, setValues] = useState<Record<string, string>>({ ...(employee.variables ?? {}) });
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, string | null> = {};
      for (const v of variables) {
        const raw = (values[v.code] ?? '').trim();
        const before = employee.variables?.[v.code];
        if (raw === '' && before !== undefined) body[v.code] = null;
        else if (raw !== '' && toDecimal(raw) !== before) body[v.code] = toDecimal(raw);
      }
      return payrollApi.setVariables(periodId, employee.employmentId, body);
    },
    onSuccess: async () => {
      toast.success(t('variablesSaved'));
      await queryClient.invalidateQueries({ queryKey: ['tenant', 'payroll', 'period', periodId] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('editVariablesOf', { name: employee.displayName })}
        description={t('variablesIntro')}
        closeLabel={tc('close')}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {variables.map((v) => (
            <Field
              key={v.code}
              id={`var-${v.code}`}
              label={label(v.label, v.code)}
              hint={
                v.default !== undefined ? t('defaultIs', { value: String(v.default) }) : undefined
              }
            >
              <Input
                id={`var-${v.code}`}
                inputMode="decimal"
                value={values[v.code] ?? ''}
                onChange={(e) => setValues((s) => ({ ...s, [v.code]: e.target.value }))}
              />
            </Field>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Results({
  periodId,
  period,
  currency,
}: {
  periodId: string;
  period: string;
  currency: string;
}) {
  const t = useTranslations('payroll.periods');
  const ts = useTranslations('payroll.simulation');
  const errorMessage = useApiErrorMessage();
  const { amount } = usePayrollFormat();
  const [selected, setSelected] = useState<PayrollResult | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const results = useQuery({
    queryKey: payrollKeys.periodResults(periodId),
    queryFn: () => payrollApi.results(periodId),
  });
  if (results.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(results.error)}
      </p>
    );
  }
  if (!results.data) return null;
  const sum = (key: 'GROSS' | 'NET_PAY' | 'EMPLOYER_COST') =>
    results.data
      .reduce((total, r) => total + (r.totals ? Number(r.totals[key] ?? 0) : 0), 0)
      .toFixed(2);
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('results')}</caption>
          <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-start font-medium">
                {t('employee')}
              </th>
              {(['GROSS', 'NET_PAY', 'EMPLOYER_COST'] as const).map((k) => (
                <th key={k} scope="col" className="px-3 py-2 text-end font-medium">
                  {ts(`totals.${k}`)}
                </th>
              ))}
              <th scope="col" className="px-3 py-2">
                <span className="sr-only">{t('payslip')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {results.data.map((r) => (
              <tr key={r.id} className="border-t">
                <td className="px-3 py-2">
                  {r.displayName}{' '}
                  <span className="text-xs text-muted-foreground">{r.employeeNumber}</span>
                </td>
                {(['GROSS', 'NET_PAY', 'EMPLOYER_COST'] as const).map((k) => (
                  <td key={k} className="px-3 py-2 text-end tabular-nums">
                    {r.status === 'ERROR' ? (
                      <Badge tone="destructive">{t('resultError')}</Badge>
                    ) : r.totals ? (
                      amount(r.totals[k])
                    ) : (
                      <span className="text-xs text-muted-foreground">{t('restricted')}</span>
                    )}
                  </td>
                ))}
                <td className="px-3 py-2 text-end">
                  {r.totals && (
                    <span className="inline-flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setSelected(r)}>
                        {t('payslip')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={downloading === r.id}
                        onClick={() => {
                          setDownloading(r.id);
                          payrollApi
                            .payslipPdf(periodId, r.id)
                            .then(({ blob, fileName }) => saveAs(blob, fileName))
                            .catch((e: unknown) => toast.error(errorMessage(e)))
                            .finally(() => setDownloading(null));
                        }}
                      >
                        <FileDown aria-hidden />
                        {t('pdf')}
                        <span className="sr-only"> — {r.displayName}</span>
                      </Button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
            <tr className="border-t bg-muted/40 font-medium">
              <td className="px-3 py-2">{t('total')}</td>
              {(['GROSS', 'NET_PAY', 'EMPLOYER_COST'] as const).map((k) => (
                <td key={k} className="px-3 py-2 text-end tabular-nums">
                  {amount(sum(k), currency)}
                </td>
              ))}
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      {selected && (
        <ResultDetail
          periodId={periodId}
          period={period}
          result={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}

function ResultDetail({
  periodId,
  period,
  result,
  onClose,
}: {
  periodId: string;
  period: string;
  result: PayrollResult;
  onClose: () => void;
}) {
  const t = useTranslations('payroll.periods');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const detail = useQuery({
    queryKey: [...payrollKeys.periodResults(periodId), result.id],
    queryFn: () => payrollApi.result(periodId, result.id),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('payslipOf', { name: result.displayName })}
        description={t('payslipIntro')}
        closeLabel={tc('close')}
        className="max-w-5xl"
      >
        <div className="max-h-[70vh] space-y-4 overflow-y-auto pe-1">
          {detail.error && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(detail.error)}
            </p>
          )}
          {detail.data && detail.data.totals && (
            <>
              <Payslip
                title={t('payslipOf', { name: result.displayName })}
                result={{
                  period,
                  currency: detail.data.currency,
                  lines: detail.data.lines,
                  skipped: detail.data.skipped,
                  inactive: detail.data.inactive,
                  totals: detail.data.totals,
                  warnings: [],
                }}
              />
              <section aria-label={t('inputs')} className="space-y-2">
                <h3 className="text-sm font-semibold">{t('inputs')}</h3>
                <ul className="grid gap-1 text-xs sm:grid-cols-2">
                  {Object.entries(detail.data.inputs).map(([code, value]) => (
                    <li key={code} className="flex items-center gap-2">
                      <code>{code}</code> = <strong>{String(value)}</strong>
                      <Badge tone={detail.data.origins[code] === 'DEFAULT' ? 'neutral' : 'success'}>
                        {t(`origins.${detail.data.origins[code] ?? 'DEFAULT'}`)}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
