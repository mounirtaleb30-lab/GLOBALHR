'use client';

import { CAPTURE_MODES, type Schedule, type ShiftType } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { LabelsFields, emptyLabels, labelsBody } from '@/features/training/shared';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { formatMinutes, timeApi, timeKeys } from './api';
import { OvertimeSettingsCard } from './overtime';

type Slot = { start: string; end: string; breakMinutes: number } | null;
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

function ClockingCard() {
  const t = useTranslations('time');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: timeKeys.settings, queryFn: timeApi.settings });
  const schedules = useQuery({ queryKey: timeKeys.schedules, queryFn: timeApi.schedules });
  const [web, setWeb] = useState(false);
  const [networks, setNetworks] = useState('');
  const [fallback, setFallback] = useState('');
  useEffect(() => {
    if (!settings.data) return;
    setWeb(settings.data.webClocking);
    setNetworks(settings.data.allowedNetworks.join('\n'));
    setFallback(settings.data.defaultScheduleId ?? '');
  }, [settings.data]);
  const save = useMutation({
    mutationFn: () =>
      timeApi.saveSettings({
        webClocking: web,
        allowedNetworks: networks
          .split(/[\s,]+/)
          .map((x) => x.trim())
          .filter(Boolean),
        defaultScheduleId: fallback || null,
      }),
    onSuccess: (s) => {
      queryClient.setQueryData(timeKeys.settings, s);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('settings.clocking')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={web} onChange={(e) => setWeb(e.target.checked)} />
          {t('settings.webClocking')}
        </label>
        <Field id="st-networks" label={t('settings.networks')} hint={t('settings.networksHint')}>
          <Textarea
            id="st-networks"
            rows={3}
            dir="ltr"
            value={networks}
            onChange={(e) => setNetworks(e.target.value)}
          />
        </Field>
        <Field
          id="st-default"
          label={t('settings.defaultSchedule')}
          hint={t('settings.defaultScheduleHint')}
        >
          <Select id="st-default" value={fallback} onChange={(e) => setFallback(e.target.value)}>
            <option value="">{t('settings.noDefault')}</option>
            {(schedules.data ?? [])
              .filter((s) => s.isActive)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {label(s.labels)}
                </option>
              ))}
          </Select>
        </Field>
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          {tc('save')}
        </Button>
      </CardContent>
    </Card>
  );
}

