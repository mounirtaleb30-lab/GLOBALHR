'use client';

import { type PlanningDay, weekStartOf } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, LogIn, LogOut } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form-controls';
import { useFormatDate, useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { formatMinutes, isoToday, shift, timeApi, timeKeys } from './api';
import { MyOvertimeCard } from './overtime';
import { AnomalyBadges, DayStatusBadge } from './shared';

/** Libellé d'un jour planifié : poste, plage, repos, congé */
export function PlannedLabel({ day }: { day: PlanningDay }) {
  const t = useTranslations('time');
  const label = useLabel();
  if (day.kind === 'NONE') return <span className="text-muted-foreground">—</span>;
  return (
    <span className="block">
      {day.kind === 'REST' ? (
        <span className="text-muted-foreground">{t('rest')}</span>
      ) : (
        <span className="tabular-nums">
          {day.shiftType && <strong className="me-1">{label(day.shiftType.labels)}</strong>}
          {day.start}–{day.end}
        </span>
      )}
      {day.leave > 0 && (
        <Badge tone="success" className="ms-1">
          {day.leave >= 1 ? t('leave') : t('halfLeave')}
        </Badge>
      )}
    </span>
  );
}

function TodayCard() {
  const t = useTranslations('time');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const today = useQuery({
    queryKey: timeKeys.today,
    queryFn: timeApi.today,
    refetchInterval: 60_000,
  });
  const punch = useMutation({
    mutationFn: (direction: 'IN' | 'OUT') => timeApi.punch(direction),
    onSuccess: (d) => {
      queryClient.setQueryData(timeKeys.today, d);
      toast.success(t(d.next === 'OUT' ? 'clockedIn' : 'clockedOut'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = today.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('me.today')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!d?.person && <p className="text-muted-foreground">{t('me.noRecord')}</p>}
        {d?.planned && (
          <p>
            {t('me.planned')} <PlannedLabel day={d.planned} />
          </p>
        )}
        {d && d.punches.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label={t('punches')}>
            {d.punches.map((p) => (
              <li key={p.id}>
                <Badge
                  tone={
                    p.status === 'CANCELLED'
                      ? 'neutral'
                      : p.direction === 'IN'
                        ? 'success'
                        : 'warning'
                  }
                >
                  <span className={p.status === 'CANCELLED' ? 'line-through' : ''}>
                    {t(`direction.${p.direction}`)} {p.localTime}
                  </span>
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {d?.captureMode === 'TIMESHEET' && (
          <p className="text-muted-foreground">{t('me.timesheetMode')}</p>
        )}
        {d?.webClocking ? (
          <Button disabled={punch.isPending} onClick={() => punch.mutate(d.next)}>
            {d.next === 'IN' ? <LogIn aria-hidden /> : <LogOut aria-hidden />}
            {t(d.next === 'IN' ? 'clockIn' : 'clockOut')}
          </Button>
        ) : (
          d?.person &&
          d.captureMode === 'PUNCH' && <p className="text-muted-foreground">{t('me.useClock')}</p>
        )}
      </CardContent>
    </Card>
  );
}

function MyWeekCard() {
  const t = useTranslations('time');
  const format = useFormatDate();
  const [monday, setMonday] = useState(weekStartOf(isoToday()));
  const plan = useQuery({
    queryKey: timeKeys.myPlanning(monday),
    queryFn: () => timeApi.myPlanning(monday, shift(monday, 6)),
  });
  const days = plan.data?.people[0]?.days ?? [];
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('me.week')}</CardTitle>
        <WeekNav monday={monday} onChange={setMonday} />
      </CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {days.map((d) => (
            <li key={d.date} className="flex justify-between gap-3 py-1.5">
              <span>{format.date(d.date)}</span>
              <PlannedLabel day={d} />
            </li>
          ))}
        </ul>
        {plan.data && days.length === 0 && (
          <p className="text-sm text-muted-foreground">{t('me.noRecord')}</p>
        )}
      </CardContent>
    </Card>
  );
}

export function WeekNav({ monday, onChange }: { monday: string; onChange: (m: string) => void }) {
  const t = useTranslations('time');
  const format = useFormatDate();
  return (
    <span className="flex items-center gap-1">
      <Button
        size="sm"
        variant="ghost"
        aria-label={t('previousWeek')}
        onClick={() => onChange(shift(monday, -7))}
      >
        <ChevronLeft aria-hidden className="rtl:rotate-180" />
      </Button>
      <span className="text-sm tabular-nums">{t('weekOf', { date: format.date(monday) })}</span>
      <Button
        size="sm"
        variant="ghost"
        aria-label={t('nextWeek')}
        onClick={() => onChange(shift(monday, 7))}
      >
        <ChevronRight aria-hidden className="rtl:rotate-180" />
      </Button>
    </span>
  );
}

function MyAttendanceCard() {
  const t = useTranslations('time');
  const format = useFormatDate();
  const from = shift(isoToday(), -30);
  const days = useQuery({
    queryKey: timeKeys.myAttendance(from),
    queryFn: () => timeApi.myAttendance(from, shift(isoToday(), -1)),
  });
  const rows = (days.data ?? []).filter((d) => d.status === 'ANOMALY' || d.status === 'RESOLVED');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('me.anomalies')}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t('me.noAnomaly')}</p>}
        <ul className="divide-y text-sm">
          {rows.map((d) => (
            <li key={d.date} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{format.date(d.date)}</span>
              <span className="flex flex-wrap items-center gap-1.5">
                <AnomalyBadges anomalies={d.anomalies} />
                <DayStatusBadge status={d.status} />
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Feuille de temps de la semaine (mode déclaratif) */
function TimesheetCard() {
  const t = useTranslations('time');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [monday, setMonday] = useState(weekStartOf(isoToday()));
  const sheet = useQuery({
    queryKey: timeKeys.myTimesheet(monday),
    queryFn: () => timeApi.myTimesheet(monday),
  });
  const [values, setValues] = useState<Record<string, string>>({});
  const [comment, setComment] = useState('');
  useEffect(() => {
    if (!sheet.data) return;
    setValues(
      Object.fromEntries(
        Object.keys(sheet.data.planned).map((d) => {
          const m = sheet.data.days[d];
          return [d, m === undefined ? '' : String(Math.round((m / 60) * 100) / 100)];
        }),
      ),
    );
    setComment(sheet.data.comment ?? '');
  }, [sheet.data]);
  const body = () => ({
    days: Object.fromEntries(
      Object.entries(values)
        .filter(([, v]) => v.trim() !== '')
        .map(([d, v]) => [d, Math.round(Number(v.replace(',', '.')) * 60)]),
    ),
    comment: comment.trim() || null,
  });
  const done = (s: Awaited<ReturnType<typeof timeApi.myTimesheet>>) =>
    queryClient.setQueryData(timeKeys.myTimesheet(monday), s);
  const save = useMutation({
    mutationFn: async (submit: boolean) => {
      const saved = await timeApi.saveTimesheet(monday, body());
      return submit ? timeApi.submitTimesheet(monday) : saved;
    },
    onSuccess: (s, submit) => {
      done(s);
      toast.success(t(submit ? 'timesheet.sent' : 'saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const s = sheet.data;
  const invalid = Object.values(values).some(
    (v) =>
      v.trim() !== '' && !(Number(v.replace(',', '.')) >= 0 && Number(v.replace(',', '.')) <= 24),
  );
  return (
    <Card className="lg:col-span-2">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('timesheet.title')}</CardTitle>
        <WeekNav monday={monday} onChange={setMonday} />
      </CardHeader>
      <CardContent className="space-y-3">
        {s && (
          <>
            <p className="text-sm">
              <Badge
                tone={
                  s.status === 'APPROVED'
                    ? 'success'
                    : s.status === 'REJECTED'
                      ? 'destructive'
                      : s.status === 'SUBMITTED'
                        ? 'warning'
                        : 'neutral'
                }
              >
                {t(`timesheetStatus.${s.status}`)}
              </Badge>
              {s.decisionComment && (
                <span className="ms-2 text-muted-foreground">{s.decisionComment}</span>
              )}
            </p>
            <div className="grid gap-2 sm:grid-cols-7">
              {Object.keys(s.planned).map((d) => (
                <Field
                  key={d}
                  id={`ts-${d}`}
                  label={format.date(d)}
                  hint={t('timesheet.planned', { hours: formatMinutes(s.planned[d] ?? 0) })}
                >
                  <Input
                    id={`ts-${d}`}
                    inputMode="decimal"
                    disabled={!s.canEdit}
                    value={values[d] ?? ''}
                    aria-label={t('timesheet.hoursOn', { date: format.date(d) })}
                    onChange={(e) => setValues({ ...values, [d]: e.target.value })}
                  />
                </Field>
              ))}
            </div>
            <Field id="ts-comment" label={t('timesheet.comment')}>
              <Textarea
                id="ts-comment"
                rows={2}
                maxLength={1000}
                disabled={!s.canEdit}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
            {s.canEdit && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={save.isPending || invalid}
                  onClick={() => save.mutate(false)}
                >
                  {t('timesheet.save')}
                </Button>
                <Button disabled={save.isPending || invalid} onClick={() => save.mutate(true)}>
                  {t('timesheet.submit')}
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Ma journée, ma semaine, mes anomalies et, en mode déclaratif, ma feuille de temps */
export function MePanel() {
  const today = useQuery({ queryKey: timeKeys.today, queryFn: timeApi.today });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <TodayCard />
      <MyWeekCard />
      <MyAttendanceCard />
      {today.data?.captureMode === 'TIMESHEET' && <TimesheetCard />}
      <MyOvertimeCard />
    </div>
  );
}
