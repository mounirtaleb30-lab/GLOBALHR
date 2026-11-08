'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { useFormatDate, useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { workflowApi, workflowKeys } from './api';

export const INSTANCE_TONE = {
  RUNNING: 'warning',
  APPROVED: 'success',
  REJECTED: 'destructive',
  CANCELLED: 'neutral',
  ERROR: 'destructive',
} as const;

const TASK_TONE = {
  OPEN: 'warning',
  APPROVED: 'success',
  REJECTED: 'destructive',
  CANCELLED: 'neutral',
} as const;

/** Suivi d'une instance : parcours, tâches et décisions */
export function InstanceDialog({
  instanceId,
  onClose,
}: {
  instanceId: string | null;
  onClose: () => void;
}) {
  const t = useTranslations('workflow');
  const tc = useTranslations('common');
  const te = useTranslations('workflow.enums');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const instance = useQuery({
    queryKey: workflowKeys.instance(instanceId ?? ''),
    queryFn: () => workflowApi.instance(instanceId!),
    enabled: instanceId !== null,
    staleTime: 0,
  });
  const i = instance.data;
  return (
    <Dialog open={instanceId !== null} onOpenChange={(o) => !o && onClose()}>
      {instanceId && (
        <DialogContent
          title={i ? label(i.definitionLabels) : t('instance.title')}
          description={i ? `${i.subjectSummary} · v${i.versionNumber}` : undefined}
          closeLabel={tc('close')}
          className="max-w-2xl"
        >
          {instance.isPending && <p className="text-sm text-muted-foreground">{tc('loading')}</p>}
          {instance.error && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(instance.error)}
            </p>
          )}
          {i && (
            <div className="space-y-4 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <Badge tone={INSTANCE_TONE[i.status]}>{te(`instance.${i.status}`)}</Badge>
                <span className="text-muted-foreground">
                  {t('instance.started', { date: format.dateTime(i.startedAt) })}
                  {i.completedAt &&
                    ` · ${t('instance.completed', { date: format.dateTime(i.completedAt) })}`}
                </span>
              </p>
              {i.error && <p className="text-destructive">{t('instance.noApprover')}</p>}
              <div className="space-y-1">
                <p className="font-medium">{t('instance.path')}</p>
                <p dir="ltr" className="font-mono text-xs text-muted-foreground">
                  {i.path.join(' → ')}
                </p>
              </div>
              <div className="space-y-1">
                <p className="font-medium">{t('instance.tasks')}</p>
                {i.tasks.length === 0 && <p className="text-muted-foreground">{tc('none')}</p>}
                <ul className="divide-y rounded-md border">
                  {i.tasks.map((task, index) => (
                    <li
                      key={index}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    >
                      <span>
                        <code dir="ltr" className="me-2 font-mono text-xs">
                          {task.nodeKey}
                        </code>
                        {task.assignee}
                        {task.comment && (
                          <span className="block text-xs text-muted-foreground">
                            « {task.comment} »
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        {format.dateTime(task.decidedAt)}
                        <Badge tone={TASK_TONE[task.status]}>{te(`task.${task.status}`)}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
