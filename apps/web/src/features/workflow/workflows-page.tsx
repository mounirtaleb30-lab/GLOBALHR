'use client';

import {
  WORKFLOW_SUBJECT_TYPES,
  type WorkflowInstanceDto,
  createWorkflowDefinitionSchema,
} from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { useCursorPagination } from '@/lib/use-cursor-pagination';
import { cn } from '@/lib/utils';
import { workflowApi, workflowKeys } from './api';
import { INSTANCE_TONE, InstanceDialog } from './instance-dialog';

function CreateDialog() {
  const t = useTranslations('workflow');
  const tc = useTranslations('common');
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const [open, setOpen] = useState(false);
  const form = useForm({
    resolver: zodResolver(createWorkflowDefinitionSchema),
    defaultValues: { code: '', labels: { fr: '' }, subjectType: WORKFLOW_SUBJECT_TYPES[0]! },
  });
  const create = useMutation({
    mutationFn: workflowApi.create,
    onSuccess: (d) => router.push(`/app/workflows/${d.id}`),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        {t('create')}
      </Button>
      <DialogContent
        title={t('createTitle')}
        description={t('createIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
        >
          <Field
            id="wf-code"
            label={t('code')}
            hint={t('codeHint')}
            error={form.formState.errors.code ? tc('invalidValue') : undefined}
          >
            <Input
              id="wf-code"
              dir="ltr"
              {...form.register('code', {
                setValueAs: (v: string) => v.toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
              })}
            />
          </Field>
          <Field
            id="wf-label"
            label={t('label')}
            error={form.formState.errors.labels ? tc('invalidValue') : undefined}
          >
            <Input id="wf-label" {...form.register('labels.fr')} />
          </Field>
          <Field id="wf-subject" label={t('subject')}>
            <Select id="wf-subject" {...form.register('subjectType')}>
              {WORKFLOW_SUBJECT_TYPES.map((s) => (
                <option key={s} value={s}>
                  {t(`subjects.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {tc('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Definitions() {
  const t = useTranslations('workflow');
  const tc = useTranslations('common');
  const label = useLabel();
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const list = useQuery({
    queryKey: workflowKeys.definitions,
    queryFn: workflowApi.definitions,
    staleTime: 0,
  });
  if (list.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (list.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(list.error)}
      </p>
    );
  if (list.data.length === 0) return <p className="text-sm text-muted-foreground">{t('empty')}</p>;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {list.data.map((d) => (
        <li key={d.id}>
          <button
            type="button"
            onClick={() => router.push(`/app/workflows/${d.id}`)}
            className="w-full space-y-2 rounded-lg border bg-card p-4 text-start hover:border-primary/40"
          >
            <p className="flex flex-wrap items-center justify-between gap-2 font-medium">
              {label(d.labels, d.code)}
              <Badge tone={d.isActive ? 'success' : 'neutral'}>
                {d.isActive ? t('active') : t('inactive')}
              </Badge>
            </p>
            <p className="text-sm text-muted-foreground">
              {t(`subjects.${d.subjectType}`)} ·{' '}
              {d.currentVersion
                ? t('currentVersion', { version: d.currentVersion })
                : t('notPublished')}
              {d.hasDraft && ` · ${t('draftPending')}`}
            </p>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Instances() {
  const t = useTranslations('workflow');
  const te = useTranslations('workflow.enums.instance');
  const tc = useTranslations('common');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const [status, setStatus] = useState('');
  const pagination = useCursorPagination(status);
  const params = { status: status || undefined, cursor: pagination.cursor };
  const list = useQuery({
    queryKey: workflowKeys.instances(params),
    queryFn: () => workflowApi.instances(params),
    staleTime: 0,
  });
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <Select
        aria-label={tc('status')}
        className="w-auto"
        value={status}
        onChange={(e) => setStatus(e.target.value)}
      >
        <option value="">{tc('all')}</option>
        {(['RUNNING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ERROR'] as const).map((s) => (
          <option key={s} value={s}>
            {te(s)}
          </option>
        ))}
      </Select>
      {list.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      {list.data?.data.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('noInstances')}</p>
      )}
      <ul className="divide-y rounded-lg border bg-card">
        {list.data?.data.map((i: WorkflowInstanceDto) => (
          <li key={i.id}>
            <button
              type="button"
              onClick={() => setSelected(i.id)}
              className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-start hover:bg-muted/50"
            >
              <span className="space-y-0.5">
                <span className="block text-sm font-medium">{label(i.definitionLabels)}</span>
                <span dir="auto" className="block text-xs text-muted-foreground">
                  {i.subjectSummary} · {format.dateTime(i.startedAt)}
                </span>
              </span>
              <Badge tone={INSTANCE_TONE[i.status]}>{te(i.status)}</Badge>
            </button>
          </li>
        ))}
      </ul>
      {(pagination.hasPrevious || list.data?.page.nextCursor) && (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!pagination.hasPrevious}
            onClick={pagination.previous}
          >
            {tc('previous')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!list.data?.page.nextCursor}
            onClick={() => list.data?.page.nextCursor && pagination.next(list.data.page.nextCursor)}
          >
            {tc('next')}
          </Button>
        </div>
      )}
      <InstanceDialog instanceId={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

export function WorkflowsPage() {
  const t = useTranslations('workflow');
  const can = useCan();
  const [tab, setTab] = useState<'definitions' | 'instances'>('definitions');
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={can('workflow.definition:manage') && <CreateDialog />}
      />
      {can('workflow.instance:read') && (
        <div role="tablist" className="inline-flex rounded-md border bg-card p-1">
          {(['definitions', 'instances'] as const).map((k) => (
            <button
              key={k}
              role="tab"
              type="button"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={cn(
                'rounded px-3 py-1.5 text-sm font-medium',
                tab === k
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t(`tab_${k}`)}
            </button>
          ))}
        </div>
      )}
      {tab === 'definitions' ? <Definitions /> : <Instances />}
    </div>
  );
}
