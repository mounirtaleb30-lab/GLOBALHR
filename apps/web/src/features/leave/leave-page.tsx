'use client';

import { type EmployeeSummary, MANUAL_ENTRY_TYPES } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus, Settings } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { employeeApi, employeeKeys } from '@/features/employee/api';
import { PageHeader, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { leaveApi, leaveKeys, todayIso } from './api';
import { BalancesList, type EmploymentChoice, RequestDialog, RequestsList } from './requests';

/** Mois affiché : premier et dernier jour (UTC), au plus 31 jours */
function monthRange(year: number, month: number) {
  const from = new Date(Date.UTC(year, month, 1));
  const to = new Date(Date.UTC(year, month + 1, 0));
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(from), to: iso(to), days: to.getUTCDate() };
}

/** Portail du collaborateur : soldes, nouvelle demande, mes demandes */
function MyLeaveTab() {
  const t = useTranslations('leave');
  const errorMessage = useApiErrorMessage();
  const me = useQuery({ queryKey: leaveKeys.me, queryFn: leaveApi.me });
  const [open, setOpen] = useState(false);
  const employments: EmploymentChoice[] =
    me.data?.employments.map((e) => ({
      id: e.id,
      label: `${e.companyName} · ${e.employeeNumber}`,
    })) ?? [];
  if (me.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(me.error)}
      </p>
    );
  }
  if (me.data && !me.data.employee) {
    return <p className="text-sm">{t('noRecord')}</p>;
  }
  return (
    <div className="space-y-6">
      <Card role="region" aria-label={t('myBalances')}>
        <CardHeader>
          <CardTitle>{t('myBalances')}</CardTitle>
          <Button size="sm" disabled={employments.length === 0} onClick={() => setOpen(true)}>
            <Plus aria-hidden />
            {t('newRequest')}
          </Button>
        </CardHeader>
        <CardContent>
          {me.data && employments.length === 0 && (
            <p className="text-sm">{t('noActiveEmployment')}</p>
          )}
          {me.data && <BalancesList balances={me.data.balances} />}
        </CardContent>
      </Card>
      <RequestsList view="mine" />
      {open && <RequestDialog employments={employments} onClose={() => setOpen(false)} />}
    </div>
  );
}

/**
 * Calendrier d'équipe : une ligne par collaborateur, une colonne par jour du mois. Le type
 * d'absence n'est affiché qu'avec le droit de gestion (le serveur le masque sinon).
 */
