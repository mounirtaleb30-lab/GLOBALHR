'use client';

import type {
  PayrollComponentKind,
  PayrollLine,
  PayrollRuleSet,
  PayrollSimulationResult,
} from '@ghr/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Calculator } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { employeeApi, employeeKeys } from '@/features/employee/api';
import { useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';
import { currentMonth, toDecimal, usePayrollFormat } from './format';

const SECTIONS: { kinds: PayrollComponentKind[]; key: string }[] = [
  { kinds: ['EARNING', 'BENEFIT'], key: 'earnings' },
  { kinds: ['CONTRIBUTION'], key: 'contributions' },
  { kinds: ['TAX'], key: 'taxes' },
  { kinds: ['DEDUCTION'], key: 'deductions' },
  { kinds: ['INFO'], key: 'information' },
];

/** Version proposée par défaut : la dernière publiée, sinon le brouillon */
function defaultVersion(sets: readonly PayrollRuleSet[]): string {
  const versions = sets.flatMap((s) => s.versions);
  return (versions.find((v) => v.status === 'PUBLISHED') ?? versions[0])?.id ?? '';
}

export function PayrollSimulation({ ruleSets }: { ruleSets: readonly PayrollRuleSet[] }) {
  const t = useTranslations('payroll.simulation');
  const tp = useTranslations('payroll');
  const label = useLabel();
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const [versionId, setVersionId] = useState(() => defaultVersion(ruleSets));
  const [period, setPeriod] = useState(currentMonth());
  const [mode, setMode] = useState<'employee' | 'manual'>(
    can('employee.record:read_restricted') ? 'employee' : 'manual',
  );
  const [search, setSearch] = useState('');
  const [employmentId, setEmploymentId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [trace, setTrace] = useState(false);

  const version = useQuery({
    queryKey: payrollKeys.version(versionId),
    queryFn: () => payrollApi.version(versionId),
    enabled: !!versionId,
  });
  const employees = useQuery({
    queryKey: employeeKeys.list({ q: search, payroll: true }),
    queryFn: () => employeeApi.list({ q: search.trim() || undefined }),
    enabled: mode === 'employee',
  });
  const inputs = useMemo(
    () =>
      (version.data?.content.inputs ?? []).filter(
        (i) => mode === 'manual' || i.source === 'VARIABLE',
      ),
    [version.data, mode],
  );

  const run = useMutation({
    mutationFn: () => {
      const provided: Record<string, string | boolean | null> = {};
      for (const input of inputs) {
        const raw = values[input.code];
        if (raw === undefined || raw.trim() === '') continue;
        provided[input.code] = input.type === 'number' ? toDecimal(raw) : raw;
      }
      return payrollApi.simulate({
        versionId,
        period,
        ...(mode === 'employee' && employmentId ? { employmentId } : {}),
        inputs: provided,
        trace,
      });
    },
  });

  const versions = ruleSets.flatMap((s) => s.versions);
  const ready = !!versionId && !!period && (mode === 'manual' || !!employmentId);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">{t('intro')}</p>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="sim-version" label={t('version')}>
              <Select
                id="sim-version"
                value={versionId}
                onChange={(e) => setVersionId(e.target.value)}
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.versionNumber} — {tp(`status.${v.status}`)}
                    {v.status !== 'DRAFT' ? ` · ${tp(`validation.${v.validationStatus}`)}` : ''}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="sim-period" label={t('period')}>
              <Input
                id="sim-period"
                type="month"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
              />
            </Field>
            <Field id="sim-mode" label={t('mode')}>
              <Select
                id="sim-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as 'employee' | 'manual')}
              >
                {can('employee.record:read_restricted') && (
                  <option value="employee">{t('modeEmployee')}</option>
                )}
                <option value="manual">{t('modeManual')}</option>
              </Select>
            </Field>
          </div>

          {mode === 'employee' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="sim-search" label={t('searchEmployee')}>
                <Input
                  id="sim-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </Field>
              <Field id="sim-employee" label={t('employee')}>
                <Select
                  id="sim-employee"
                  value={employmentId}
                  onChange={(e) => setEmploymentId(e.target.value)}
                >
                  <option value="">{t('chooseEmployee')}</option>
                  {(employees.data?.data ?? [])
                    .filter((e) => e.employment)
                    .map((e) => (
                      <option key={e.id} value={e.employment!.id}>
                        {e.displayName} — {e.employment!.companyCode} {e.employment!.employeeNumber}
                      </option>
                    ))}
                </Select>
              </Field>
            </div>
          )}

          {inputs.length > 0 && (
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">
                {mode === 'manual' ? t('allInputs') : t('variables')}
              </legend>
              <div className="grid gap-3 sm:grid-cols-3">
                {inputs.map((input) => (
                  <Field
                    key={input.code}
                    id={`sim-in-${input.code}`}
                    label={label(input.label)}
                    hint={
                      input.default === undefined
                        ? t('required')
                        : t('defaultIs', { value: String(input.default) })
                    }
                  >
                    <Input
                      id={`sim-in-${input.code}`}
                      inputMode="decimal"
                      value={values[input.code] ?? ''}
                      onChange={(e) => setValues((v) => ({ ...v, [input.code]: e.target.value }))}
                    />
                  </Field>
                ))}
              </div>
            </fieldset>
          )}

          <div className="flex flex-wrap items-center gap-4">
            <Button disabled={!ready || run.isPending} onClick={() => run.mutate()}>
              <Calculator aria-hidden />
              {t('run')}
            </Button>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={trace} onChange={(e) => setTrace(e.target.checked)} />
              {t('trace')}
            </label>
          </div>
          {run.error && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(run.error)}
            </p>
          )}
        </CardContent>
      </Card>
      {run.data && <Payslip result={run.data} />}
    </div>
  );
}

