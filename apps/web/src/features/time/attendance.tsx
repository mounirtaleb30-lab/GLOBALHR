'use client';

import type { AttendanceDay, Timesheet } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useFormatDate } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { formatMinutes, isoToday, shift, timeApi, timeKeys } from './api';
import { PlannedLabel } from './me';
import { AnomalyBadges, DayStatusBadge } from './shared';

function DayDialog({ day, onClose }: { day: AttendanceDay; onClose: () => void }) {
  const t = useTranslations('time');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [time, setTime] = useState('08:30');
  const [direction, setDirection] = useState<'IN' | 'OUT'>('IN');
  const [reason, setReason] = useState('');
  const [addReason, setAddReason] = useState('');
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [resolution, setResolution] = useState<'JUSTIFIED' | 'ACCEPTED'>('JUSTIFIED');
  const [comment, setComment] = useState('');
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ['tenant', 'time', 'attendance'] });
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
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
        title={t('attendance.dayTitle', {
          name: day.person.displayName,
          date: format.date(day.date),
        })}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="max-h-[65vh] space-y-4 overflow-y-auto pe-1 text-sm">
          <p>
            {t('me.planned')} <PlannedLabel day={day.planned} /> ·{' '}
            {t('attendance.worked', {
              worked: formatMinutes(day.workedMinutes),
              planned: formatMinutes(day.plannedMinutes),
            })}
          </p>
          <p className="flex flex-wrap gap-1.5">
            <DayStatusBadge status={day.status} />
            <AnomalyBadges anomalies={day.anomalies} />
          </p>
          {day.resolution && (
            <p className="text-muted-foreground">
              {t(`resolution.${day.resolution.kind}`)} — {day.resolution.comment} (
              {day.resolution.by})
            </p>
          )}
          <section className="space-y-1.5">
            <h3 className="font-semibold">{t('punches')}</h3>
            {day.punches.length === 0 && (
              <p className="text-muted-foreground">{t('attendance.noPunch')}</p>
            )}
            <ul className="divide-y">
              {day.punches.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span
                    className={p.status === 'CANCELLED' ? 'text-muted-foreground line-through' : ''}
                  >
                    {t(`direction.${p.direction}`)} {p.localTime} · {t(`source.${p.source}`)}
                    {p.connector && ` (${p.connector.code})`}
                    {p.reason && ` — ${p.reason}`}
                  </span>
                  {p.cancelReason && (
                    <span className="text-xs text-muted-foreground">{p.cancelReason}</span>
                  )}
                  {day.canManage && p.status === 'VALID' && (
                    <Button size="sm" variant="ghost" onClick={() => setCancelId(p.id)}>
                      {t('attendance.cancelPunch')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {cancelId && (
              <div className="flex flex-wrap items-end gap-2">
                <Field id="cp-reason" label={t('attendance.cancelReason')} className="flex-1">
                  <Input
                    id="cp-reason"
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </Field>
                <Button
                  disabled={reason.trim().length < 3 || act.isPending}
                  onClick={() => act.mutate(() => timeApi.cancelPunch(cancelId, reason.trim()))}
                >
                  {t('attendance.confirmCancel')}
                </Button>
              </div>
            )}
          </section>
          {day.canManage && (
            <section className="space-y-2 border-t pt-3">
              <h3 className="font-semibold">{t('attendance.addPunch')}</h3>
              <div className="grid gap-2 sm:grid-cols-[8rem_8rem_1fr_auto] sm:items-end">
                <Field id="ap-time" label={t('attendance.time')}>
                  <Input
                    id="ap-time"
                    type="time"
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                  />
                </Field>
                <Field id="ap-direction" label={t('attendance.direction')}>
                  <Select
                    id="ap-direction"
                    value={direction}
                    onChange={(e) => setDirection(e.target.value as 'IN' | 'OUT')}
                  >
                    <option value="IN">{t('direction.IN')}</option>
                    <option value="OUT">{t('direction.OUT')}</option>
                  </Select>
                </Field>
                <Field id="ap-reason" label={t('attendance.reason')}>
                  <Input
                    id="ap-reason"
                    maxLength={500}
                    value={addReason}
                    onChange={(e) => setAddReason(e.target.value)}
                  />
                </Field>
                <Button
                  disabled={addReason.trim().length < 3 || act.isPending}
                  onClick={() =>
                    act.mutate(() =>
                      timeApi.addPunch({
                        employmentId: day.person.employmentId,
                        date: day.date,
                        time,
                        direction,
                        reason: addReason.trim(),
                      }),
                    )
                  }
                >
                  {t('add')}
                </Button>
              </div>
            </section>
          )}
          {day.canManage && day.status === 'ANOMALY' && (
            <section className="space-y-2 border-t pt-3">
              <h3 className="font-semibold">{t('attendance.resolve')}</h3>
              <div className="grid gap-2 sm:grid-cols-[12rem_1fr]">
                <Field id="rs-kind" label={t('attendance.resolution')}>
                  <Select
                    id="rs-kind"
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value as typeof resolution)}
                  >
                    <option value="JUSTIFIED">{t('resolution.JUSTIFIED')}</option>
                    <option value="ACCEPTED">{t('resolution.ACCEPTED')}</option>
                  </Select>
                </Field>
                <Field id="rs-comment" label={t('attendance.comment')}>
                  <Textarea
                    id="rs-comment"
                    rows={2}
                    maxLength={500}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                  />
                </Field>
              </div>
            </section>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('close')}
          </Button>
          {day.canManage && day.status === 'ANOMALY' && (
            <Button
              disabled={comment.trim().length < 3 || act.isPending}
              onClick={() =>
                act.mutate(() =>
                  timeApi.resolve(day.person.employmentId, day.date, {
                    resolution,
                    comment: comment.trim(),
                  }),
                )
              }
            >
              {t('attendance.resolve')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Présences calculées et anomalies du périmètre */
export function AttendancePanel() {
  const t = useTranslations('time');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [from, setFrom] = useState(shift(isoToday(), -14));
  const [to, setTo] = useState(shift(isoToday(), -1));
  const [onlyAnomalies, setOnlyAnomalies] = useState(true);
  const [open, setOpen] = useState<AttendanceDay | null>(null);
  const q = { from, to, onlyAnomalies };
  const days = useQuery({
    queryKey: timeKeys.attendance(q),
    queryFn: () => timeApi.attendance(q),
    enabled: from <= to,
  });
  const compute = useMutation({
    mutationFn: () => timeApi.compute(from, to),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'time', 'attendance'] });
      toast.success(t('attendance.computed', { count: r.employments }));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const columns: ColumnDef<AttendanceDay, unknown>[] = [
    { header: t('date'), cell: ({ row }) => format.date(row.original.date) },
    { header: t('person'), cell: ({ row }) => row.original.person.displayName },
    { header: t('planned'), cell: ({ row }) => <PlannedLabel day={row.original.planned} /> },
    {
      header: t('attendance.workedHeader'),
      cell: ({ row }) => (
        <span className="tabular-nums">{formatMinutes(row.original.workedMinutes)}</span>
      ),
    },
    {
      header: t('attendance.anomalies'),
      cell: ({ row }) => (
        <span className="flex flex-wrap gap-1">
          <AnomalyBadges anomalies={row.original.anomalies} />
        </span>
      ),
    },
    { header: tc('status'), cell: ({ row }) => <DayStatusBadge status={row.original.status} /> },
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field id="at-from" label={t('from')}>
          <Input id="at-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field id="at-to" label={t('to')}>
          <Input id="at-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={onlyAnomalies}
            onChange={(e) => setOnlyAnomalies(e.target.checked)}
          />
          {t('attendance.onlyAnomalies')}
        </label>
        {can('time.attendance:manage') && (
          <Button
            variant="outline"
            disabled={compute.isPending || from > to}
            onClick={() => compute.mutate()}
          >
            {t('attendance.compute')}
          </Button>
        )}
      </div>
      <DataTable
        columns={columns}
        data={days.data ?? []}
        loading={days.isLoading}
        loadingLabel={tc('loading')}
        emptyLabel={t('attendance.empty')}
        caption={t('attendance.caption')}
        onRowClick={(d) => setOpen(d)}
      />
      {open && <DayDialog day={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function DecideDialog({ sheet, onClose }: { sheet: Timesheet; onClose: () => void }) {
  const t = useTranslations('time');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const decide = useMutation({
    mutationFn: (decision: 'APPROVE' | 'REJECT') =>
      timeApi.decide(sheet.id!, { decision, comment: comment.trim() || null }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: timeKeys.pending });
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const total = Object.values(sheet.days).reduce((a, b) => a + b, 0);
  const planned = Object.values(sheet.planned).reduce((a, b) => a + b, 0);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('timesheet.decideTitle', {
          name: sheet.person.displayName,
          date: format.date(sheet.weekStart),
        })}
        closeLabel={tc('close')}
      >
        <ul className="divide-y text-sm">
          {Object.keys(sheet.planned).map((d) => (
            <li key={d} className="flex justify-between py-1.5">
              <span>{format.date(d)}</span>
              <span className="tabular-nums">
                {formatMinutes(sheet.days[d] ?? 0)} / {formatMinutes(sheet.planned[d] ?? 0)}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-sm font-medium">
          {t('timesheet.total', { worked: formatMinutes(total), planned: formatMinutes(planned) })}
        </p>
        {sheet.comment && <p className="text-sm text-muted-foreground">{sheet.comment}</p>}
        <Field id="dc-comment" label={t('timesheet.decisionComment')}>
          <Textarea
            id="dc-comment"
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
            {t('timesheet.reject')}
          </Button>
          <Button disabled={decide.isPending} onClick={() => decide.mutate('APPROVE')}>
            {t('timesheet.approve')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Feuilles de temps envoyées par les personnes de mon périmètre */
export function TimesheetsPanel() {
  const t = useTranslations('time');
  const format = useFormatDate();
  const pending = useQuery({ queryKey: timeKeys.pending, queryFn: timeApi.pending });
  const [open, setOpen] = useState<Timesheet | null>(null);
  return (
    <div className="space-y-3">
      {(pending.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('timesheet.nonePending')}</p>
      )}
      <ul className="divide-y rounded-xl border bg-card">
        {(pending.data ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <span>
              <span className="block font-medium">{s.person.displayName}</span>
              <span className="block text-xs text-muted-foreground">
                {t('weekOf', { date: format.date(s.weekStart) })} ·{' '}
                {formatMinutes(Object.values(s.days).reduce((a, b) => a + b, 0))}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <Badge tone="warning">{t('timesheetStatus.SUBMITTED')}</Badge>
              {s.canDecide && (
                <Button size="sm" onClick={() => setOpen(s)}>
                  {t('timesheet.review')}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {open && <DecideDialog sheet={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
