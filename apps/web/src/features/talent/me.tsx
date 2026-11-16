'use client';

import {
  type FeedbackTask,
  MOBILITY_HORIZONS,
  MOBILITY_TYPES,
  type MobilityWish,
  answerIssues,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { QuestionInput } from '@/features/performance/review-page';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { talentApi, talentKeys } from './api';

export function WishDialog({ wish, onClose }: { wish: MobilityWish | null; onClose: () => void }) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [v, setV] = useState({
    type: wish?.type ?? 'FUNCTIONAL',
    targetText: wish?.targetText ?? '',
    location: wish?.location ?? '',
    horizon: wish?.horizon ?? 'ONE_YEAR',
    comment: wish?.comment ?? '',
  });
  const save = useMutation({
    mutationFn: () =>
      talentApi.saveWish(wish?.id ?? null, {
        type: v.type,
        targetText: v.targetText.trim() || null,
        location: v.location.trim() || null,
        horizon: v.horizon,
        comment: v.comment.trim() || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: talentKeys.myWishes });
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('mobility.dialogTitle')}
        description={t('mobility.intro')}
        closeLabel={tc('close')}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="wish-type" label={t('mobility.type')}>
              <Select
                id="wish-type"
                value={v.type}
                onChange={(e) => setV({ ...v, type: e.target.value as typeof v.type })}
              >
                {MOBILITY_TYPES.map((x) => (
                  <option key={x} value={x}>
                    {t(`mobility.types.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="wish-horizon" label={t('mobility.horizon')}>
              <Select
                id="wish-horizon"
                value={v.horizon}
                onChange={(e) => setV({ ...v, horizon: e.target.value as typeof v.horizon })}
              >
                {MOBILITY_HORIZONS.map((x) => (
                  <option key={x} value={x}>
                    {t(`mobility.horizons.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="wish-target" label={t('mobility.target')}>
              <Input
                id="wish-target"
                maxLength={200}
                value={v.targetText}
                onChange={(e) => setV({ ...v, targetText: e.target.value })}
              />
            </Field>
            <Field id="wish-location" label={t('mobility.location')}>
              <Input
                id="wish-location"
                maxLength={200}
                value={v.location}
                onChange={(e) => setV({ ...v, location: e.target.value })}
              />
            </Field>
          </div>
          <Field id="wish-comment" label={t('mobility.comment')}>
            <Textarea
              id="wish-comment"
              rows={3}
              maxLength={2000}
              value={v.comment}
              onChange={(e) => setV({ ...v, comment: e.target.value })}
            />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {tc('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function WishSummary({ wish }: { wish: MobilityWish }) {
  const t = useTranslations('talent');
  const label = useLabel();
  return (
    <span className="block space-y-0.5">
      <span className="block font-medium">
        {t(`mobility.types.${wish.type}`)} · {t(`mobility.horizons.${wish.horizon}`)}
      </span>
      <span className="block text-sm text-muted-foreground">
        {[wish.job ? label(wish.job.labels) : wish.targetText, wish.location]
          .filter(Boolean)
          .join(' · ') || '—'}
      </span>
      {wish.comment && <span className="block whitespace-pre-line text-sm">{wish.comment}</span>}
      {wish.managerComment && (
        <span className="block text-sm">
          <strong>{t('mobility.managerOpinion')} :</strong> {wish.managerComment}
        </span>
      )}
    </span>
  );
}

function MyWishesCard() {
  const t = useTranslations('talent');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const wishes = useQuery({ queryKey: talentKeys.myWishes, queryFn: talentApi.myWishes });
  const [edit, setEdit] = useState<MobilityWish | null | 'new'>(null);
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('mobility.mine')}</CardTitle>
        <Button size="sm" onClick={() => setEdit('new')}>
          <Plus aria-hidden />
          {t('mobility.new')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {(wishes.data ?? []).length === 0 && (
          <p className="text-sm text-muted-foreground">{t('mobility.empty')}</p>
        )}
        <ul className="divide-y">
          {(wishes.data ?? []).map((w) => (
            <li key={w.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <WishSummary wish={w} />
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone={w.status === 'ACTIVE' ? 'success' : 'neutral'}>
                  {t(`mobility.status.${w.status}`)}
                </Badge>
                {w.canEdit && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => setEdit(w)}>
                      {t('edit')}
                    </Button>
                    <ConfirmDialog
                      title={t('mobility.withdrawTitle')}
                      description={t('mobility.withdrawIntro')}
                      confirmLabel={t('mobility.withdraw')}
                      onConfirm={() =>
                        talentApi
                          .withdrawWish(w.id)
                          .then(() =>
                            queryClient.invalidateQueries({ queryKey: talentKeys.myWishes }),
                          )
                          .catch((e: unknown) => {
                            toast.error(errorMessage(e));
                            throw e;
                          })
                      }
                      trigger={(open) => (
                        <Button size="sm" variant="ghost" onClick={open}>
                          {t('mobility.withdraw')}
                        </Button>
                      )}
                    />
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
      {edit && <WishDialog wish={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

/** Questionnaire 360° d'un répondant : brouillon, envoi ou refus */
function AnswerDialog({ task, onClose }: { task: FeedbackTask; onClose: () => void }) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [answers, setAnswers] = useState<Record<string, unknown>>(task.answers ?? {});
  const clean = () =>
    Object.fromEntries(Object.entries(answers).filter(([, v]) => v !== '' && v !== undefined));
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: talentKeys.tasks });
    onClose();
  };
  const save = useMutation({
    mutationFn: (mode: 'draft' | 'submit' | 'decline') =>
      mode === 'decline'
        ? talentApi.decline(task.respondentId)
        : mode === 'submit'
          ? talentApi.submitAnswers(task.respondentId, clean())
          : talentApi.saveAnswers(task.respondentId, clean()),
    onSuccess: (_d, mode) => {
      toast.success(t(mode === 'submit' ? 'feedback.sent' : 'saved'));
      done();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const missing = answerIssues(task.questions, clean()).length > 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('feedback.answerTitle', { name: task.subjectName })}
        description={t(task.anonymous ? 'feedback.anonymousNotice' : 'feedback.namedNotice', {
          relationship: t(`relationship.${task.relationship}`),
        })}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="max-h-[60vh] space-y-4 overflow-y-auto pe-1">
          {task.questions.map((q) => (
            <div key={q.key} className="space-y-1.5">
              <p id={`fb-${q.key}-label`} className="text-sm font-medium">
                {label(q.labels)}
                {q.required && <span className="ms-1 text-warning">*</span>}
              </p>
              <QuestionInput
                id={`fb-${q.key}`}
                q={q}
                value={answers[q.key]}
                readOnly={false}
                onChange={(v) => setAnswers({ ...answers, [q.key]: v })}
              />
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate('decline')}>
            {t('feedback.decline')}
          </Button>
          <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate('draft')}>
            {t('feedback.saveDraft')}
          </Button>
          <Button disabled={save.isPending || missing} onClick={() => save.mutate('submit')}>
            {t('feedback.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FeedbackTasksCard() {
  const t = useTranslations('talent');
  const format = useFormatDate();
  const tasks = useQuery({ queryKey: talentKeys.tasks, queryFn: talentApi.tasks });
  const [open, setOpen] = useState<FeedbackTask | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('feedback.toAnswer')}</CardTitle>
      </CardHeader>
      <CardContent>
        {(tasks.data ?? []).length === 0 && (
          <p className="text-sm text-muted-foreground">{t('feedback.noTask')}</p>
        )}
        <ul className="divide-y">
          {(tasks.data ?? []).map((x) => (
            <li
              key={x.respondentId}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <span>
                <span className="block font-medium">{x.subjectName}</span>
                <span className="block text-xs text-muted-foreground">
                  {t(`relationship.${x.relationship}`)} ·{' '}
                  {t('feedback.dueOn', { date: format.date(x.dueDate) })}
                </span>
              </span>
              {x.status === 'PENDING' ? (
                <Button size="sm" onClick={() => setOpen(x)}>
                  {t('feedback.answer')}
                </Button>
              ) : (
                <Badge tone={x.status === 'SUBMITTED' ? 'success' : 'neutral'}>
                  {t(`respondentStatus.${x.status}`)}
                </Badge>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
      {open && <AnswerDialog task={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function MyFeedbackCard() {
  const t = useTranslations('talent');
  const label = useLabel();
  const format = useFormatDate();
  const mine = useQuery({
    queryKey: talentKeys.feedback('mine'),
    queryFn: () => talentApi.feedback('mine'),
  });
  const closed = (mine.data ?? []).filter((r) => r.status === 'CLOSED');
  if (!closed.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('feedback.myResults')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {closed.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span>
                <span className="block font-medium">{label(r.template.labels)}</span>
                <span className="block text-xs text-muted-foreground">
                  {t('feedback.closedOn', { date: format.date(r.closedAt) })} ·{' '}
                  {t('feedback.answers', { count: r.counts.submitted })}
                </span>
              </span>
              <Link
                href={`/app/talent/feedback/${r.id}`}
                className="text-sm text-link underline-offset-4 hover:underline"
              >
                {t('feedback.seeResults')}
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Ce qui me concerne : mes souhaits de mobilité, mes questionnaires 360°, mes résultats */
export function MePanel() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <MyWishesCard />
      <FeedbackTasksCard />
      <MyFeedbackCard />
    </div>
  );
}
