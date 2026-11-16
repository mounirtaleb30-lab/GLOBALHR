'use client';

import { TRAINING_REQUEST_STATUSES, type TrainingRequest } from '@ghr/contracts';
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
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { trainingApi, trainingKeys } from './api';
import { EmploymentPicker, StatusBadge, useMoney } from './shared';

/** Demandes visibles (les siennes, celles de son périmètre) ; nouvelle demande */
export function RequestsPanel({ canRequest }: { canRequest: boolean }) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const label = useLabel();
  const money = useMoney();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const requests = useQuery({
    queryKey: trainingKeys.requests({ status }),
    queryFn: () => trainingApi.requests({ status: status || undefined }),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['tenant', 'training'] });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'withdraw' | 'cancel' }) =>
      action === 'withdraw' ? trainingApi.withdrawRequest(id) : trainingApi.cancelRequest(id),
    onSuccess: () => {
      void refresh();
      toast.success(t('requests.updated'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const columns: ColumnDef<TrainingRequest, unknown>[] = [
    {
      header: t('requests.employee'),
      cell: ({ row }) => (
        <span className="block">
          <span className="block font-medium">{row.original.employeeName}</span>
          <span className="block text-xs text-muted-foreground">{row.original.companyName}</span>
        </span>
      ),
    },
    {
      header: t('requests.training'),
      cell: ({ row }) => (
        <span className="block">
          <span className="block">{row.original.title}</span>
          <span className="block text-xs text-muted-foreground">
            {label(row.original.reasonLabels)} · {t(`origin.${row.original.origin}`)}
          </span>
        </span>
      ),
    },
    {
      header: t('requests.cost'),
      cell: ({ row }) => money(row.original.estimatedCost, row.original.currencyCode),
    },
    {
      header: t('requests.date'),
      cell: ({ row }) => format.date(row.original.requestedAt),
    },
    {
      header: tc('status'),
      cell: ({ row }) => <StatusBadge kind="request" value={row.original.status} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <span className="flex justify-end gap-1">
          {row.original.can.withdraw && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => act.mutate({ id: row.original.id, action: 'withdraw' })}
            >
              {t('requests.withdraw')}
            </Button>
          )}
          {row.original.can.cancel && (
            <ConfirmDialog
              trigger={(open) => (
                <Button size="sm" variant="ghost" onClick={open}>
                  {t('requests.cancel')}
                </Button>
              )}
              title={t('requests.cancelTitle')}
              description={t('requests.cancelIntro')}
              confirmLabel={t('requests.cancel')}
              onConfirm={() => act.mutateAsync({ id: row.original.id, action: 'cancel' })}
            />
          )}
        </span>
      ),
    },
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-56">
          <Field id="request-status" label={tc('status')}>
            <Select id="request-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{tc('all')}</option>
              {TRAINING_REQUEST_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`requestStatus.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {canRequest && (
          <Button onClick={() => setOpen(true)}>
            <Plus aria-hidden />
            {t('requests.new')}
          </Button>
        )}
      </div>
      <DataTable
        columns={columns}
        data={requests.data?.data ?? []}
        loading={requests.isLoading}
        loadingLabel={tc('loading')}
        emptyLabel={t('requests.empty')}
        caption={t('tabs.requests')}
      />
      {open && <RequestDialog onClose={() => setOpen(false)} />}
    </div>
  );
}

export function RequestDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const courses = useQuery({
    queryKey: trainingKeys.courses(false),
    queryFn: () => trainingApi.courses(false),
  });
  const reasons = useQuery({ queryKey: trainingKeys.reasons, queryFn: trainingApi.reasons });
  const [d, setD] = useState({
    employmentId: '',
    courseId: '',
    title: '',
    reasonId: '',
    reasonDetails: '',
    desiredPeriod: '',
    estimatedCost: '',
  });
  const reason = reasons.data?.find((r) => r.id === d.reasonId);
  const detailsMissing = !!reason?.requiresDetails && !d.reasonDetails.trim();
  const save = useMutation({
    mutationFn: () =>
      trainingApi.createRequest({
        employmentId: d.employmentId,
        courseId: d.courseId || null,
        title: d.courseId ? null : d.title,
        reasonId: d.reasonId,
        reasonDetails: d.reasonDetails || null,
        desiredPeriod: d.desiredPeriod || null,
        estimatedCost: d.estimatedCost ? Number(d.estimatedCost.replace(',', '.')) : null,
      }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'training'] });
      toast.success(t(r.status === 'APPROVED' ? 'requests.recorded' : 'requests.sent'));
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const ready = d.employmentId && d.reasonId && (d.courseId || d.title.trim()) && !detailsMissing;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={t('requests.new')}
        description={t('requests.newIntro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="space-y-4">
          <EmploymentPicker
            id="request-employment"
            value={d.employmentId}
            onChange={(employmentId) => setD({ ...d, employmentId })}
          />
          <Field id="request-course" label={t('requests.course')} hint={t('requests.courseHint')}>
            <Select
              id="request-course"
              value={d.courseId}
              onChange={(e) => setD({ ...d, courseId: e.target.value })}
            >
              <option value="">{t('requests.offCatalog')}</option>
              {(courses.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} ({c.code})
                </option>
              ))}
            </Select>
          </Field>
          {!d.courseId && (
            <Field id="request-title" label={t('requests.title')}>
              <Input
                id="request-title"
                maxLength={200}
                value={d.title}
                onChange={(e) => setD({ ...d, title: e.target.value })}
              />
            </Field>
          )}
          <Field id="request-reason" label={t('requests.reason')}>
            <Select
              id="request-reason"
              value={d.reasonId}
              onChange={(e) => setD({ ...d, reasonId: e.target.value })}
            >
              <option value="">{t('picker.choose')}</option>
              {(reasons.data ?? [])
                .filter((r) => r.isActive)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {label(r.labels)}
                  </option>
                ))}
            </Select>
          </Field>
          <Field
            id="request-details"
            label={t('requests.details')}
            hint={reason?.requiresDetails ? t('requests.detailsRequired') : undefined}
          >
            <Textarea
              id="request-details"
              rows={3}
              maxLength={2000}
              value={d.reasonDetails}
              onChange={(e) => setD({ ...d, reasonDetails: e.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="request-period" label={t('requests.period')}>
              <Input
                id="request-period"
                maxLength={100}
                value={d.desiredPeriod}
                onChange={(e) => setD({ ...d, desiredPeriod: e.target.value })}
              />
            </Field>
            <Field
              id="request-cost"
              label={t('requests.estimatedCost')}
              hint={t('requests.costHint')}
            >
              <Input
                id="request-cost"
                inputMode="decimal"
                value={d.estimatedCost}
                onChange={(e) => setD({ ...d, estimatedCost: e.target.value })}
              />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>
            {t('requests.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