function TeamCalendar() {
  const t = useTranslations('leave');
  const locale = useLocale();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const now = new Date();
  const [cursor, setCursor] = useState({ year: now.getUTCFullYear(), month: now.getUTCMonth() });
  const range = monthRange(cursor.year, cursor.month);
  const calendar = useQuery({
    queryKey: leaveKeys.calendar(range.from, range.to),
    queryFn: () => leaveApi.calendar(range.from, range.to),
  });
  const move = (delta: number) => {
    const d = new Date(Date.UTC(cursor.year, cursor.month + delta, 1));
    setCursor({ year: d.getUTCFullYear(), month: d.getUTCMonth() });
  };
  const title = new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(cursor.year, cursor.month, 1)));
  const days = Array.from({ length: range.days }, (_, i) => {
    const d = new Date(Date.UTC(cursor.year, cursor.month, i + 1));
    return {
      iso: d.toISOString().slice(0, 10),
      day: i + 1,
      weekend: [0, 6].includes(d.getUTCDay()),
    };
  });
  const today = todayIso();
  return (
    <Card role="region" aria-label={t('calendar')}>
      <CardHeader>
        <CardTitle>{t('calendar')}</CardTitle>
        <span className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            aria-label={t('previousMonth')}
            onClick={() => move(-1)}
          >
            <ChevronLeft aria-hidden className="rtl:rotate-180" />
          </Button>
          <span className="min-w-32 text-center text-sm font-medium capitalize" aria-live="polite">
            {title}
          </span>
          <Button variant="outline" size="sm" aria-label={t('nextMonth')} onClick={() => move(1)}>
            <ChevronRight aria-hidden className="rtl:rotate-180" />
          </Button>
        </span>
      </CardHeader>
      <CardContent className="space-y-2">
        {calendar.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(calendar.error)}
          </p>
        )}
        {calendar.data?.employees.length === 0 && <p className="text-sm">{t('calendarEmpty')}</p>}
        {calendar.data && calendar.data.employees.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <caption className="sr-only">{t('calendarCaption', { month: title })}</caption>
              <thead>
                <tr>
                  <th scope="col" className="sticky start-0 bg-card px-2 py-1 text-start">
                    {t('employee')}
                  </th>
                  {days.map((d) => (
                    <th
                      key={d.iso}
                      scope="col"
                      className={`w-6 px-0.5 py-1 text-center font-normal ${d.weekend ? 'text-muted-foreground/60' : ''} ${d.iso === today ? 'text-primary' : ''}`}
                    >
                      {d.day}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {calendar.data.employees.map((e) => {
                  const byDay = new Map<
                    string,
                    { quantity: number; pending: boolean; type: string }
                  >();
                  for (const a of e.absences) {
                    for (const d of a.days) {
                      byDay.set(d.date, {
                        quantity: d.quantity,
                        pending: a.status === 'PENDING_APPROVAL',
                        type: a.type ? label(a.type.labels, a.type.code) : t('absent'),
                      });
                    }
                  }
                  return (
                    <tr key={e.employmentId} className="border-t">
                      <th
                        scope="row"
                        className="sticky start-0 whitespace-nowrap bg-card px-2 py-1 text-start font-medium text-foreground"
                      >
                        {e.displayName}
                      </th>
                      {days.map((d) => {
                        const cell = byDay.get(d.iso);
                        const text = cell
                          ? `${cell.type} · ${cell.quantity === 0.5 ? t('halfDay') : t('fullDay')}${cell.pending ? ` · ${t('status.PENDING_APPROVAL')}` : ''}`
                          : undefined;
                        return (
                          <td
                            key={d.iso}
                            title={text}
                            className={`h-7 border-s p-0 ${d.weekend ? 'bg-muted/40' : ''}`}
                          >
                            {cell && (
                              <span
                                className={`block h-full ${cell.pending ? 'bg-warning/40' : 'bg-primary/60'} ${cell.quantity === 0.5 ? 'w-1/2' : 'w-full'}`}
                              >
                                <span className="sr-only">
                                  {d.iso} : {text}
                                </span>
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="flex flex-wrap gap-4 text-xs">
          <span className="flex items-center gap-1">
            <span aria-hidden className="inline-block size-3 rounded-sm bg-primary/60" />
            {t('status.APPROVED')}
          </span>
          <span className="flex items-center gap-1">
            <span aria-hidden className="inline-block size-3 rounded-sm bg-warning/40" />
            {t('status.PENDING_APPROVAL')}
          </span>
        </p>
      </CardContent>
    </Card>
  );
}

/** Recherche d'un collaborateur (dossiers du périmètre de l'utilisateur) */
function EmployeePicker({ id, onPick }: { id: string; onPick: (e: EmployeeSummary) => void }) {
  const t = useTranslations('leave');
  const errorMessage = useApiErrorMessage();
  const [q, setQ] = useState('');
  const search = useQuery({
    queryKey: employeeKeys.list({ q, picker: true }),
    queryFn: () => employeeApi.list({ q, status: 'ACTIVE' }),
    enabled: q.trim().length >= 2,
  });
  return (
    <div className="space-y-2">
      <Field id={id} label={t('searchEmployee')} hint={t('searchHint')}>
        <Input id={id} type="search" value={q} onChange={(e) => setQ(e.target.value)} />
      </Field>
      {search.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(search.error)}
        </p>
      )}
      {search.data && (
        <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
          {search.data.data.length === 0 && <li className="px-3 py-2 text-sm">{t('noMatch')}</li>}
          {search.data.data
            .filter((e) => e.employment)
            .map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-start text-sm hover:bg-muted"
                  onClick={() => onPick(e)}
                >
                  <span className="font-medium text-foreground">{e.displayName}</span>{' '}
                  <span className="text-xs">
                    {e.employment!.companyCode} · {e.employment!.employeeNumber}
                  </span>
                </button>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

/** Soldes d'un collaborateur et écriture manuelle (acquisition, report, régularisation) */
export interface BalancesTarget {
  employeeId: string;
  employmentId: string;
  displayName: string;
}

export function BalancesDialog({
  employee,
  onClose,
}: {
  employee: BalancesTarget;
  onClose: () => void;
}) {
  const t = useTranslations('leave');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const balances = useQuery({
    queryKey: leaveKeys.balances(employee.employeeId),
    queryFn: () => leaveApi.balances(employee.employeeId),
  });
  const types = useQuery({ queryKey: leaveKeys.types, queryFn: leaveApi.types });
  const tracked = types.data?.filter((x) => x.isActive && x.tracksBalance) ?? [];
  const today = todayIso();
  const [d, setD] = useState({
    leaveTypeId: '',
    year: Number(today.slice(0, 4)),
    entryType: 'ACCRUAL' as (typeof MANUAL_ENTRY_TYPES)[number],
    quantity: '',
    effectiveDate: today,
    comment: '',
  });
  const [invalid, setInvalid] = useState(false);
  const typeId = d.leaveTypeId || tracked[0]?.id || '';
  const adjust = useMutation({
    mutationFn: () =>
      leaveApi.adjust({
        employmentId: employee.employmentId,
        leaveTypeId: typeId,
        year: d.year,
        entryType: d.entryType,
        quantity: Number(d.quantity.replace(',', '.')),
        effectiveDate: d.effectiveDate,
        comment: d.comment.trim(),
      }),
    onSuccess: () => {
      toast.success(t('adjusted'));
      setD({ ...d, quantity: '', comment: '' });
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'leave'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-3xl"
        title={t('balancesOf', { name: employee.displayName })}
        closeLabel={tc('close')}
      >
        {balances.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(balances.error)}
          </p>
        )}
        {balances.data && (
          <BalancesList
            balances={balances.data.filter((b) => b.employmentId === employee.employmentId)}
          />
        )}
        <form
          noValidate
          aria-label={t('adjustTitle')}
          className="grid gap-3 rounded-md border p-4 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            const q = Number(d.quantity.replace(',', '.'));
            const ok =
              Boolean(typeId) &&
              Number.isFinite(q) &&
              q !== 0 &&
              Number.isInteger(q * 2) &&
              Math.abs(q) <= 366 &&
              Boolean(d.comment.trim()) &&
              Boolean(d.effectiveDate);
            setInvalid(!ok);
            if (ok) adjust.mutate();
          }}
        >
          <h3 className="text-sm font-semibold sm:col-span-3">{t('adjustTitle')}</h3>
          {tracked.length === 0 && <p className="text-sm sm:col-span-3">{t('noTrackedType')}</p>}
          <Field id="adj-type" label={t('type')}>
            <Select
              id="adj-type"
              value={typeId}
              onChange={(e) => setD({ ...d, leaveTypeId: e.target.value })}
            >
              {tracked.map((x) => (
                <option key={x.id} value={x.id}>
                  {label(x.labels, x.code)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="adj-entry" label={t('entryKind')}>
            <Select
              id="adj-entry"
              value={d.entryType}
              onChange={(e) =>
                setD({ ...d, entryType: e.target.value as (typeof MANUAL_ENTRY_TYPES)[number] })
              }
            >
              {MANUAL_ENTRY_TYPES.map((x) => (
                <option key={x} value={x}>
                  {t(`entryType.${x}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="adj-year" label={t('year')}>
            <Input
              id="adj-year"
              type="number"
              min={2000}
              max={2100}
              value={d.year}
              onChange={(e) => setD({ ...d, year: Number(e.target.value) })}
            />
          </Field>
          <Field id="adj-quantity" label={t('adjustQuantity')} hint={t('adjustQuantityHint')}>
            <Input
              id="adj-quantity"
              dir="ltr"
              inputMode="decimal"
              value={d.quantity}
              onChange={(e) => setD({ ...d, quantity: e.target.value })}
            />
          </Field>
          <Field id="adj-date" label={t('effectiveDate')}>
            <Input
              id="adj-date"
              type="date"
              value={d.effectiveDate}
              onChange={(e) => setD({ ...d, effectiveDate: e.target.value })}
            />
          </Field>
          <div className="sm:col-span-3">
            <Field id="adj-comment" label={t('comment')}>
              <Textarea
                id="adj-comment"
                maxLength={500}
                value={d.comment}
                onChange={(e) => setD({ ...d, comment: e.target.value })}
              />
            </Field>
          </div>
          {invalid && (
            <p role="alert" className="text-sm text-destructive sm:col-span-3">
              {tc('invalidValue')}
            </p>
          )}
          <div className="sm:col-span-3">
            <DialogFooter>
              <Button type="submit" disabled={adjust.isPending || tracked.length === 0}>
                {t('adjust')}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Gestion RH : saisie directe d'une absence et soldes d'un collaborateur */
function HrDesk() {
  const t = useTranslations('leave');
  const [picked, setPicked] = useState<EmployeeSummary | null>(null);
  const [mode, setMode] = useState<'request' | 'balances' | null>(null);
  return (
    <Card role="region" aria-label={t('hrDesk')}>
      <CardHeader>
        <CardTitle>{t('hrDesk')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs">{t('hrDeskIntro')}</p>
        <EmployeePicker id="lv-hr-search" onPick={setPicked} />
        {picked && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium text-foreground">{picked.displayName}</span>
            <Button size="sm" onClick={() => setMode('request')}>
              <Plus aria-hidden />
              {t('recordAbsence')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setMode('balances')}>
              {t('viewBalances')}
            </Button>
          </div>
        )}
      </CardContent>
      {picked && mode === 'request' && (
        <RequestDialog
          employments={[
            {
              id: picked.employment!.id,
              label: `${picked.displayName} · ${picked.employment!.employeeNumber}`,
            },
          ]}
          onClose={() => setMode(null)}
        />
      )}
      {picked && mode === 'balances' && (
        <BalancesDialog
          employee={{
            employeeId: picked.id,
            employmentId: picked.employment!.id,
            displayName: picked.displayName,
          }}
          onClose={() => setMode(null)}
        />
      )}
    </Card>
  );
}

export function LeavePage() {
  const t = useTranslations('leave');
  const can = useCan();
  const team = can('leave.request:read');
  const manage = can('leave.request:manage');
  const settings = can('leave.settings:manage');
  const mine = can('leave.request:create');
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          settings && (
            <Link href="/app/leave/settings" className={buttonVariants({ variant: 'outline' })}>
              <Settings aria-hidden />
              {t('settingsLink')}
            </Link>
          )
        }
      />
      {mine || team ? (
        <Tabs defaultValue={mine ? 'mine' : 'team'} className="space-y-6">
          <TabsList>
            {mine && <TabsTrigger value="mine">{t('tabs.mine')}</TabsTrigger>}
            {team && <TabsTrigger value="team">{t('tabs.team')}</TabsTrigger>}
          </TabsList>
          {mine && (
            <TabsContent value="mine">
              <MyLeaveTab />
            </TabsContent>
          )}
          {team && (
            <TabsContent value="team" className="space-y-6">
              {manage && <HrDesk />}
              <TeamCalendar />
              <RequestsList view="team" />
            </TabsContent>
          )}
        </Tabs>
      ) : (
        <p className="text-sm">{t('settingsOnly')}</p>
      )}
    </div>
  );
}
