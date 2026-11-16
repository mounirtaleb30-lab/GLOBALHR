'use client';

import { TRAINING_SESSION_STATUSES, type TrainingSession } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useFormatDate } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { trainingApi, trainingKeys } from './api';
import { StatusBadge, useMoney } from './shared';

export function useCompanies() {
  return useQuery({
    queryKey: tenantKeys.companies({ limit: 100 }),
    queryFn: () => iamApi.companies({ limit: 100 }),
  });
}

/** Sessions des sociétés de son périmètre */
export function SessionsPanel() {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const money = useMoney();
  const router = useRouter();
  const [year, setYear] = useState(new Date().getFullYear());
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const sessions = useQuery({
    queryKey: trainingKeys.sessions({ year, status }),
    queryFn: () => trainingApi.sessions({ year, status: status || undefined }),
  });
  const columns: ColumnDef<TrainingSession, unknown>[] = [
    {
      header: t('sessions.course'),
      cell: ({ row }) => (
        <span className="block">
          <span className="block font-medium">{row.original.courseTitle}</span>
          <span className="block text-xs text-muted-foreground">
            {row.original.reference} · {row.original.companyName}
          </span>
        </span>
      ),
    },
    {
      header: t('sessions.dates'),
      cell: ({ row }) =>
        `${format.date(row.original.startDate)} → ${format.date(row.original.endDate)}`,
    },
    {
      header: t('sessions.enrolled'),
      cell: ({ row }) =>
        row.original.capacity
          ? `${row.original.enrolled} / ${row.original.capacity}`
          : row.original.enrolled,
    },
    {
      header: t('sessions.cost'),
      cell: ({ row }) => money(row.original.cost, row.original.currencyCode),
    },
    {
      header: tc('status'),
      cell: ({ row }) => <StatusBadge kind="session" value={row.original.status} />,
    },
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-3">
          <Field id="sessions-year" label={t('sessions.year')} className="w-28">
            <Input
              id="sessions-year"
              type="number"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
            />
          </Field>
          <Field id="sessions-status" label={tc('status')} className="w-48">
            <Select id="sessions-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{tc('all')}</option>
              {TRAINING_SESSION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`sessionStatus.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          {t('sessions.new')}
        </Button>
      </div>
      <DataTable
        columns={columns}
        data={sessions.data ?? []}
        loading={sessions.isLoading}
        loadingLabel={tc('loading')}
        emptyLabel={t('sessions.empty')}
        caption={t('tabs.sessions')}
        onRowClick={(s) => router.push(`/app/training/sessions/${s.id}`)}
      />
      {open && (
        <SessionDialog
          onClose={() => setOpen(false)}
          onCreated={(id) => router.push(`/app/training/sessions/${id}`)}
        />
      )}
    </div>
  );
}

export function SessionDialog({
  session,
  onClose,
  onCreated,
}: {
  session?: TrainingSession;
  onClose: () => void;
  onCreated?: (id: string) => void;
}) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const companies = useCompanies();
  const courses = useQuery({
    queryKey: trainingKeys.courses(false),
    queryFn: () => trainingApi.courses(false),
  });
  const [d, setD] = useState({
    courseId: session?.courseId ?? '',
    companyId: session?.companyId ?? '',
    startDate: session?.startDate ?? '',
    endDate: session?.endDate ?? '',
    hours: session ? String(session.hours) : '',
    location: session?.location ?? '',
    trainerName: session?.trainerName ?? '',
    capacity: session?.capacity ? String(session.capacity) : '',
    cost: session ? String(session.cost) : '0',
    notes: session?.notes ?? '',
  });
  const n = (v: string) => (v.trim() ? Number(v.replace(',', '.')) : null);
  const save = useMutation({
    mutationFn: () => {
      const common = {
        startDate: d.startDate,
        endDate: d.endDate,
        hours: n(d.hours),
        location: d.location || null,
        trainerName: d.trainerName || null,
        capacity: n(d.capacity),
        cost: n(d.cost) ?? 0,
        notes: d.notes || null,
      };
      return session
        ? trainingApi.updateSession(session.id, common)
        : trainingApi.createSession({ ...common, courseId: d.courseId, companyId: d.companyId });
    },
    onSuccess: (s) => {
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'training'] });
      toast.success(t('sessions.saved'));
      onClose();
      onCreated?.(s.id);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const ready = d.courseId && d.companyId && d.startDate && d.endDate && d.endDate >= d.startDate;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={session ? t('sessions.edit') : t('sessions.new')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {!session && (
            <>
              <Field id="session-course" label={t('sessions.course')}>
                <Select
                  id="session-course"
                  value={d.courseId}
                  onChange={(e) => setD({ ...d, courseId: e.target.value })}
                >
                  <option value="">{t('picker.choose')}</option>
                  {(courses.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.code})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="session-company" label={t('sessions.company')}>
                <Select
                  id="session-company"
                  value={d.companyId}
                  onChange={(e) => setD({ ...d, companyId: e.target.value })}
                >
                  <option value="">{t('picker.choose')}</option>
                  {(companies.data?.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.legalName} ({c.code})
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          <Field id="session-start" label={t('sessions.start')}>
            <Input
              id="session-start"
              type="date"
              value={d.startDate}
              onChange={(e) => setD({ ...d, startDate: e.target.value })}
            />
          </Field>
          <Field id="session-end" label={t('sessions.end')}>
            <Input
              id="session-end"
              type="date"
              value={d.endDate}
              onChange={(e) => setD({ ...d, endDate: e.target.value })}
            />
          </Field>
          <Field id="session-hours" label={t('sessions.hours')} hint={t('sessions.hoursHint')}>
            <Input
              id="session-hours"
              inputMode="decimal"
              value={d.hours}
              onChange={(e) => setD({ ...d, hours: e.target.value })}
            />
          </Field>
          <Field id="session-capacity" label={t('sessions.capacity')}>
            <Input
              id="session-capacity"
              inputMode="numeric"
              value={d.capacity}
              onChange={(e) => setD({ ...d, capacity: e.target.value })}
            />
          </Field>
          <Field id="session-location" label={t('sessions.location')}>
            <Input
              id="session-location"
              maxLength={200}
              value={d.location}
              onChange={(e) => setD({ ...d, location: e.target.value })}
            />
          </Field>
          <Field id="session-trainer" label={t('sessions.trainer')}>
            <Input
              id="session-trainer"
              maxLength={150}
              value={d.trainerName}
              onChange={(e) => setD({ ...d, trainerName: e.target.value })}
            />
          </Field>
          <Field id="session-cost" label={t('sessions.cost')} hint={t('sessions.costHint')}>
            <Input
              id="session-cost"
              inputMode="decimal"
              value={d.cost}
              onChange={(e) => setD({ ...d, cost: e.target.value })}
            />
          </Field>
          <Field id="session-notes" label={t('sessions.notes')} className="sm:col-span-2">
            <Textarea
              id="session-notes"
              rows={2}
              maxLength={2000}
              value={d.notes}
              onChange={(e) => setD({ ...d, notes: e.target.value })}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
