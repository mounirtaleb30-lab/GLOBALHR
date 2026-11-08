'use client';

import type { WorkflowTaskDto } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/form-controls';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { useCursorPagination } from '@/lib/use-cursor-pagination';
import { cn } from '@/lib/utils';
import { workflowApi, workflowKeys } from './api';
import { InstanceDialog } from './instance-dialog';

function DecisionDialog({
  task,
  decision,
  onClose,
}: {
  task: WorkflowTaskDto | null;
  decision: 'APPROVE' | 'REJECT';
  onClose: () => void;
}) {
  const t = useTranslations('workflow.tasks');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const decide = useMutation({
    mutationFn: () =>
      workflowApi.decide(task!.id, {
        decision,
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success(decision === 'APPROVE' ? t('approved') : t('rejected'));
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'workflow'] });
      // Une approbation peut ouvrir des droits (attribution de rôle)
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'capabilities'] });
      // …ou appliquer un mouvement au dossier d'un collaborateur
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'employees'] });
      setComment('');
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={task !== null} onOpenChange={(o) => !o && onClose()}>
      {task && (
        <DialogContent
          title={decision === 'APPROVE' ? t('approveTitle') : t('rejectTitle')}
          description={task.subjectSummary}
          closeLabel={tc('close')}
        >
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              decide.mutate();
            }}
          >
            <Field id="decision-comment" label={t('comment')} hint={t('commentHint')}>
              <Textarea
                id="decision-comment"
                maxLength={1000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {tc('cancel')}
              </Button>
              <Button
                type="submit"
                disabled={decide.isPending}
                className={
                  decision === 'REJECT'
                    ? 'bg-destructive text-white hover:bg-destructive/90'
                    : undefined
                }
              >
                {decision === 'APPROVE' ? t('approve') : t('reject')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}

/** Centre de tâches : décisions en attente et historique de mes décisions */
export function TasksPage() {
  const t = useTranslations('workflow.tasks');
  const te = useTranslations('workflow.enums.task');
  const tc = useTranslations('common');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const [status, setStatus] = useState<'OPEN' | 'DONE'>('OPEN');
  const pagination = useCursorPagination(status);
  const params = { status, cursor: pagination.cursor };
  const list = useQuery({
    queryKey: workflowKeys.tasks(params),
    queryFn: () => workflowApi.tasks(params),
    staleTime: 0,
  });
  const [deciding, setDeciding] = useState<{
    task: WorkflowTaskDto;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [instanceId, setInstanceId] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <div role="tablist" className="inline-flex rounded-md border bg-card p-1">
        {(['OPEN', 'DONE'] as const).map((s) => (
          <button
            key={s}
            role="tab"
            type="button"
            aria-selected={status === s}
            onClick={() => setStatus(s)}
            className={cn(
              'rounded px-3 py-1.5 text-sm font-medium',
              status === s
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t(`tab_${s}`)}
          </button>
        ))}
      </div>
      {list.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      {list.isPending && <p className="text-sm text-muted-foreground">{tc('loading')}</p>}
      {list.data?.data.length === 0 && (
        <p className="text-sm text-muted-foreground">{t(`empty_${status}`)}</p>
      )}
      <ul className="space-y-3">
        {list.data?.data.map((task) => {
          const overdue = task.status === 'OPEN' && task.dueAt && new Date(task.dueAt) < new Date();
          return (
            <li key={task.id} className="space-y-3 rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="font-medium">
                    {label(task.definitionLabels)} — {label(task.stepLabels)}
                  </p>
                  <p dir="auto" className="text-sm">
                    {task.subjectSummary}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('requestedBy', {
                      name: task.initiator ?? tc('none'),
                      date: format.dateTime(task.createdAt),
                    })}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {task.onBehalfOf && (
                    <Badge tone="warning">{t('onBehalfOf', { name: task.onBehalfOf })}</Badge>
                  )}
                  {task.dueAt && task.status === 'OPEN' && (
                    <Badge tone={overdue ? 'destructive' : 'neutral'}>
                      {t(overdue ? 'overdue' : 'due', { date: format.dateTime(task.dueAt) })}
                    </Badge>
                  )}
                  {task.status !== 'OPEN' && (
                    <Badge tone={task.status === 'APPROVED' ? 'success' : 'destructive'}>
                      {te(task.status)}
                    </Badge>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {task.status === 'OPEN' && (
                  <>
                    <Button size="sm" onClick={() => setDeciding({ task, decision: 'APPROVE' })}>
                      <Check aria-hidden />
                      {t('approve')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setDeciding({ task, decision: 'REJECT' })}
                    >
                      <X aria-hidden />
                      {t('reject')}
                    </Button>
                  </>
                )}
                <Button size="sm" variant="ghost" onClick={() => setInstanceId(task.instanceId)}>
                  {t('details')}
                </Button>
              </div>
            </li>
          );
        })}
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
      <DecisionDialog
        task={deciding?.task ?? null}
        decision={deciding?.decision ?? 'APPROVE'}
        onClose={() => setDeciding(null)}
      />
      <InstanceDialog instanceId={instanceId} onClose={() => setInstanceId(null)} />
    </div>
  );
}
