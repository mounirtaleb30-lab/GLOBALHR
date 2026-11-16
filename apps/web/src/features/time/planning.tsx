'use client';

import { type Planning, type PlanningDay, weekStartOf } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { cn } from '@/lib/utils';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { formatMinutes, isoToday, shift, timeApi, timeKeys } from './api';
import { PlannedLabel, WeekNav } from './me';

type Person = Planning['people'][number];

function DayDialog({
  person,
  day,
  onClose,
}: {
  person: Person;
  day: PlanningDay;
  onClose: () => void;
}) {
  const t = useTranslations('time');
  const tc = useTranslations('common');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const shifts = useQuery({ queryKey: timeKeys.shiftTypes, queryFn: timeApi.shiftTypes });
  const [kind, setKind] = useState<'WORK' | 'REST'>(day.kind === 'REST' ? 'REST' : 'WORK');
  const [shiftTypeId, setShiftTypeId] = useState(day.shiftType?.id ?? '');
  const [start, setStart] = useState(day.start ?? '08:30');
  const [end, setEnd] = useState(day.end ?? '17:30');
  const [pause, setPause] = useState(day.breakMinutes);
  const [note, setNote] = useState(day.note ?? '');
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['tenant', 'time', 'planning'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () =>
      timeApi.setDay(person.person.employmentId, {
        date: day.date,
        kind,
        ...(kind === 'WORK' &&
          (shiftTypeId ? { shiftTypeId } : { start, end, breakMinutes: pause })),
        note: note.trim() || null,
      }),
    onSuccess: () => {
      toast.success(t('saved'));
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const reset = useMutation({
    mutationFn: () => timeApi.resetDay(person.person.employmentId, day.date),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('planning.editTitle', {
          name: person.person.displayName,
          date: format.date(day.date),
        })}
        closeLabel={tc('close')}
      >
        <div className="space-y-4">
          <fieldset className="flex gap-4 text-sm">
            <legend className="sr-only">{t('planning.kind')}</legend>
            {(['WORK', 'REST'] as const).map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="day-kind"
                  checked={kind === k}
                  onChange={() => setKind(k)}
                />
                {t(k === 'WORK' ? 'work' : 'rest')}
              </label>
            ))}
          </fieldset>
          {kind === 'WORK' && (
            <>
              <Field id="pd-shift" label={t('planning.shiftType')}>
                <Select
                  id="pd-shift"
                  value={shiftTypeId}
                  onChange={(e) => setShiftTypeId(e.target.value)}
                >
                  <option value="">{t('planning.custom')}</option>
                  {(shifts.data ?? [])
                    .filter((s) => s.isActive)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {label(s.labels)} ({s.start}–{s.end})
                      </option>
                    ))}
                </Select>
              </Field>
              {!shiftTypeId && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field id="pd-start" label={t('start')}>
                    <Input
                      id="pd-start"
                      type="time"
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                    />
                  </Field>
                  <Field id="pd-end" label={t('end')}>
                    <Input
                      id="pd-end"
                      type="time"
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                    />
                  </Field>
                  <Field id="pd-break" label={t('breakMinutes')}>
                    <Input
                      id="pd-break"
                      type="number"
                      min={0}
                      max={480}
                      value={pause}
                      onChange={(e) => setPause(Number(e.target.value))}
                    />
                  </Field>
                </div>
              )}
            </>
          )}
          <Field id="pd-note" label={t('planning.note')}>
            <Input
              id="pd-note"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          {day.source === 'MANUAL' && (
            <Button variant="ghost" disabled={reset.isPending} onClick={() => reset.mutate()}>
              {t('planning.reset')}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={save.isPending || (kind === 'WORK' && !shiftTypeId && !(end > start))}
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AssignDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const t = useTranslations('time');
  const tc = useTranslations('common');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const schedules = useQuery({ queryKey: timeKeys.schedules, queryFn: timeApi.schedules });
  const history = useQuery({
    queryKey: timeKeys.assignments(person.person.employmentId),
    queryFn: () => timeApi.assignments(person.person.employmentId),
  });
  const [scheduleId, setScheduleId] = useState('');
  const [validFrom, setValidFrom] = useState(isoToday());
  const save = useMutation({
    mutationFn: () =>
      timeApi.assign({ employmentId: person.person.employmentId, scheduleId, validFrom }),
    onSuccess: (a) => {
      queryClient.setQueryData(timeKeys.assignments(person.person.employmentId), a);
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'time', 'planning'] });
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('planning.assignTitle', { name: person.person.displayName })}
        description={t('planning.assignIntro')}
        closeLabel={tc('close')}
      >
        <div className="space-y-4">
          <ul className="space-y-1 text-sm">
            {(history.data ?? []).map((a) => (
              <li key={a.id}>
                {label(a.schedule.labels)} · {format.date(a.validFrom)} →{' '}
                {a.validTo ? format.date(a.validTo) : t('planning.ongoing')}
              </li>
            ))}
          </ul>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="as-schedule" label={t('planning.schedule')}>
              <Select
                id="as-schedule"
                value={scheduleId}
                onChange={(e) => setScheduleId(e.target.value)}
              >
                <option value="">{t('choose')}</option>
                {(schedules.data ?? [])
                  .filter((s) => s.isActive)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {label(s.labels)} · {formatMinutes(s.weeklyMinutes)} ·{' '}
                      {t(`captureMode.${s.captureMode}`)}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field id="as-from" label={t('planning.validFrom')}>
              <Input
                id="as-from"
                type="date"
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
              />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!scheduleId || !validFrom || save.isPending}
            onClick={() => save.mutate()}
          >
            {t('planning.assign')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Planning d'équipe à la semaine : un clic sur un jour l'ajuste */
export function PlanningPanel() {
  const t = useTranslations('time');
  const format = useFormatDate();
  const can = useCan();
  const [monday, setMonday] = useState(weekStartOf(isoToday()));
  const planning = useQuery({
    queryKey: timeKeys.planning(monday),
    queryFn: () => timeApi.planning(monday, shift(monday, 6)),
  });
  const [edit, setEdit] = useState<{ person: Person; day: PlanningDay } | null>(null);
  const [assign, setAssign] = useState<Person | null>(null);
  const days = Array.from({ length: 7 }, (_, i) => shift(monday, i));
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <WeekNav monday={monday} onChange={setMonday} />
      </div>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[56rem] text-sm">
          <caption className="sr-only">{t('planning.caption')}</caption>
          <thead>
            <tr className="border-b">
              <th scope="col" className="p-2 text-start">
                {t('person')}
              </th>
              {days.map((d) => (
                <th key={d} scope="col" className="p-2 text-start font-medium">
                  {format.date(d)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(planning.data?.people ?? []).map((p) => (
              <tr key={p.person.employmentId} className="border-b align-top">
                <th scope="row" className="p-2 text-start font-normal">
                  <span className="block font-medium">{p.person.displayName}</span>
                  <span className="block text-xs text-muted-foreground">
                    {p.schedule ? p.schedule.code : t('planning.noSchedule')}
                  </span>
                  {p.canEdit && can('time.planning:manage') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="mt-1 h-7 px-2"
                      onClick={() => setAssign(p)}
                    >
                      {t('planning.assign')}
                    </Button>
                  )}
                </th>
                {p.days.map((d) => (
                  <td key={d.date} className="p-1">
                    <button
                      type="button"
                      disabled={!p.canEdit || d.kind === 'NONE'}
                      aria-label={t('planning.cell', {
                        name: p.person.displayName,
                        date: format.date(d.date),
                      })}
                      onClick={() => setEdit({ person: p, day: d })}
                      className={cn(
                        'w-full rounded-md border p-1.5 text-start text-xs enabled:hover:bg-muted',
                        d.source === 'MANUAL' && 'border-primary/40 bg-primary/5',
                        d.kind === 'REST' && 'bg-muted/40',
                      )}
                    >
                      <PlannedLabel day={d} />
                      {d.note && <span className="block text-muted-foreground">{d.note}</span>}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {planning.data && planning.data.people.length === 0 && (
          <p className="p-4 text-sm text-muted-foreground">{t('planning.empty')}</p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('planning.legend')}</p>
      {edit && <DayDialog person={edit.person} day={edit.day} onClose={() => setEdit(null)} />}
      {assign && <AssignDialog person={assign} onClose={() => setAssign(null)} />}
    </div>
  );
}