function ScheduleDialog({ schedule, onClose }: { schedule: Schedule | null; onClose: () => void }) {
  const t = useTranslations('time');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(schedule?.code ?? '');
  const [labels, setLabels] = useState(emptyLabels(schedule?.labels));
  const [captureMode, setCaptureMode] = useState(schedule?.captureMode ?? 'PUNCH');
  const [tolerance, setTolerance] = useState(schedule?.toleranceMinutes ?? 5);
  const [threshold, setThreshold] = useState(
    schedule?.overtimeThresholdMinutes ? String(schedule.overtimeThresholdMinutes / 60) : '',
  );
  const [isActive, setIsActive] = useState(schedule?.isActive ?? true);
  const [days, setDays] = useState<Slot[]>(
    schedule?.days ??
      WEEKDAYS.map((i) => (i < 5 ? { start: '08:30', end: '17:30', breakMinutes: 60 } : null)),
  );
  const update = (i: number, slot: Slot) => setDays(days.map((d, j) => (j === i ? slot : d)));
  const save = useMutation({
    mutationFn: () =>
      timeApi.saveSchedule(schedule?.id ?? null, {
        ...(!schedule && { code }),
        labels: labelsBody(labels),
        captureMode,
        toleranceMinutes: tolerance,
        overtimeThresholdMinutes: threshold.trim() ? Math.round(Number(threshold) * 60) : null,
        days,
        isActive,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: timeKeys.schedules });
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid =
    labels.fr.trim() &&
    (schedule || code.trim()) &&
    days.every((d) => !d || (d.end > d.start && d.breakMinutes >= 0));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={schedule ? schedule.code : t('settings.newSchedule')}
        description={t('settings.scheduleIntro')}
        closeLabel={tc('close')}
        className="max-w-3xl"
      >
        <div className="max-h-[65vh] space-y-4 overflow-y-auto pe-1">
          <div className="grid gap-3 sm:grid-cols-3">
            {!schedule && (
              <Field id="sc-code" label={t('code')}>
                <Input
                  id="sc-code"
                  maxLength={30}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </Field>
            )}
            <Field id="sc-mode" label={t('settings.captureMode')}>
              <Select
                id="sc-mode"
                value={captureMode}
                onChange={(e) => setCaptureMode(e.target.value as typeof captureMode)}
              >
                {CAPTURE_MODES.map((m) => (
                  <option key={m} value={m}>
                    {t(`captureMode.${m}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="sc-tolerance" label={t('settings.tolerance')}>
              <Input
                id="sc-tolerance"
                type="number"
                min={0}
                max={120}
                value={tolerance}
                onChange={(e) => setTolerance(Number(e.target.value))}
              />
            </Field>
            <Field
              id="sc-threshold"
              label={t('settings.overtimeThreshold')}
              hint={t('settings.overtimeThresholdHint')}
            >
              <Input
                id="sc-threshold"
                type="number"
                min={1}
                max={80}
                step={0.5}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              />
            </Field>
          </div>
          <LabelsFields id="sc-labels" value={labels} onChange={setLabels} />
          <table className="w-full text-sm">
            <caption className="sr-only">{t('settings.days')}</caption>
            <thead>
              <tr className="text-start">
                <th scope="col" className="py-1 text-start">
                  {t('settings.day')}
                </th>
                <th scope="col" className="py-1 text-start">
                  {t('work')}
                </th>
                <th scope="col" className="py-1 text-start">
                  {t('start')}
                </th>
                <th scope="col" className="py-1 text-start">
                  {t('end')}
                </th>
                <th scope="col" className="py-1 text-start">
                  {t('breakMinutes')}
                </th>
              </tr>
            </thead>
            <tbody>
              {days.map((d, i) => (
                <tr key={i}>
                  <th scope="row" className="py-1 text-start font-normal">
                    {t(`weekday.${i + 1}`)}
                  </th>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={t('settings.worked', { day: t(`weekday.${i + 1}`) })}
                      checked={!!d}
                      onChange={(e) =>
                        update(
                          i,
                          e.target.checked
                            ? { start: '08:30', end: '17:30', breakMinutes: 60 }
                            : null,
                        )
                      }
                    />
                  </td>
                  {d ? (
                    <>
                      <td>
                        <Input
                          type="time"
                          aria-label={t('start')}
                          value={d.start}
                          onChange={(e) => update(i, { ...d, start: e.target.value })}
                        />
                      </td>
                      <td>
                        <Input
                          type="time"
                          aria-label={t('end')}
                          value={d.end}
                          onChange={(e) => update(i, { ...d, end: e.target.value })}
                        />
                      </td>
                      <td>
                        <Input
                          type="number"
                          min={0}
                          max={480}
                          aria-label={t('breakMinutes')}
                          value={d.breakMinutes}
                          onChange={(e) =>
                            update(i, { ...d, breakMinutes: Number(e.target.value) })
                          }
                        />
                      </td>
                    </>
                  ) : (
                    <td colSpan={3} className="text-muted-foreground">
                      {t('rest')}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            {t('active')}
          </label>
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

function ShiftDialog({ shift, onClose }: { shift: ShiftType | null; onClose: () => void }) {
  const t = useTranslations('time');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(shift?.code ?? '');
  const [labels, setLabels] = useState(emptyLabels(shift?.labels));
  const [start, setStart] = useState(shift?.start ?? '06:00');
  const [end, setEnd] = useState(shift?.end ?? '14:00');
  const [pause, setPause] = useState(shift?.breakMinutes ?? 30);
  const [isActive, setIsActive] = useState(shift?.isActive ?? true);
  const save = useMutation({
    mutationFn: () =>
      timeApi.saveShiftType(
        shift?.id ?? null,
        shift
          ? { labels: labelsBody(labels), isActive }
          : { code, labels: labelsBody(labels), start, end, breakMinutes: pause, isActive },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: timeKeys.shiftTypes });
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={shift ? shift.code : t('settings.newShift')} closeLabel={tc('close')}>
        <div className="space-y-4">
          {!shift && (
            <div className="grid gap-3 sm:grid-cols-4">
              <Field id="sh-code" label={t('code')}>
                <Input
                  id="sh-code"
                  maxLength={30}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </Field>
              <Field id="sh-start" label={t('start')}>
                <Input
                  id="sh-start"
                  type="time"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </Field>
              <Field id="sh-end" label={t('end')}>
                <Input
                  id="sh-end"
                  type="time"
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </Field>
              <Field id="sh-break" label={t('breakMinutes')}>
                <Input
                  id="sh-break"
                  type="number"
                  min={0}
                  max={480}
                  value={pause}
                  onChange={(e) => setPause(Number(e.target.value))}
                />
              </Field>
            </div>
          )}
          <LabelsFields id="sh-labels" value={labels} onChange={setLabels} />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            {t('active')}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={
              save.isPending || !labels.fr.trim() || (!shift && (!code.trim() || !(end > start)))
            }
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SettingsPanel() {
  const t = useTranslations('time');
  const label = useLabel();
  const schedules = useQuery({ queryKey: timeKeys.schedules, queryFn: timeApi.schedules });
  const shifts = useQuery({ queryKey: timeKeys.shiftTypes, queryFn: timeApi.shiftTypes });
  const [schedule, setSchedule] = useState<Schedule | 'new' | null>(null);
  const [shift, setShift] = useState<ShiftType | 'new' | null>(null);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="lg:col-span-2">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>{t('settings.schedules')}</CardTitle>
          <Button size="sm" onClick={() => setSchedule('new')}>
            <Plus aria-hidden />
            {t('settings.newSchedule')}
          </Button>
        </CardHeader>
        <CardContent>
          {(schedules.data ?? []).length === 0 && (
            <p className="text-sm text-muted-foreground">{t('settings.noSchedule')}</p>
          )}
          <ul className="divide-y text-sm">
            {(schedules.data ?? []).map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="block font-medium">{label(s.labels)}</span>
                  <span className="block text-xs text-muted-foreground">
                    {s.code} · {t(`captureMode.${s.captureMode}`)} ·{' '}
                    {formatMinutes(s.weeklyMinutes)} / {t('settings.perWeek')} ·{' '}
                    {t('settings.toleranceShort', { minutes: s.toleranceMinutes })}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {!s.isActive && <Badge>{t('inactive')}</Badge>}
                  <Button size="sm" variant="outline" onClick={() => setSchedule(s)}>
                    {t('edit')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>{t('settings.shifts')}</CardTitle>
          <Button size="sm" onClick={() => setShift('new')}>
            <Plus aria-hidden />
            {t('settings.newShift')}
          </Button>
        </CardHeader>
        <CardContent>
          {(shifts.data ?? []).length === 0 && (
            <p className="text-sm text-muted-foreground">{t('settings.noShift')}</p>
          )}
          <ul className="divide-y text-sm">
            {(shifts.data ?? []).map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  {label(s.labels)} ·{' '}
                  <span className="tabular-nums">
                    {s.start}–{s.end}
                  </span>
                </span>
                <Button size="sm" variant="outline" onClick={() => setShift(s)}>
                  {t('edit')}
                </Button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <ClockingCard />
      <OvertimeSettingsCard />
      {schedule && (
        <ScheduleDialog
          schedule={schedule === 'new' ? null : schedule}
          onClose={() => setSchedule(null)}
        />
      )}
      {shift && (
        <ShiftDialog shift={shift === 'new' ? null : shift} onClose={() => setShift(null)} />
      )}
    </div>
  );
}