/** Bulletin affiché (simulation ou résultat d'un calcul de paie) */
export type PayslipData = Pick<
  PayrollSimulationResult,
  'period' | 'currency' | 'lines' | 'skipped' | 'totals' | 'warnings'
> & { inactive?: string[] };

export function Payslip({ result, title }: { result: PayslipData; title?: string }) {
  const t = useTranslations('payroll.simulation');
  const { amount } = usePayrollFormat();
  const c = result.currency;
  return (
    <Card role="region" aria-label={title ?? t('result')}>
      <CardHeader>
        <CardTitle>
          {title ?? t('result')}{' '}
          <span className="text-sm font-normal text-muted-foreground">{result.period}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {result.warnings.map((w) => (
          <p
            key={w}
            role="note"
            className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning"
          >
            {t(`warnings.${w}`)}
          </p>
        ))}
        <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {(['GROSS', 'EMPLOYEE_CONTRIBUTIONS', 'TAXES', 'NET_PAY', 'EMPLOYER_COST'] as const).map(
            (key) => (
              <div
                key={key}
                className={`rounded-xl border p-3 ${key === 'NET_PAY' ? 'bg-primary-soft' : ''}`}
              >
                <dt className="text-xs text-muted-foreground">{t(`totals.${key}`)}</dt>
                <dd className="text-lg font-semibold tabular-nums">
                  {amount(result.totals[key], c)}
                </dd>
              </div>
            ),
          )}
        </dl>
        {SECTIONS.map((section) => {
          const lines = result.lines.filter((l) => section.kinds.includes(l.kind));
          if (!lines.length) return null;
          return (
            <section
              key={section.key}
              className="space-y-2"
              aria-label={t(`sections.${section.key}`)}
            >
              <h3 className="text-sm font-semibold">{t(`sections.${section.key}`)}</h3>
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t(`sections.${section.key}`)}</caption>
                  <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-start font-medium">
                        {t('line')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-end font-medium">
                        {t('base')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-end font-medium">
                        {t('rate')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-end font-medium">
                        {t('employeeAmount')}
                      </th>
                      {section.key === 'contributions' && (
                        <>
                          <th scope="col" className="px-3 py-2 text-end font-medium">
                            {t('employerRate')}
                          </th>
                          <th scope="col" className="px-3 py-2 text-end font-medium">
                            {t('employerAmount')}
                          </th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => (
                      <LineRow
                        key={line.code}
                        line={line}
                        currency={c}
                        contributions={section.key === 'contributions'}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
        {result.skipped.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t('skipped')} : {result.skipped.join(', ')}
          </p>
        )}
        {(result.inactive ?? []).length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t('inactive')} : {(result.inactive ?? []).join(', ')}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function LineRow({
  line,
  currency,
  contributions,
}: {
  line: PayrollLine;
  currency: string;
  contributions: boolean;
}) {
  const t = useTranslations('payroll.simulation');
  const tf = useTranslations('payroll.editor.fields');
  const label = useLabel();
  const { amount, rate } = usePayrollFormat();
  const span = contributions ? 6 : 4;
  return (
    <>
      <tr className="border-t align-top">
        <td className="px-3 py-2">
          <details>
            <summary className="cursor-pointer">
              {label(line.label)} <code className="text-xs text-muted-foreground">{line.code}</code>
            </summary>
            <div className="mt-2 space-y-1 text-xs">
              {line.explanation.steps.map((step, i) => (
                <div key={`${step.field}-${i}`}>
                  <span className="text-muted-foreground">{tf(step.field)} : </span>
                  <code className="break-all">{step.expression}</code> ={' '}
                  <strong>{String(step.value)}</strong>
                  {step.trace && step.trace.length > 1 && (
                    <ul className="ms-4 list-disc text-muted-foreground">
                      {step.trace.map((entry, j) => (
                        <li key={j}>
                          <code>{entry.expression}</code> = {String(entry.value)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
              {line.explanation.scale && (
                <div>
                  <span className="text-muted-foreground">{tf('scale')} : </span>
                  <code>{line.explanation.scale.code}</code> ({line.explanation.scale.input}) →{' '}
                  {line.explanation.scale.bracket
                    ? t('bracket', {
                        from: line.explanation.scale.bracket.from,
                        rate:
                          line.explanation.scale.bracket.rate ??
                          line.explanation.scale.bracket.value ??
                          '',
                        deduction: line.explanation.scale.bracket.deduction ?? '0',
                      })
                    : t('noBracket')}{' '}
                  = <strong>{line.explanation.scale.value}</strong>
                </div>
              )}
              {line.baseBeforeCeiling && (
                <div>
                  {t('ceilingApplied', { value: amount(line.baseBeforeCeiling, currency) })}
                </div>
              )}
              {line.legalReference && (
                <div className="text-muted-foreground">{line.legalReference}</div>
              )}
            </div>
          </details>
        </td>
        <td className="px-3 py-2 text-end tabular-nums">{amount(line.base)}</td>
        <td className="px-3 py-2 text-end tabular-nums">{rate(line.rateEmployee)}</td>
        <td className="px-3 py-2 text-end font-medium tabular-nums">
          {amount(line.employeeAmount)}
        </td>
        {contributions && (
          <>
            <td className="px-3 py-2 text-end tabular-nums">{rate(line.rateEmployer)}</td>
            <td className="px-3 py-2 text-end tabular-nums">{amount(line.employerAmount)}</td>
          </>
        )}
      </tr>
      {line.kind === 'BENEFIT' && (
        <tr>
          <td colSpan={span} className="px-3 pb-2 text-xs text-muted-foreground">
            <Badge>{t('benefitNote')}</Badge>
          </td>
        </tr>
      )}
    </>
  );
}
