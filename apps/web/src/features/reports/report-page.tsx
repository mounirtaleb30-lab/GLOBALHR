'use client';

import type { Report, ReportScheduleInput } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, FileSpreadsheet, Lock, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/form-controls';
import { inkOn, tint } from '@/features/analytics/theme';
import { ConfirmDialog } from '@/features/shared/ui';
import { Link, useRouter } from '@/i18n/navigation';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { DATASET_STYLE, reportKeys, reportsApi } from './api';
import { ReportResultView, buildExportLabels, useReportLabels } from './result';

const domainOf = (d: Report['definition']['dataset']) =>
  (
    ({
      EMPLOYEES: 'WORKFORCE',
      ABSENCES: 'ABSENCE',
      LEAVE_BALANCES: 'ABSENCE',
      OVERTIME: 'TIME',
      PAYROLL: 'PAYROLL',
      TRAINING: 'TRAINING',
      REVIEWS: 'PERFORMANCE',
      TALENT: 'TALENT',
      APPLICATIONS: 'RECRUITMENT',
    }) as const
  )[d];

function ScheduleDialog({ report, onClose }: { report: Report; onClose: () => void }) {
  const t = useTranslations('reports');
  const locale = useLocale();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const s = report.schedule;
  const [form, setForm] = useState<Required<ReportScheduleInput>>({
    frequency: s?.frequency ?? 'WEEKLY',
    weekday: s?.weekday ?? 1,
    monthDay: s?.monthDay ?? 1,
    hour: s?.hour ?? 8,
    includeShared: s?.includeShared ?? false,
    isActive: s?.isActive ?? true,
  });
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2024, 0, 1 + i)),
    ),
  );
  const save = useMutation({
    mutationFn: () =>
      reportsApi.schedule(report.id, {
        ...form,
        weekday: form.frequency === 'WEEKLY' ? form.weekday : null,
        monthDay: form.frequency === 'MONTHLY' ? form.monthDay : null,
      }),
    onSuccess: (r) => {
      queryClient.setQueryData(reportKeys.one(r.id), r);
      void queryClient.invalidateQueries({ queryKey: reportKeys.list });
      toast.success(t('schedule.saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const stop = useMutation({
    mutationFn: () => reportsApi.unschedule(report.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reportKeys.all });
      toast.success(t('schedule.stopped'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        closeLabel={t('close')}
        title={t('schedule.title')}
        description={t('schedule.intro')}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="rs-frequency" label={t('schedule.frequency')}>
            <Select
              id="rs-frequency"
              value={form.frequency}
              onChange={(e) =>
                setForm({ ...form, frequency: e.target.value as typeof form.frequency })
              }
            >
              {(['DAILY', 'WEEKLY', 'MONTHLY'] as const).map((f) => (
                <option key={f} value={f}>
                  {t(`frequencies.${f}`)}
                </option>
              ))}
            </Select>
          </Field>
          {form.frequency === 'WEEKLY' && (
            <Field id="rs-weekday" label={t('schedule.weekday')}>
              <Select
                id="rs-weekday"
                value={form.weekday ?? 1}
                onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })}
              >
                {weekdays.map((d, i) => (
                  <option key={i} value={i + 1}>
                    {d}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {form.frequency === 'MONTHLY' && (
            <Field id="rs-day" label={t('schedule.monthDay')}>
              <Select
                id="rs-day"
                value={form.monthDay ?? 1}
                onChange={(e) => setForm({ ...form, monthDay: Number(e.target.value) })}
              >
                {Array.from({ length: 28 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field id="rs-hour" label={t('schedule.hour')} hint={s?.timezone ?? undefined}>
            <Select
              id="rs-hour"
              value={form.hour}
              onChange={(e) => setForm({ ...form, hour: Number(e.target.value) })}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={form.includeShared}
              disabled={!report.sharedRoles.length}
              onChange={(e) => setForm({ ...form, includeShared: e.target.checked })}
            />
            {t('schedule.includeShared')}
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
            />
            {t('schedule.active')}
          </label>
          <p className="rounded-xl bg-primary-soft px-3 py-2 text-xs text-foreground sm:col-span-2">
            {t('schedule.secure')}
          </p>
        </div>
        <DialogFooter>
          {s && (
            <Button variant="ghost" disabled={stop.isPending} onClick={() => stop.mutate()}>
              {t('schedule.stop')}
            </Button>
          )}
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {t('schedule.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReportPage({ id }: { id: string }) {
  const t = useTranslations('reports');
  const locale = useLocale();
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const report = useQuery({ queryKey: reportKeys.one(id), queryFn: () => reportsApi.get(id) });
  const catalog = useQuery({ queryKey: reportKeys.catalog, queryFn: reportsApi.catalog });
  const result = useQuery({
    queryKey: reportKeys.run(id),
    queryFn: () => reportsApi.run(id),
    enabled: !!report.data?.accessible,
    retry: false,
  });
  const labels = useReportLabels(catalog.data);
  const [scheduling, setScheduling] = useState(false);
  const [exporting, setExporting] = useState(false);
  const remove = useMutation({
    mutationFn: () => reportsApi.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reportKeys.all });
      toast.success(t('deleted'));
      router.push('/app/reports');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (report.error) return <p className="text-sm text-destructive">{errorMessage(report.error)}</p>;
  const r = report.data;
  if (!r) return <div className="h-40 animate-pulse rounded-2xl bg-muted/50" />;
  const { color, icon: Icon } = DATASET_STYLE[r.definition.dataset];
  const doExport = async () => {
    setExporting(true);
    try {
      const { blob, fileName } = await reportsApi.export(
        id,
        buildExportLabels(r.definition, catalog.data, labels),
      );
      saveAs(blob, fileName);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(false);
    }
  };
  const dateTime = (v: string | null) =>
    v
      ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
          new Date(v),
        )
      : '—';
  return (
    <div className="space-y-6">
      <Link href="/app/reports" className="text-sm text-link hover:underline">
        ← {t('back')}
      </Link>
      <header
        className="flex flex-wrap items-start gap-4 rounded-2xl border p-5"
        style={{ background: `linear-gradient(120deg, ${tint(color, 14)}, var(--color-card) 65%)` }}
      >
        <span
          className="grid size-12 place-items-center rounded-2xl shadow-sm"
          style={{ background: color, color: inkOn(domainOf(r.definition.dataset)) }}
        >
          <Icon className="size-6" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{r.name}</h1>
          <p className="text-sm text-muted-foreground">
            {t(`datasets.${r.definition.dataset}`)} · {t(`modes.${r.definition.mode}`)} ·{' '}
            {t('ownedBy', { name: r.owner.name })}
          </p>
          {r.description && <p className="max-w-3xl text-sm text-foreground">{r.description}</p>}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {r.sharedRoles.map((x) => (
              <Badge key={x.id} tone="brand">
                {x.label}
              </Badge>
            ))}
            {r.sensitivity !== 'C1' && (
              <Badge tone="warning">
                <Lock className="size-3" aria-hidden />
                {t(`sensitivity.${r.sensitivity}`)}
              </Badge>
            )}
            {r.schedule?.isActive && (
              <Badge tone="success">
                <CalendarClock className="size-3" aria-hidden />
                {t('schedule.next', { date: dateTime(r.schedule.nextRunAt) })}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!r.accessible || result.isFetching}
            onClick={() => void result.refetch()}
          >
            <RefreshCw className="size-4" aria-hidden />
            {t('refresh')}
          </Button>
          <Button
            variant="outline"
            disabled={!r.accessible || exporting}
            onClick={() => void doExport()}
          >
            <FileSpreadsheet className="size-4" aria-hidden />
            {t('excel')}
          </Button>
          {r.isOwner && catalog.data?.canDesign && (
            <>
              <Button variant="outline" onClick={() => setScheduling(true)}>
                <CalendarClock className="size-4" aria-hidden />
                {t('schedule.button')}
              </Button>
              <Button variant="outline" onClick={() => router.push(`/app/reports/${id}/edit`)}>
                <Pencil className="size-4" aria-hidden />
                {t('edit')}
              </Button>
              <ConfirmDialog
                trigger={(open) => (
                  <Button variant="ghost" aria-label={t('delete')} onClick={open}>
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
                title={t('delete')}
                description={t('confirmDelete')}
                confirmLabel={t('delete')}
                destructive
                onConfirm={() => remove.mutateAsync()}
              />
            </>
          )}
        </div>
      </header>

      {!r.accessible ? (
        <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          {t('noAccess')}
        </p>
      ) : result.error ? (
        <p className="text-sm text-destructive">{errorMessage(result.error)}</p>
      ) : !result.data ? (
        <div className="h-64 animate-pulse rounded-2xl bg-muted/50" />
      ) : (
        <ReportResultView definition={r.definition} result={result.data} catalog={catalog.data} />
      )}
      {scheduling && <ScheduleDialog report={r} onClose={() => setScheduling(false)} />}
    </div>
  );
}
