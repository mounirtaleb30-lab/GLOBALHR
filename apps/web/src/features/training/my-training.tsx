'use client';

import { type EvaluationTask, type Question, answerIssues } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Select, Textarea } from '@/components/ui/form-controls';
import { useFormatDate, useLabel } from '@/features/shared/ui';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { trainingApi, trainingKeys } from './api';
import { StatusBadge } from './shared';

/** Mon espace formation : mes sessions, attestations, évaluations à remplir */
export function MyTrainingPanel() {
  const t = useTranslations('training');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const mine = useQuery({ queryKey: trainingKeys.mine, queryFn: trainingApi.mine });
  const evaluations = useQuery({
    queryKey: trainingKeys.evaluations,
    queryFn: trainingApi.evaluations,
  });
  const [answering, setAnswering] = useState<EvaluationTask | null>(null);
  const pending = (evaluations.data ?? []).filter((e) => e.status === 'PENDING');

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{t('my.evaluationsTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          {pending.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('my.noEvaluation')}</p>
          ) : (
            <ul className="divide-y">
              {pending.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {e.courseTitle} — {t(`evaluationKind.${e.kind}`)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t('my.evaluationFor', {
                        name: e.employeeName,
                        date: format.date(e.sessionEnd),
                      })}
                    </p>
                  </div>
                  <Button size="sm" onClick={() => setAnswering(e)}>
                    {t('my.answer')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('my.trainingsTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          {(mine.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('my.noTraining')}</p>
          ) : (
            <ul className="divide-y">
              {mine.data!.map((m) => (
                <li
                  key={m.participantId}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium">{m.courseTitle}</p>
                    <p className="text-xs text-muted-foreground">
                      {format.date(m.startDate)} → {format.date(m.endDate)}
                      {m.location ? ` · ${m.location}` : ''}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <StatusBadge kind="session" value={m.sessionStatus} />
                      {m.sessionStatus === 'COMPLETED' && (
                        <StatusBadge kind="participant" value={m.status} />
                      )}
                      {m.result && (
                        <Badge tone={m.result === 'PASSED' ? 'success' : 'destructive'}>
                          {t(`result.${m.result}`)}
                        </Badge>
                      )}
                    </div>
                  </div>
                  {m.attestation && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        trainingApi
                          .myAttestation(m.participantId)
                          .then(({ blob, fileName }) => saveAs(blob, fileName))
                          .catch((error: unknown) => toast.error(errorMessage(error)))
                      }
                    >
                      <Download aria-hidden />
                      {t('my.attestation')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {answering && <EvaluationDialog task={answering} onClose={() => setAnswering(null)} />}
    </div>
  );
}

function EvaluationDialog({ task, onClose }: { task: EvaluationTask; onClose: () => void }) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const missing = answerIssues(task.questions, answers);
  const submit = useMutation({
    mutationFn: () => trainingApi.submitEvaluation(task.id, answers),
    onSuccess: (data) => {
      queryClient.setQueryData(trainingKeys.evaluations, data);
      toast.success(t('my.thanks'));
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const set = (key: string, value: unknown) =>
    setAnswers((a) => {
      const next = { ...a };
      if (value === '' || value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
  const field = (q: Question) => {
    const id = `eval-${q.key}`;
    const title = `${label(q.labels)}${q.required ? ' *' : ''}`;
    if (q.type === 'TEXT') {
      return (
        <Field key={q.key} id={id} label={title}>
          <Textarea
            id={id}
            rows={3}
            maxLength={2000}
            onChange={(e) => set(q.key, e.target.value.trim())}
          />
        </Field>
      );
    }
    if (q.type === 'RATING') {
      return (
        <fieldset key={q.key} className="space-y-1.5">
          <legend className="text-sm font-medium">{title}</legend>
          <div className="flex gap-1.5" role="radiogroup" aria-label={label(q.labels)}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Button
                key={n}
                type="button"
                size="sm"
                variant={answers[q.key] === n ? 'default' : 'outline'}
                role="radio"
                aria-checked={answers[q.key] === n}
                aria-label={t('my.rating', { value: n })}
                onClick={() => set(q.key, n)}
              >
                {n}
              </Button>
            ))}
          </div>
        </fieldset>
      );
    }
    return (
      <Field key={q.key} id={id} label={title}>
        <Select
          id={id}
          value={answers[q.key] === undefined ? '' : String(answers[q.key])}
          onChange={(e) =>
            set(
              q.key,
              q.type === 'YES_NO'
                ? e.target.value === ''
                  ? undefined
                  : e.target.value === 'true'
                : e.target.value,
            )
          }
        >
          <option value="">{t('picker.choose')}</option>
          {q.type === 'YES_NO' ? (
            <>
              <option value="true">{t('my.yes')}</option>
              <option value="false">{t('my.no')}</option>
            </>
          ) : (
            (q.choices ?? []).map((c) => (
              <option key={c.value} value={c.value}>
                {label(c.labels)}
              </option>
            ))
          )}
        </Select>
      </Field>
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={`${label(task.questionnaire)} — ${task.courseTitle}`}
        description={t('my.evaluationIntro', { name: task.employeeName })}
        closeLabel={tc('close')}
        className="max-w-xl"
      >
        <div className="space-y-4">{task.questions.map(field)}</div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={missing.length > 0 || submit.isPending} onClick={() => submit.mutate()}>
            {t('my.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
