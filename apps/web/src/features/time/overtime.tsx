'use client';

import {
  OVERTIME_CATEGORIES,
  type OvertimeCategory,
  type OvertimeCounter,
  type OvertimeMinutes,
  type OvertimeRequest,
  type OvertimeSettings,
  type OvertimeWeek,
  weekStartOf,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { CalendarClock, Download, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { NumberTicker } from '@/components/effects';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { leaveApi, leaveKeys } from '@/features/leave/api';
import { useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { cn } from '@/lib/utils';
import { formatMinutes, isoToday, shift, timeApi, timeKeys } from './api';

const STATUS_TONE = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'destructive',
  CANCELLED: 'neutral',
} as const;
const CATEGORY_COLOR: Record<OvertimeCategory, string> = {
  DAY: 'bg-[var(--color-brand)]',
  NIGHT: 'bg-[var(--color-brand-3)]',
  REST_DAY: 'bg-warning',
  REST_NIGHT: 'bg-destructive',
};
const thisYear = () => new Date().getUTCFullYear();
const hoursOf = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

function useRefresh() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: timeKeys.overtime });
}

/** Minutes par catégorie de majoration, en pastilles */
export function CategoryMinutes({ minutes }: { minutes: OvertimeMinutes }) {
  const t = useTranslations('time.overtime');
  const parts = OVERTIME_CATEGORIES.filter((c) => minutes[c] > 0);
  if (!parts.length) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {parts.map((c) => (
        <Badge key={c} tone={c.startsWith('REST') ? 'warning' : 'brand'}>
          <span aria-hidden className={cn('size-1.5 rounded-full', CATEGORY_COLOR[c])} />
          {t(`category.${c}`)} · {formatMinutes(minutes[c])}
        </Badge>
      ))}
    </span>
  );
}

function WeekStatus({ week }: { week: OvertimeWeek }) {
  const t = useTranslations('time.overtime');
  if (week.status === 'PENDING' && !week.complete)
    return <Badge tone="neutral">{t('inProgress')}</Badge>;
  return (
    <span className="flex flex-wrap gap-1">
      <Badge tone={STATUS_TONE[week.status]}>{t(`weekStatus.${week.status}`)}</Badge>
      {week.autoApproved && <Badge tone="brand">{t('auto')}</Badge>}
      {week.compensation && <Badge tone="neutral">{t(`compensation.${week.compensation}`)}</Badge>}
      {week.transferredPeriod && (
        <Badge tone="success">{t('transferred', { period: week.transferredPeriod })}</Badge>
      )}
    </span>
  );
}

function Alerts({ week }: { week: OvertimeWeek }) {
  const t = useTranslations('time.overtime');
  const format = useFormatDate();
  if (!week.alerts.length) return null;
  return (
    <ul className="space-y-1 text-xs text-destructive">
      {week.alerts.map((a) => (
        <li key={`${a.code}-${a.date}`}>
          {t(`alert.${a.code}`, { date: format.date(a.date), duration: formatMinutes(a.minutes) })}
        </li>
      ))}
    </ul>
  );
}

