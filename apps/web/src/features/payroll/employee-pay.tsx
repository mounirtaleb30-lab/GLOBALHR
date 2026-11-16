'use client';

import type { EmployeeDetail, EmploymentDto, PayProfile } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate } from '@/features/shared/ui';
import { useCan, useHasModule } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';
import { toDecimal, usePayrollFormat } from './format';
import { BankAccountsSection } from './bank-accounts';
import { PayItemsSection } from './pay-items';

/**
 * Éléments de paie sur la fiche (module « payroll ») : salaire de base (C3, chiffré),
 * personnes à charge, taux CIMR, datés par contrat. L'affichage est une lecture journalisée
 * qui exige une authentification récente : rien n'est chargé avant le clic.
 */
export function EmployeePayCard({ employee }: { employee: EmployeeDetail }) {
  const t = useTranslations('payroll.profile');
  const hasModule = useHasModule();
  if (!hasModule('payroll') || !employee.access.restricted) return null;
  const employments = employee.employments.filter((m) => m.status !== 'TERMINATED');
  if (!employments.length) return null;
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>
          {t('title')} <Badge tone="warning">C3</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {employments.map((employment) => (
          <EmploymentPay
            key={employment.id}
            employment={employment}
            showCompany={employments.length > 1}
          />
        ))}
      </CardContent>
    </Card>
  );
}