// ---- Décision sur une semaine -----------------------------------------------------------
function DecideWeekDialog({ week, onClose }: { week: OvertimeWeek; onClose: () => void }) {
  const t = useTranslations('time.overtime');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const settings = useQuery({
    queryKey: timeKeys.overtimeSettings,
    queryFn: timeApi.overtimeSettings,
    retry: false,
  });
  const [hours, setHours] = useState<Record<OvertimeCategory, string>>(
    Object.fromEntries(
      OVERTIME_CATEGORIES.map((c) => [c, String(hoursOf(week.detected[c]))]),
    ) as Record<OvertimeCategory, string>,
  );
  const [compensation, setCompensation] = useState<'PAY' | 'REST' | ''>('');
  const [comment, setComment] = useState('');
  const approved = Object.fromEntries(
    OVERTIME_CATEGORIES.map((c) => [c, Math.round(Number(hours[c] || 0) * 60)]),
  ) as Record<OvertimeCategory, number>;
  const tooHigh = OVERTIME_CATEGORIES.some((c) => approved[c] > week.detected[c]);
  const decide = useMutation({
    mutationFn: (decision: 'APPROVE' | 'REJECT') =>
      timeApi.decideWeek(week.id, {
        decision,
        comment: comment.trim() || null,
        ...(decision === 'APPROVE' && {
          approved,
          ...(compensation && { compensation }),
        }),
      }),
    onSuccess: () => {
      refresh();
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={t('decideTitle', {
          name: week.person.displayName,
          date: format.date(week.weekStart),
        })}
        description={t('decideIntro')}
        closeLabel={tc('close')}
      >
        <table className="w-full text-sm">
          <caption className="sr-only">{t('days')}</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 text-start font-medium">{t('day')}</th>
              <th className="py-1 text-end font-medium">{t('worked')}</th>
              <th className="py-1 text-end font-medium">{t('overtimeShort')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {week.days.map((d) => {
              const ot = OVERTIME_CATEGORIES.reduce((a, c) => a + d.overtime[c], 0);
              return (
                <tr key={d.date}>
                  <td className="py-1.5">{format.date(d.date)}</td>
                  <td className="py-1.5 text-end tabular-nums">{formatMinutes(d.workedMinutes)}</td>
                  <td className={cn('py-1.5 text-end tabular-nums', ot > 0 && 'font-medium')}>
                    {ot > 0 ? formatMinutes(ot) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Alerts week={week} />
        {week.authorizedMinutes > 0 && (
          <p className="text-sm text-muted-foreground">
            {t('authorized', { duration: formatMinutes(week.authorizedMinutes) })}
          </p>
        )}
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-medium">{t('retained')}</legend>
          {OVERTIME_CATEGORIES.map((c) => (
            <Field
              key={c}
              id={`ow-${c}`}
              label={t('hoursOf', { category: t(`category.${c}`) })}
              hint={t('detectedHint', { duration: formatMinutes(week.detected[c]) })}
            >
              <Input
                id={`ow-${c}`}
                type="number"
                min={0}
                step={0.25}
                max={hoursOf(week.detected[c])}
                disabled={week.detected[c] === 0}
                value={hours[c]}
                onChange={(e) => setHours({ ...hours, [c]: e.target.value })}
              />
            </Field>
          ))}
        </fieldset>
        {tooHigh && (
          <p role="alert" className="text-sm text-destructive">
            {t('tooHigh')}
          </p>
        )}
        <Field id="ow-comp" label={t('compensationLabel')}>
          <Select
            id="ow-comp"
            value={compensation}
            onChange={(e) => setCompensation(e.target.value as 'PAY' | 'REST' | '')}
          >
            <option value="">
              {t('compensationDefault', {
                value: settings.data ? t(`compensation.${settings.data.defaultCompensation}`) : '…',
              })}
            </option>
            <option value="PAY">{t('compensation.PAY')}</option>
            <option value="REST">{t('compensation.REST')}</option>
          </Select>
        </Field>
        <Field id="ow-comment" label={t('comment')} hint={t('commentHint')}>
          <Textarea
            id="ow-comment"
            rows={2}
            maxLength={1000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={decide.isPending || !comment.trim()}
            onClick={() => decide.mutate('REJECT')}
          >
            {t('reject')}
          </Button>
          <Button disabled={decide.isPending || tooHigh} onClick={() => decide.mutate('APPROVE')}>
            {t('approve')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---- Demandes préalables ---------------------------------------------------------------------
function RequestDialog({ forTeam, onClose }: { forTeam: boolean; onClose: () => void }) {
  const t = useTranslations('time.overtime');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const monday = weekStartOf(isoToday());
  const people = useQuery({
    queryKey: timeKeys.planning(monday),
    queryFn: () => timeApi.planning(monday, shift(monday, 6)),
    enabled: forTeam,
  });
  const [employmentId, setEmploymentId] = useState('');
  const [date, setDate] = useState(isoToday());
  const [hours, setHours] = useState('1');
  const [reason, setReason] = useState('');
  const minutes = Math.round(Number(hours || 0) * 60);
  const save = useMutation({
    mutationFn: () =>
      timeApi.createOvertimeRequest({
        ...(forTeam && { employmentId }),
        date,
        minutes,
        reason: reason.trim(),
      }),
    onSuccess: (r) => {
      refresh();
      toast.success(r.status === 'APPROVED' ? t('authorizedSaved') : t('requestSent'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={forTeam ? t('authorizeTitle') : t('requestTitle')}
        description={forTeam ? t('authorizeIntro') : t('requestIntro')}
        closeLabel={tc('close')}
      >
        {forTeam && (
          <Field id="or-person" label={t('person')}>
            <Select
              id="or-person"
              value={employmentId}
              onChange={(e) => setEmploymentId(e.target.value)}
            >
              <option value="">{t('choose')}</option>
              {(people.data?.people ?? []).map((p) => (
                <option key={p.person.employmentId} value={p.person.employmentId}>
                  {p.person.displayName}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="or-date" label={t('date')}>
            <Input
              id="or-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field id="or-hours" label={t('hours')}>
            <Input
              id="or-hours"
              type="number"
              min={0.25}
              max={12}
              step={0.25}
              value={hours}
              onChange={(e) => setHours(e.target.value)}
            />
          </Field>
        </div>
        <Field id="or-reason" label={t('reason')}>
          <Textarea
            id="or-reason"
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={
              save.isPending ||
              reason.trim().length < 3 ||
              minutes < 15 ||
              minutes > 720 ||
              (forTeam && !employmentId)
            }
            onClick={() => save.mutate()}
          >
            {forTeam ? t('authorize') : t('send')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DecideRequestDialog({
  request,
  onClose,
}: {
  request: OvertimeRequest;
  onClose: () => void;
}) {
  const t = useTranslations('time.overtime');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const [comment, setComment] = useState('');
  const decide = useMutation({
    mutationFn: (decision: 'APPROVE' | 'REJECT') =>
      timeApi.decideOvertimeRequest(request.id, { decision, comment: comment.trim() || null }),
    onSuccess: () => {
      refresh();
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('requestDecideTitle', {
          name: request.person.displayName,
          date: format.date(request.date),
        })}
        closeLabel={tc('close')}
      >
        <p className="text-sm">
          {formatMinutes(request.minutes)} · {request.reason}
        </p>
        <Field id="rd-comment" label={t('comment')} hint={t('commentHint')}>
          <Textarea
            id="rd-comment"
            rows={2}
            maxLength={1000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={decide.isPending || !comment.trim()}
            onClick={() => decide.mutate('REJECT')}
          >
            {t('reject')}
          </Button>
          <Button disabled={decide.isPending} onClick={() => decide.mutate('APPROVE')}>
            {t('authorize')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RequestList({
  requests,
  showPerson,
}: {
  requests: OvertimeRequest[];
  showPerson: boolean;
}) {
  const t = useTranslations('time.overtime');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const [open, setOpen] = useState<OvertimeRequest | null>(null);
  const cancel = useMutation({
    mutationFn: (id: string) => timeApi.cancelOvertimeRequest(id),
    onSuccess: () => {
      refresh();
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!requests.length) return <p className="text-sm text-muted-foreground">{t('noRequest')}</p>;
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card">
        {requests.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <span className="min-w-0">
              {showPerson && <span className="block font-medium">{r.person.displayName}</span>}
              <span className="block text-sm">
                {format.date(r.date)} · {formatMinutes(r.minutes)}
              </span>
              <span className="block truncate text-xs text-muted-foreground">{r.reason}</span>
              {r.decisionComment && (
                <span className="block text-xs text-muted-foreground">{r.decisionComment}</span>
              )}
            </span>
            <span className="flex items-center gap-2">
              <Badge tone={STATUS_TONE[r.status]}>{t(`requestStatus.${r.status}`)}</Badge>
              {r.canDecide && (
                <Button size="sm" onClick={() => setOpen(r)}>
                  {t('review')}
                </Button>
              )}
              {r.canCancel && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate(r.id)}
                >
                  {t('cancelRequest')}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {open && <DecideRequestDialog request={open} onClose={() => setOpen(null)} />}
    </>
  );
}

// ---- Onglet « Heures supplémentaires » (managers, RH, paie) ----------------------------------
function ToValidate() {
  const t = useTranslations('time.overtime');
  const format = useFormatDate();
  const weeks = useQuery({
    queryKey: timeKeys.overtimeWeeks({ status: 'PENDING' }),
    queryFn: () => timeApi.overtimeWeeks({ status: 'PENDING' }),
  });
  const [open, setOpen] = useState<OvertimeWeek | null>(null);
  const rows = (weeks.data ?? []).filter((w) => w.complete && w.detectedTotal > 0);
  return (
    <div className="space-y-3">
      {weeks.data && rows.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('nonePending')}</p>
      )}
      <ul className="divide-y rounded-xl border bg-card">
        {rows.map((w) => (
          <li key={w.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
            <span className="min-w-0 space-y-1">
              <span className="block font-medium">{w.person.displayName}</span>
              <span className="block text-xs text-muted-foreground">
                {t('weekOf', { date: format.date(w.weekStart) })} ·{' '}
                {t('detectedTotal', { duration: formatMinutes(w.detectedTotal) })}
                {w.authorizedMinutes > 0 &&
                  ` · ${t('authorized', { duration: formatMinutes(w.authorizedMinutes) })}`}
              </span>
              <CategoryMinutes minutes={w.detected} />
              <Alerts week={w} />
            </span>
            {w.canDecide && (
              <Button size="sm" onClick={() => setOpen(w)}>
                {t('review')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {open && <DecideWeekDialog week={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Requests() {
  const t = useTranslations('time.overtime');
  const can = useCan();
  const [status, setStatus] = useState('PENDING');
  const [open, setOpen] = useState(false);
  const requests = useQuery({
    queryKey: timeKeys.overtimeRequests(status),
    queryFn: () => timeApi.overtimeRequests(status || undefined),
  });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field id="rq-status" label={t('status')}>
          <Select id="rq-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t('all')}</option>
            {(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`requestStatus.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        {can('time.overtime:manage') && (
          <Button onClick={() => setOpen(true)}>
            <Plus aria-hidden />
            {t('authorizeTitle')}
          </Button>
        )}
      </div>
      <RequestList requests={requests.data ?? []} showPerson />
      {open && <RequestDialog forTeam onClose={() => setOpen(false)} />}
    </div>
  );
}

function History() {
  const t = useTranslations('time.overtime');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState(shift(isoToday(), -90));
  const weeks = useQuery({
    queryKey: timeKeys.overtimeWeeks({ status, from }),
    queryFn: () => timeApi.overtimeWeeks({ ...(status && { status }), from }),
  });
  const reopen = useMutation({
    mutationFn: (id: string) => timeApi.reopenWeek(id),
    onSuccess: () => {
      refresh();
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const columns: ColumnDef<OvertimeWeek, unknown>[] = [
    { header: t('person'), cell: ({ row }) => row.original.person.displayName },
    { header: t('week'), cell: ({ row }) => format.date(row.original.weekStart) },
    {
      header: t('detected'),
      cell: ({ row }) => <CategoryMinutes minutes={row.original.detected} />,
    },
    {
      header: t('retainedShort'),
      cell: ({ row }) => (row.original.approved ? formatMinutes(row.original.approvedTotal) : '—'),
    },
    { header: t('status'), cell: ({ row }) => <WeekStatus week={row.original} /> },
    {
      id: 'actions',
      header: () => <span className="sr-only">{t('actions')}</span>,
      cell: ({ row }) =>
        row.original.canReopen ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={reopen.isPending}
            onClick={() => reopen.mutate(row.original.id)}
          >
            {t('reopen')}
          </Button>
        ) : null,
    },
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field id="oh-status" label={t('status')}>
          <Select id="oh-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t('all')}</option>
            {(['PENDING', 'APPROVED', 'REJECTED'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`weekStatus.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="oh-from" label={t('since')}>
          <Input id="oh-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
      </div>
      <DataTable
        caption={t('history')}
        columns={columns}
        data={weeks.data ?? []}
        loading={weeks.isLoading}
        loadingLabel={tc('loading')}
        emptyLabel={t('noWeek')}
      />
    </div>
  );
}

function CapBar({ counter }: { counter: OvertimeCounter }) {
  if (counter.capPercent === null) return <span className="text-muted-foreground">—</span>;
  const tone =
    counter.capLevel === 'EXCEEDED'
      ? 'bg-destructive'
      : counter.capLevel === 'WARNING'
        ? 'bg-warning'
        : 'bg-[var(--color-brand)]';
  return (
    <span className="flex min-w-28 items-center gap-2">
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <span
          className={cn('block h-full rounded-full', tone)}
          style={{ width: `${Math.min(100, counter.capPercent)}%` }}
        />
      </span>
      <span className="text-xs tabular-nums">{counter.capPercent} %</span>
    </span>
  );
}

function Dashboard() {
  const t = useTranslations('time.overtime');
  const tc = useTranslations('common');
  const [year, setYear] = useState(thisYear());
  const board = useQuery({
    queryKey: timeKeys.overtimeDashboard(year),
    queryFn: () => timeApi.overtimeDashboard(year),
  });
  const d = board.data;
  const max = Math.max(
    1,
    ...(d?.months ?? []).map(
      (m) => OVERTIME_CATEGORIES.reduce((a, c) => a + m.approved[c], 0) + m.pendingMinutes,
    ),
  );
  const exportCsv = () => {
    if (!d) return;
    const head = [
      t('person'),
      t('number'),
      ...OVERTIME_CATEGORIES.map((c) => t(`category.${c}`)),
      t('approvedHours'),
      t('pendingHours'),
      t('weightedHours'),
      t('restDays'),
      t('capUse'),
    ];
    const lines = d.rows.map((r) => [
      r.person.displayName,
      r.person.employeeNumber,
      ...OVERTIME_CATEGORIES.map((c) => String(hoursOf(r.approved[c]))),
      String(hoursOf(r.approvedTotal)),
      String(hoursOf(r.pendingMinutes)),
      String(r.weightedHours),
      String(r.restDays),
      r.capPercent === null ? '' : String(r.capPercent),
    ]);
    const csv = [head, ...lines]
      .map((l) => l.map((v) => `"${v.replaceAll('"', '""')}"`).join(';'))
      .join('\r\n');
    saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `heures-sup-${year}.csv`);
  };
  const columns: ColumnDef<OvertimeCounter, unknown>[] = [
    { header: t('person'), cell: ({ row }) => row.original.person.displayName },
    {
      header: t('approvedHours'),
      cell: ({ row }) => <CategoryMinutes minutes={row.original.approved} />,
    },
    {
      header: t('pendingHours'),
      cell: ({ row }) =>
        row.original.pendingMinutes ? formatMinutes(row.original.pendingMinutes) : '—',
    },
    {
      header: t('compensationLabel'),
      cell: ({ row }) => (
        <span className="text-xs">
          {t('paidShort', { duration: formatMinutes(row.original.paidMinutes) })}
          {row.original.restDays > 0 && ` · ${t('restShort', { days: row.original.restDays })}`}
        </span>
      ),
    },
    { header: t('capUse'), cell: ({ row }) => <CapBar counter={row.original} /> },
    {
      header: t('alerts'),
      cell: ({ row }) =>
        row.original.alerts ? <Badge tone="destructive">{row.original.alerts}</Badge> : '—',
    },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field id="od-year" label={t('year')}>
          <Select id="od-year" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[thisYear() - 2, thisYear() - 1, thisYear()].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        </Field>
        <Button variant="outline" disabled={!d?.rows.length} onClick={exportCsv}>
          <Download aria-hidden />
          {t('export')}
        </Button>
      </div>
      {d && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: t('approvedHours'), value: hoursOf(d.totals.approvedMinutes), decimals: 2 },
            { label: t('pendingHours'), value: hoursOf(d.totals.pendingMinutes), decimals: 2 },
            { label: t('weightedHours'), value: d.totals.weightedHours, decimals: 2 },
            { label: t('restDays'), value: d.totals.restDays, decimals: 1 },
          ].map((k) => (
            <Card key={k.label}>
              <CardContent className="space-y-1 pt-5">
                <p className="text-xs text-muted-foreground">{k.label}</p>
                <NumberTicker
                  value={k.value}
                  decimals={k.decimals}
                  className="text-2xl font-semibold"
                />
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {d && (d.totals.overCap > 0 || d.totals.nearCap > 0) && (
        <p role="status" className="text-sm text-warning">
          {t('capSummary', {
            over: d.totals.overCap,
            near: d.totals.nearCap,
            cap: d.capMinutes ? formatMinutes(d.capMinutes) : '—',
          })}
        </p>
      )}
      {d && (
        <Card>
          <CardHeader>
            <CardTitle>{t('byMonth')}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex h-40 items-end gap-1.5" aria-label={t('byMonth')}>
              {d.months.map((m) => {
                const total = OVERTIME_CATEGORIES.reduce((a, c) => a + m.approved[c], 0);
                return (
                  <li
                    key={m.period}
                    className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                    title={`${m.period} : ${formatMinutes(total)} (+ ${formatMinutes(m.pendingMinutes)})`}
                  >
                    <span className="flex w-full flex-col-reverse overflow-hidden rounded-t-md">
                      {OVERTIME_CATEGORIES.map((c) => (
                        <span
                          key={c}
                          className={CATEGORY_COLOR[c]}
                          style={{ height: `${(m.approved[c] / max) * 128}px` }}
                        />
                      ))}
                      <span
                        className="bg-muted"
                        style={{ height: `${(m.pendingMinutes / max) * 128}px` }}
                      />
                    </span>
                    <span className="text-[10px] tabular-nums text-muted-foreground">
                      {m.period.slice(5)}
                    </span>
                    <span className="sr-only">
                      {m.period} : {formatMinutes(total)}
                    </span>
                  </li>
                );
              })}
            </ul>
            <ul className="mt-3 flex flex-wrap gap-3 text-xs text-muted-foreground">
              {OVERTIME_CATEGORIES.map((c) => (
                <li key={c} className="flex items-center gap-1.5">
                  <span aria-hidden className={cn('size-2 rounded-full', CATEGORY_COLOR[c])} />
                  {t(`category.${c}`)}
                </li>
              ))}
              <li className="flex items-center gap-1.5">
                <span aria-hidden className="size-2 rounded-full bg-muted" />
                {t('pendingHours')}
              </li>
            </ul>
          </CardContent>
        </Card>
      )}
      <DataTable
        caption={t('counters')}
        columns={columns}
        data={d?.rows ?? []}
        loading={board.isLoading}
        loadingLabel={tc('loading')}
        emptyLabel={t('noCounter')}
      />
    </div>
  );
}

export function OvertimePanel() {
  const t = useTranslations('time.overtime');
  const can = useCan();
  const manage = can('time.overtime:manage');
  return (
    <Tabs defaultValue={manage ? 'validate' : 'dashboard'}>
      <TabsList>
        {manage && <TabsTrigger value="validate">{t('tabs.validate')}</TabsTrigger>}
        <TabsTrigger value="requests">{t('tabs.requests')}</TabsTrigger>
        <TabsTrigger value="history">{t('tabs.history')}</TabsTrigger>
        <TabsTrigger value="dashboard">{t('tabs.dashboard')}</TabsTrigger>
      </TabsList>
      {manage && (
        <TabsContent value="validate" className="pt-4">
          <ToValidate />
        </TabsContent>
      )}
      <TabsContent value="requests" className="pt-4">
        <Requests />
      </TabsContent>
      <TabsContent value="history" className="pt-4">
        <History />
      </TabsContent>
      <TabsContent value="dashboard" className="pt-4">
        <Dashboard />
      </TabsContent>
    </Tabs>
  );
}

// ---- Espace personnel ------------------------------------------------------------------------
export function MyOvertimeCard() {
  const t = useTranslations('time.overtime');
  const format = useFormatDate();
  const year = thisYear();
  const mine = useQuery({
    queryKey: timeKeys.myOvertime(year),
    queryFn: () => timeApi.myOvertime(year),
  });
  const [open, setOpen] = useState(false);
  const data = mine.data;
  if (data && !data.counter) return null;
  const c = data?.counter;
  return (
    <Card className="lg:col-span-2">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <CalendarClock aria-hidden className="size-4 text-link" />
          {t('mine', { year })}
        </CardTitle>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          {t('requestTitle')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {c && (
          <dl className="grid gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">{t('approvedHours')}</dt>
              <dd className="font-semibold tabular-nums">{formatMinutes(c.approvedTotal)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('pendingHours')}</dt>
              <dd className="font-semibold tabular-nums">
                {formatMinutes(c.pendingMinutes + c.inProgressMinutes)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('restDays')}</dt>
              <dd className="font-semibold tabular-nums">
                {c.restDays}
                {c.restReserveMinutes > 0 &&
                  ` · ${t('reserve', { duration: formatMinutes(c.restReserveMinutes) })}`}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('capUse')}</dt>
              <dd>
                <CapBar counter={c} />
              </dd>
            </div>
          </dl>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="space-y-2">
            <h3 className="text-sm font-medium">{t('myWeeks')}</h3>
            {data && data.weeks.length === 0 && (
              <p className="text-sm text-muted-foreground">{t('noWeek')}</p>
            )}
            <ul className="divide-y text-sm">
              {(data?.weeks ?? []).slice(0, 8).map((w) => (
                <li key={w.id} className="space-y-1 py-2">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span>{t('weekOf', { date: format.date(w.weekStart) })}</span>
                    <WeekStatus week={w} />
                  </span>
                  <CategoryMinutes minutes={w.approved ?? w.detected} />
                  {w.decisionComment && (
                    <span className="block text-xs text-muted-foreground">{w.decisionComment}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-medium">{t('myRequests')}</h3>
            <RequestList requests={data?.requests ?? []} showPerson={false} />
          </section>
        </div>
      </CardContent>
      {open && <RequestDialog forTeam={false} onClose={() => setOpen(false)} />}
    </Card>
  );
}

// ---- Paramètres ----------------------------------------------------------------------------
const toHours = (m: number | null) => (m === null ? '' : String(hoursOf(m)));
const toMinutesOrNull = (h: string) => (h.trim() === '' ? null : Math.round(Number(h) * 60));

export function OvertimeSettingsCard() {
  const t = useTranslations('time.overtime');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: timeKeys.overtimeSettings,
    queryFn: timeApi.overtimeSettings,
  });
  const types = useQuery({ queryKey: leaveKeys.types, queryFn: leaveApi.types, retry: false });
  const [form, setForm] = useState<Record<string, string | boolean> | null>(null);
  const [categories, setCategories] = useState<OvertimeSettings['categories'] | null>(null);
  const s = settings.data;
  if (s && !form) {
    setForm({
      threshold: toHours(s.weeklyThresholdMinutes),
      nightStart: s.nightStart,
      nightEnd: s.nightEnd,
      auto: s.autoApproveAuthorized,
      compensation: s.defaultCompensation,
      restType: s.restLeaveType?.id ?? '',
      restDay: toHours(s.restMinutesPerDay),
      premium: s.restWithPremium,
      cap: toHours(s.annualCapMinutes),
      capPercent: String(s.capAlertPercent),
      maxDaily: toHours(s.maxDailyMinutes),
      maxWeekly: toHours(s.maxWeeklyMinutes),
      minRest: toHours(s.minRestMinutes),
    });
    setCategories(s.categories);
  }
  const save = useMutation({
    mutationFn: () =>
      timeApi.saveOvertimeSettings({
        weeklyThresholdMinutes: Math.round(Number(form!['threshold']) * 60),
        nightStart: form!['nightStart'],
        nightEnd: form!['nightEnd'],
        categories,
        autoApproveAuthorized: form!['auto'],
        defaultCompensation: form!['compensation'],
        restLeaveTypeId: form!['restType'] || null,
        restMinutesPerDay: Math.round(Number(form!['restDay']) * 60),
        restWithPremium: form!['premium'],
        annualCapMinutes: toMinutesOrNull(String(form!['cap'])),
        capAlertPercent: Number(form!['capPercent']),
        maxDailyMinutes: toMinutesOrNull(String(form!['maxDaily'])),
        maxWeeklyMinutes: toMinutesOrNull(String(form!['maxWeekly'])),
        minRestMinutes: toMinutesOrNull(String(form!['minRest'])),
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(timeKeys.overtimeSettings, saved);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!form || !categories) return null;
  const set = (key: string, value: string | boolean) => setForm({ ...form, [key]: value });
  const text = (key: string) => String(form[key] ?? '');
  const hoursField = (key: string, id: string, fieldLabel: string, hint?: string) => (
    <Field id={id} label={fieldLabel} {...(hint && { hint })}>
      <Input
        id={id}
        type="number"
        min={0}
        step={0.5}
        value={text(key)}
        onChange={(e) => set(key, e.target.value)}
      />
    </Field>
  );
  const recovery = (types.data ?? []).filter((x) => x.isActive && x.tracksBalance);
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>{t('settingsTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm text-muted-foreground">{t('settingsIntro')}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {hoursField('threshold', 'os-threshold', t('threshold'), t('thresholdHint'))}
          <Field id="os-night-start" label={t('nightStart')}>
            <Input
              id="os-night-start"
              type="time"
              value={text('nightStart')}
              onChange={(e) => set('nightStart', e.target.value)}
            />
          </Field>
          <Field id="os-night-end" label={t('nightEnd')}>
            <Input
              id="os-night-end"
              type="time"
              value={text('nightEnd')}
              onChange={(e) => set('nightEnd', e.target.value)}
            />
          </Field>
        </div>
        <table className="w-full text-sm">
          <caption className="mb-2 text-start text-sm font-medium">{t('ratesTitle')}</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 text-start font-medium">{t('categoryLabel')}</th>
              <th className="py-1 text-start font-medium">{t('rate')}</th>
              <th className="py-1 text-start font-medium">{t('variable')}</th>
            </tr>
          </thead>
          <tbody>
            {OVERTIME_CATEGORIES.map((c) => (
              <tr key={c}>
                <td className="py-1 pe-2">{t(`category.${c}`)}</td>
                <td className="py-1 pe-2">
                  <Input
                    aria-label={`${t('rate')} — ${t(`category.${c}`)}`}
                    type="number"
                    min={0}
                    max={300}
                    value={categories[c].ratePercent}
                    onChange={(e) =>
                      setCategories({
                        ...categories,
                        [c]: { ...categories[c], ratePercent: Number(e.target.value) },
                      })
                    }
                  />
                </td>
                <td className="py-1">
                  <Input
                    aria-label={`${t('variable')} — ${t(`category.${c}`)}`}
                    dir="ltr"
                    value={categories[c].variableCode}
                    onChange={(e) =>
                      setCategories({
                        ...categories,
                        [c]: { ...categories[c], variableCode: e.target.value.toUpperCase() },
                      })
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-muted-foreground">{t('variableHint')}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="os-comp" label={t('defaultCompensation')}>
            <Select
              id="os-comp"
              value={text('compensation')}
              onChange={(e) => set('compensation', e.target.value)}
            >
              <option value="PAY">{t('compensation.PAY')}</option>
              <option value="REST">{t('compensation.REST')}</option>
            </Select>
          </Field>
          <Field id="os-rest-type" label={t('restType')} hint={t('restTypeHint')}>
            <Select
              id="os-rest-type"
              value={text('restType')}
              onChange={(e) => set('restType', e.target.value)}
            >
              <option value="">{t('none')}</option>
              {recovery.map((x) => (
                <option key={x.id} value={x.id}>
                  {label(x.labels)}
                </option>
              ))}
            </Select>
          </Field>
          {hoursField('restDay', 'os-rest-day', t('restDay'))}
        </div>
        <div className="space-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form['premium'] === true}
              onChange={(e) => set('premium', e.target.checked)}
            />
            {t('restWithPremium')}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form['auto'] === true}
              onChange={(e) => set('auto', e.target.checked)}
            />
            {t('autoApprove')}
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {hoursField('cap', 'os-cap', t('cap'), t('emptyNone'))}
          <Field id="os-cap-percent" label={t('capPercent')}>
            <Input
              id="os-cap-percent"
              type="number"
              min={10}
              max={100}
              value={text('capPercent')}
              onChange={(e) => set('capPercent', e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {hoursField('maxDaily', 'os-max-daily', t('maxDaily'), t('emptyNone'))}
          {hoursField('maxWeekly', 'os-max-weekly', t('maxWeekly'), t('emptyNone'))}
          {hoursField('minRest', 'os-min-rest', t('minRest'), t('emptyNone'))}
        </div>
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          {tc('save')}
        </Button>
      </CardContent>
    </Card>
  );
}