function EmploymentPay({
  employment,
  showCompany,
}: {
  employment: EmploymentDto;
  showCompany: boolean;
}) {
  const t = useTranslations('payroll.profile');
  const can = useCan();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const { date } = useFormatDate();
  const { amount, rate } = usePayrollFormat();
  const [shown, setShown] = useState(false);
  const [adding, setAdding] = useState(false);
  const key = payrollKeys.profiles(employment.id);
  const profiles = useQuery({
    queryKey: key,
    queryFn: () => payrollApi.profiles(employment.id),
    enabled: shown,
  });
  const manage = can('payroll.profile:manage');
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const latest = profiles.data?.[0];

  return (
    <div className="space-y-3">
      {showCompany && (
        <p className="text-sm font-medium">
          {employment.company.legalName} · {employment.employeeNumber}
        </p>
      )}
      {!shown ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" onClick={() => setShown(true)}>
            <Eye aria-hidden />
            {t('show')}
          </Button>
          <span className="text-xs text-muted-foreground">{t('showHint')}</span>
        </div>
      ) : (
        <>
          {profiles.error && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(profiles.error)}
            </p>
          )}
          {profiles.data && profiles.data.length === 0 && (
            <p className="text-sm text-muted-foreground">{t('empty')}</p>
          )}
          {profiles.data && profiles.data.length > 0 && (
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('title')}</caption>
                <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('period')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-end font-medium">
                      {t('baseSalary')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-end font-medium">
                      {t('dependents')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-end font-medium">
                      {t('pensionRate')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('reason')}
                    </th>
                    {manage && (
                      <th scope="col" className="px-3 py-2">
                        <span className="sr-only">{t('actions')}</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {profiles.data.map((p: PayProfile) => (
                    <tr key={p.id} className="border-t">
                      <td className="px-3 py-2">
                        {t('from', { date: date(p.validFrom) })}
                        {p.validTo ? ` → ${date(p.validTo)}` : ''}
                      </td>
                      <td className="px-3 py-2 text-end tabular-nums">
                        {amount(p.baseSalary, p.currency)}
                      </td>
                      <td className="px-3 py-2 text-end">{p.dependents}</td>
                      <td className="px-3 py-2 text-end">{rate(p.pensionRate)}</td>
                      <td className="px-3 py-2 text-muted-foreground">{p.reason ?? '—'}</td>
                      {manage && (
                        <td className="px-3 py-2 text-end">
                          {p.id === latest?.id && (
                            <ConfirmDialog
                              trigger={(open) => (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  aria-label={t('delete')}
                                  onClick={open}
                                >
                                  <Trash2 aria-hidden />
                                </Button>
                              )}
                              title={t('deleteTitle')}
                              description={t('deleteIntro')}
                              confirmLabel={t('delete')}
                              destructive
                              onConfirm={async () => {
                                try {
                                  await payrollApi.deleteProfile(employment.id, p.id);
                                  toast.success(t('deleted'));
                                  await refresh();
                                } catch (e) {
                                  toast.error(errorMessage(e));
                                  throw e;
                                }
                              }}
                            />
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {manage && profiles.data && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus aria-hidden />
              {t('add')}
            </Button>
          )}
          {profiles.data && <PayItemsSection employment={employment} />}
          {profiles.data && <BankAccountsSection employment={employment} />}
          {profiles.data && <CumulativesSection employment={employment} />}
        </>
      )}
      {adding && (
        <ProfileDialog
          employment={employment}
          previous={latest}
          onClose={() => setAdding(false)}
          onSaved={async () => {
            setAdding(false);
            toast.success(t('saved'));
            await refresh();
          }}
        />
      )}
    </div>
  );
}

function ProfileDialog({
  employment,
  previous,
  onClose,
  onSaved,
}: {
  employment: EmploymentDto;
  previous: PayProfile | undefined;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('payroll.profile');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [validFrom, setValidFrom] = useState(
    previous ? new Date().toISOString().slice(0, 10) : employment.hireDate,
  );
  const [salary, setSalary] = useState(previous?.baseSalary ?? '');
  // Vide : devise de la société du contrat (appliquée par le serveur)
  const [currency, setCurrency] = useState(previous?.currency ?? '');
  const [dependents, setDependents] = useState(String(previous?.dependents ?? 0));
  const [pension, setPension] = useState(
    previous ? String(Number(previous.pensionRate) * 100) : '0',
  );
  const [reason, setReason] = useState('');
  const pensionRate = (Number(toDecimal(pension)) / 100).toFixed(4);
  const valid =
    /^\d{1,12}(\.\d{1,2})?$/.test(toDecimal(salary)) &&
    Number(toDecimal(salary)) > 0 &&
    (currency === '' || /^[A-Z]{3}$/.test(currency)) &&
    /^\d{1,2}$/.test(dependents) &&
    Number.isFinite(Number(toDecimal(pension))) &&
    Number(pensionRate) >= 0 &&
    Number(pensionRate) <= 0.5;
  const save = useMutation({
    mutationFn: () =>
      payrollApi.createProfile(employment.id, {
        validFrom,
        baseSalary: toDecimal(salary),
        ...(currency ? { currency } : {}),
        dependents: Number(dependents),
        pensionRate,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: onSaved,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('add')} description={t('addIntro')} closeLabel={tc('close')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="pay-from" label={t('validFrom')}>
            <Input
              id="pay-from"
              type="date"
              value={validFrom}
              onChange={(e) => setValidFrom(e.target.value)}
            />
          </Field>
          <Field id="pay-salary" label={t('baseSalary')} hint={t('baseSalaryHint')}>
            <Input
              id="pay-salary"
              inputMode="decimal"
              value={salary}
              onChange={(e) => setSalary(e.target.value)}
            />
          </Field>
          <Field id="pay-currency" label={t('currency')} hint={t('currencyHint')}>
            <Input
              id="pay-currency"
              maxLength={3}
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            />
          </Field>
          <Field id="pay-dependents" label={t('dependents')}>
            <Input
              id="pay-dependents"
              type="number"
              min={0}
              max={30}
              value={dependents}
              onChange={(e) => setDependents(e.target.value)}
            />
          </Field>
          <Field id="pay-pension" label={t('pensionRatePercent')} hint={t('pensionHint')}>
            <Input
              id="pay-pension"
              inputMode="decimal"
              value={pension}
              onChange={(e) => setPension(e.target.value)}
            />
          </Field>
          <Field id="pay-reason" label={t('reason')}>
            <Input id="pay-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const CUMULATIVE_TOTALS = [
  'GROSS',
  'EMPLOYEE_CONTRIBUTIONS',
  'TAXES',
  'NET_PAY',
  'EMPLOYER_COST',
] as const;

/** Cumuls annuels (périodes clôturées) du contrat : lecture C3 journalisée */
function CumulativesSection({ employment }: { employment: EmploymentDto }) {
  const t = useTranslations('payroll.profile');
  const ts = useTranslations('payroll.simulation');
  const errorMessage = useApiErrorMessage();
  const { amount } = usePayrollFormat();
  const cumulatives = useQuery({
    queryKey: payrollKeys.cumulatives(employment.id),
    queryFn: () => payrollApi.cumulatives(employment.id),
  });
  return (
    <section aria-labelledby={`cumul-${employment.id}`} className="space-y-2">
      <h3 id={`cumul-${employment.id}`} className="text-sm font-semibold">
        {t('cumulatives')}
      </h3>
      {cumulatives.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(cumulatives.error)}
        </p>
      )}
      {cumulatives.data && cumulatives.data.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('cumulativesEmpty')}</p>
      )}
      {cumulatives.data && cumulatives.data.length > 0 && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('cumulatives')}</caption>
            <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('year')}
                </th>
                {CUMULATIVE_TOTALS.map((k) => (
                  <th key={k} scope="col" className="px-3 py-2 text-end font-medium">
                    {ts(`totals.${k}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cumulatives.data.map((c) => (
                <tr key={c.year} className="border-t">
                  <td className="px-3 py-2">
                    {c.year}{' '}
                    <span className="text-xs text-muted-foreground">
                      {t('periodsCount', { count: c.periods.length })}
                    </span>
                  </td>
                  {CUMULATIVE_TOTALS.map((k) => (
                    <td key={k} className="px-3 py-2 text-end tabular-nums">
                      {amount(c.totals[k] ?? '0')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
