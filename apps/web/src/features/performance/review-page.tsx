'use client';

import {
  DEVELOPMENT_ACTION_STATUSES,
  DEVELOPMENT_ACTION_TYPES,
  type Objective,
  type Question,
  type ReviewAnswers,
  type ReviewDetail,
  REVIEW_INTERVIEW_MODES,
  type ReviewSection,
  missingAnswers,
  reviewInterviewReportComplete,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Check, Plus, Send, Trash2, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { trainingApi, trainingKeys } from '@/features/training/api';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { performanceApi, performanceKeys } from './api';
import { REVIEW_TONE } from './reviews-table';

const STEPS = [
  'OBJECTIVES_SETTING',
  'OBJECTIVES_VALIDATION',
  'OBJECTIVES_VALIDATED',
  'SELF_ASSESSMENT',
  'MANAGER_REVIEW',
  'HR_REVIEW',
  'SIGNATURE',
  'COMPLETED',
] as const;
const OBJECTIVE_STEPS: readonly string[] = [
  'OBJECTIVES_SETTING',
  'OBJECTIVES_VALIDATION',
  'OBJECTIVES_VALIDATED',
];

type Party = 'SELF' | 'MANAGER';

/** Valeur d'une question (lecture ou saisie) */
export function QuestionInput({
  q,
  value,
  onChange,
  readOnly,
  id,
}: {
  q: Question;
  value: unknown;
  onChange: (v: unknown) => void;
  readOnly: boolean;
  id: string;
}) {
  const t = useTranslations('training');
  const label = useLabel();
  if (readOnly) {
    const shown =
      value === undefined || value === null || value === ''
        ? '—'
        : q.type === 'YES_NO'
          ? t(value ? 'my.yes' : 'my.no')
          : q.type === 'CHOICE'
            ? label(q.choices?.find((c) => c.value === value)?.labels, String(value))
            : q.type === 'RATING'
              ? `${String(value)} / 5`
              : String(value);
    return <span className="whitespace-pre-line text-sm">{shown}</span>;
  }
  if (q.type === 'TEXT')
    return (
      <Textarea
        id={id}
        rows={3}
        maxLength={4000}
        value={(value as string) ?? ''}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  if (q.type === 'RATING')
    return (
      <div className="flex gap-1.5" role="radiogroup" aria-labelledby={`${id}-label`}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Button
            key={n}
            type="button"
            size="sm"
            role="radio"
            aria-checked={value === n}
            variant={value === n ? 'default' : 'outline'}
            onClick={() => onChange(n)}
          >
            {n}
          </Button>
        ))}
      </div>
    );
  return (
    <Select
      id={id}
      value={value === undefined ? '' : String(value)}
      onChange={(e) =>
        onChange(
          q.type === 'YES_NO'
            ? e.target.value === ''
              ? undefined
              : e.target.value === 'true'
            : e.target.value || undefined,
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
  );
}

export function ReviewPage({ id }: { id: string }) {
  const t = useTranslations('performance');
  const tt = useTranslations('training');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: performanceKeys.review(id),
    queryFn: () => performanceApi.review(id),
  });
  const r = query.data;
  const party: Party | null = r?.can.selfAssess ? 'SELF' : r?.can.managerReview ? 'MANAGER' : null;
  const [answers, setAnswers] = useState<ReviewAnswers>({});
  const [comment, setComment] = useState('');
  const [returning, setReturning] = useState(false);
  useEffect(() => {
    if (!r) return;
    setAnswers(
      (party === 'SELF' ? r.selfAnswers : party === 'MANAGER' ? r.managerAnswers : null) ?? {},
    );
  }, [r?.id, party, r?.status]);
  const apply = (d: ReviewDetail) => {
    queryClient.setQueryData(performanceKeys.review(id), d);
    void queryClient.invalidateQueries({ queryKey: ['tenant', 'performance', 'reviews'] });
  };
  const run = useMutation({
    mutationFn: (fn: () => Promise<ReviewDetail>) => fn(),
    onSuccess: (d) => {
      apply(d);
      toast.success(t('saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  if (!r) return <p className="text-sm text-muted-foreground">{t('loading')}</p>;

  const p = party === 'SELF' ? 'self' : 'manager';
  const setSection = (key: string, patch: Partial<ReviewAnswers[string]>) =>
    setAnswers((a) => ({ ...a, [key]: { ...(a[key] ?? {}), ...patch } }));
  const missing = party
    ? missingAnswers(
        r.sections,
        party,
        answers,
        r.objectives.map((o) => o.id),
        party === 'SELF' && r.steps.objectivesByEmployee,
      )
    : [];
  // Processus ADR-086 : compte rendu d'entretien enregistré avant l'envoi du manager
  const interviewMissing =
    party === 'MANAGER' &&
    r.steps.objectivesByEmployee &&
    !reviewInterviewReportComplete(r.interview.report);
  const saveDraft = () => run.mutate(() => performanceApi.saveAnswers(id, p, answers));
  const submit = () =>
    run.mutate(async () => {
      await performanceApi.saveAnswers(id, p, answers);
      return performanceApi.submit(id, p);
    });
  const steps = STEPS.filter(
    (s) =>
      (!OBJECTIVE_STEPS.includes(s) || r.steps.objectivesByEmployee) &&
      (s !== 'SELF_ASSESSMENT' || r.steps.selfAssessment) &&
      (s !== 'HR_REVIEW' || r.steps.hrReview) &&
      (s !== 'SIGNATURE' || r.steps.signature),
  );
  const current = steps.indexOf(r.status as (typeof steps)[number]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${t('review.title')} — ${r.employeeName}`}
        subtitle={`${label(r.campaignLabels)} (${r.year}) · ${label(r.templateLabels)} · ${t('reviews.evaluator')} : ${r.evaluatorName ?? t('reviews.noEvaluator')} · ${t('reviews.due')} ${format.date(r.dueDate)}`}
        actions={
          <Link href="/app/performance" className={buttonVariants({ variant: 'outline' })}>
            {t('back')}
          </Link>
        }
      />
      <ol className="flex flex-wrap gap-2" aria-label={t('review.steps')}>
        {steps.map((s, i) => (
          <li key={s}>
            <Badge
              tone={
                r.status === 'CANCELLED'
                  ? 'neutral'
                  : i < current
                    ? 'success'
                    : i === current
                      ? (REVIEW_TONE[s] ?? 'warning')
                      : 'neutral'
              }
              aria-current={i === current ? 'step' : undefined}
            >
              {i + 1}. {t(`status.${s}`)}
            </Badge>
          </li>
        ))}
        {r.status === 'CANCELLED' && (
          <li>
            <Badge tone="destructive">{t('status.CANCELLED')}</Badge>
          </li>
        )}
      </ol>
      {party && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm">
          {t(
            party === 'SELF'
              ? r.steps.objectivesByEmployee
                ? 'review.selfIntroProcess'
                : 'review.selfIntro'
              : r.steps.objectivesByEmployee
                ? 'review.managerIntroProcess'
                : 'review.managerIntro',
          )}
        </p>
      )}
      {r.can.submitObjectives && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm">{t('review.objectivesIntro')}</p>
      )}
      {r.status === 'OBJECTIVES_SETTING' && r.objectivesReturnComment && (
        <p
          className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm"
          role="status"
        >
          {t('review.returnedComment', { comment: r.objectivesReturnComment })}
        </p>
      )}
      {r.can.validateObjectives && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm">{t('review.validateIntro')}</p>
      )}
      {r.status === 'OBJECTIVES_VALIDATED' && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm" role="status">
          {r.selfAssessmentOpensOn
            ? t('review.opensOn', { date: format.date(r.selfAssessmentOpensOn) })
            : t('review.objectivesValidated')}
        </p>
      )}
      {r.status === 'SIGNATURE' && r.role.employee && !r.role.evaluator && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm">{t('review.signIntro')}</p>
      )}

      {r.sections.map((s) => (
        <SectionCard
          key={s.key}
          review={r}
          section={s}
          party={party}
          answers={answers}
          setSection={setSection}
          onChange={apply}
        />
      ))}

      {(r.steps.objectivesByEmployee ||
        r.interview.scheduledAt ||
        r.interview.report ||
        r.can.planInterview) && <InterviewCard review={r} onChange={apply} />}

      {r.hrComment && (
        <Card>
          <CardHeader>
            <CardTitle>{t('review.hrComment')}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-line text-sm">{r.hrComment}</p>
          </CardContent>
        </Card>
      )}
      {r.employeeComment && (
        <Card>
          <CardHeader>
            <CardTitle>{t('review.employeeComment')}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-line text-sm">{r.employeeComment}</p>
          </CardContent>
        </Card>
      )}
      {(r.signedByEmployeeAt || r.signedByManagerAt) && (
        <p className="text-sm text-muted-foreground">
          {r.signedByEmployeeAt &&
            t('review.signedEmployee', { date: format.dateTime(r.signedByEmployeeAt) })}{' '}
          {r.signedByManagerAt &&
            t('review.signedManager', { date: format.dateTime(r.signedByManagerAt) })}
        </p>
      )}

      <div className="sticky bottom-0 z-10 flex flex-wrap items-end gap-2 border-t bg-background/95 py-3 backdrop-blur">
        {party && (
          <>
            <Button variant="outline" disabled={run.isPending} onClick={saveDraft}>
              {t('review.saveDraft')}
            </Button>
            <Button
              disabled={run.isPending || missing.length > 0 || interviewMissing}
              onClick={submit}
            >
              <Send aria-hidden />
              {t(party === 'SELF' ? 'review.submitSelf' : 'review.submitManager')}
            </Button>
            {missing.length > 0 && (
              <span className="text-xs text-muted-foreground">
                {t('review.missing', { count: missing.length })}
              </span>
            )}
            {interviewMissing && (
              <span className="text-xs text-muted-foreground">{t('review.interviewMissing')}</span>
            )}
          </>
        )}
        {r.can.submitObjectives && (
          <Button
            disabled={run.isPending || r.objectives.length === 0}
            onClick={() => run.mutate(() => performanceApi.submitObjectives(id))}
          >
            <Send aria-hidden />
            {t('review.submitObjectives')}
          </Button>
        )}
        {r.can.validateObjectives && (
          <>
            {r.employeeHasAccount && (
              <Button variant="outline" disabled={run.isPending} onClick={() => setReturning(true)}>
                <Undo2 aria-hidden />
                {t('review.returnObjectives')}
              </Button>
            )}
            <Button
              disabled={
                run.isPending ||
                r.objectives.length === 0 ||
                r.objectives.reduce((sum, o) => sum + o.weight, 0) !== 100
              }
              onClick={() => run.mutate(() => performanceApi.validateObjectives(id))}
            >
              <Check aria-hidden />
              {t('review.validateObjectives')}
            </Button>
          </>
        )}
        {r.can.hrReview && (
          <>
            <Field id="hr-comment" label={t('review.hrComment')} className="min-w-64 flex-1">
              <Input
                id="hr-comment"
                maxLength={4000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
            <Button
              variant="outline"
              disabled={run.isPending}
              onClick={() => run.mutate(() => performanceApi.hr(id, 'RETURN', comment || null))}
            >
              {t('review.return')}
            </Button>
            <Button
              disabled={run.isPending}
              onClick={() => run.mutate(() => performanceApi.hr(id, 'APPROVE', comment || null))}
            >
              <Check aria-hidden />
              {t('review.approve')}
            </Button>
          </>
        )}
        {r.can.sign && (
          <>
            {r.role.employee && (
              <Field id="sign-comment" label={t('review.yourComment')} className="min-w-64 flex-1">
                <Textarea
                  id="sign-comment"
                  rows={2}
                  maxLength={4000}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
              </Field>
            )}
            <Button
              disabled={run.isPending}
              onClick={() => run.mutate(() => performanceApi.sign(id, comment || null))}
            >
              {t('review.sign')}
            </Button>
          </>
        )}
        {r.can.assignEvaluator && <EvaluatorPicker review={r} onDone={apply} />}
        {!party &&
          !r.can.hrReview &&
          !r.can.sign &&
          !r.can.submitObjectives &&
          !r.can.validateObjectives &&
          r.status !== 'COMPLETED' &&
          r.status !== 'CANCELLED' && (
            <span className="text-sm text-muted-foreground">
              {t('review.waiting', { step: t(`status.${r.status}`) })}
            </span>
          )}
      </div>
      <span className="sr-only">{tt('loading')}</span>
      {returning && (
        <ReturnObjectivesDialog
          onClose={() => setReturning(false)}
          onSend={(text) =>
            run.mutate(() => performanceApi.returnObjectives(id, text), {
              onSuccess: () => setReturning(false),
            })
          }
          pending={run.isPending}
        />
      )}
    </div>
  );
}

/** Renvoi des objectifs au collaborateur : commentaire obligatoire */
function ReturnObjectivesDialog({
  onClose,
  onSend,
  pending,
}: {
  onClose: () => void;
  onSend: (comment: string) => void;
  pending: boolean;
}) {
  const t = useTranslations('performance');
  const tc = useTranslations('common');
  const [text, setText] = useState('');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('review.returnObjectives')} closeLabel={tc('close')}>
        <Field id="return-comment" label={`${t('review.returnComment')} *`}>
          <Textarea
            id="return-comment"
            rows={4}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!text.trim() || pending} onClick={() => onSend(text.trim())}>
            {t('review.returnObjectives')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Valeur d'un champ date-heure locale (AAAA-MM-JJTHH:MM) à partir d'un instant ISO */
const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * Entretien d'évaluation (ADR-086) : planification par le manager (le collaborateur est
 * prévenu), puis compte rendu pendant son évaluation ; le collaborateur le lit à la signature.
 */
function InterviewCard({
  review: r,
  onChange,
}: {
  review: ReviewDetail;
  onChange: (d: ReviewDetail) => void;
}) {
  const t = useTranslations('performance');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const iv = r.interview;
  const [plan, setPlan] = useState({
    scheduledAt: toLocalInput(iv.scheduledAt),
    mode: iv.mode ?? 'ON_SITE',
    location: iv.location ?? '',
  });
  const report = iv.report;
  const [d, setD] = useState({
    heldOn: report?.heldOn ?? '',
    mode: report?.mode ?? iv.mode ?? 'ON_SITE',
    durationMinutes: report?.durationMinutes ? String(report.durationMinutes) : '',
    summary: report?.summary ?? '',
    strengths: report?.strengths ?? '',
    improvements: report?.improvements ?? '',
    wishes: report?.wishes ?? '',
  });
  const done = (data: ReviewDetail) => {
    onChange(data);
    toast.success(t('saved'));
  };
  const planMutation = useMutation({
    mutationFn: () =>
      performanceApi.planInterview(r.id, {
        scheduledAt: new Date(plan.scheduledAt).toISOString(),
        mode: plan.mode,
        location: plan.location.trim() || null,
      }),
    onSuccess: done,
    onError: (error) => toast.error(errorMessage(error)),
  });
  const reportMutation = useMutation({
    mutationFn: () =>
      performanceApi.saveInterview(r.id, {
        heldOn: d.heldOn || null,
        mode: d.mode,
        durationMinutes: d.durationMinutes ? Number(d.durationMinutes) : null,
        summary: d.summary,
        strengths: d.strengths,
        improvements: d.improvements,
        wishes: d.wishes,
      }),
    onSuccess: done,
    onError: (error) => toast.error(errorMessage(error)),
  });
  const modeSelect = (id: string, value: string, set: (v: string) => void) => (
    <Select id={id} value={value} onChange={(e) => set(e.target.value)}>
      {REVIEW_INTERVIEW_MODES.map((m) => (
        <option key={m} value={m}>
          {t(`interview.modes.${m}`)}
        </option>
      ))}
    </Select>
  );
  const text = (key: 'summary' | 'strengths' | 'improvements' | 'wishes', rows: number) => (
    <Field
      id={`iv-${key}`}
      label={`${t(`interview.${key}`)}${key === 'summary' ? ' *' : ''}`}
      hint={key === 'wishes' ? t('interview.wishesHint') : undefined}
    >
      <Textarea
        id={`iv-${key}`}
        rows={rows}
        maxLength={key === 'summary' ? 8000 : 4000}
        value={d[key]}
        onChange={(e) => setD({ ...d, [key]: e.target.value })}
      />
    </Field>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarClock aria-hidden className="size-4" />
          {t('interview.title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p role="status">
          {iv.scheduledAt
            ? t('interview.plannedOn', {
                date: format.dateTime(iv.scheduledAt),
                mode: t(`interview.modes.${iv.mode ?? 'ON_SITE'}`),
              }) + (iv.location ? ` — ${iv.location}` : '')
            : t('interview.notPlanned')}
        </p>
        {r.can.planInterview && (
          <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)_auto]">
            <Field id="iv-at" label={t('interview.scheduledAt')}>
              <Input
                id="iv-at"
                type="datetime-local"
                value={plan.scheduledAt}
                onChange={(e) => setPlan({ ...plan, scheduledAt: e.target.value })}
              />
            </Field>
            <Field id="iv-plan-mode" label={t('interview.mode')}>
              {modeSelect('iv-plan-mode', plan.mode, (v) =>
                setPlan({ ...plan, mode: v as typeof plan.mode }),
              )}
            </Field>
            <Field id="iv-location" label={t('interview.location')}>
              <Input
                id="iv-location"
                maxLength={300}
                value={plan.location}
                onChange={(e) => setPlan({ ...plan, location: e.target.value })}
              />
            </Field>
            <Button
              variant="outline"
              disabled={!plan.scheduledAt || planMutation.isPending}
              onClick={() => planMutation.mutate()}
            >
              {iv.scheduledAt ? t('interview.reschedule') : t('interview.schedule')}
            </Button>
          </div>
        )}
        {r.can.reportInterview ? (
          <div className="space-y-3 border-t pt-4">
            <p className="font-medium">{t('interview.report')}</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field id="iv-held" label={`${t('interview.heldOn')} *`}>
                <Input
                  id="iv-held"
                  type="date"
                  value={d.heldOn}
                  onChange={(e) => setD({ ...d, heldOn: e.target.value })}
                />
              </Field>
              <Field id="iv-mode" label={`${t('interview.mode')} *`}>
                {modeSelect('iv-mode', d.mode, (v) => setD({ ...d, mode: v as typeof d.mode }))}
              </Field>
              <Field id="iv-duration" label={t('interview.duration')}>
                <Input
                  id="iv-duration"
                  inputMode="numeric"
                  value={d.durationMinutes}
                  onChange={(e) =>
                    setD({ ...d, durationMinutes: e.target.value.replace(/[^0-9]/g, '') })
                  }
                />
              </Field>
            </div>
            {text('summary', 4)}
            <div className="grid gap-3 md:grid-cols-2">
              {text('strengths', 3)}
              {text('improvements', 3)}
            </div>
            {text('wishes', 2)}
            <Button
              variant="outline"
              disabled={reportMutation.isPending}
              onClick={() => reportMutation.mutate()}
            >
              {t('interview.saveReport')}
            </Button>
          </div>
        ) : report ? (
          <dl className="grid gap-x-6 gap-y-2 border-t pt-4 sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">{t('interview.heldOn')}</dt>
            <dd>
              {format.date(report.heldOn)}
              {report.mode && ` · ${t(`interview.modes.${report.mode}`)}`}
              {report.durationMinutes &&
                ` · ${t('interview.minutes', { count: report.durationMinutes })}`}
            </dd>
            {(['summary', 'strengths', 'improvements', 'wishes'] as const)
              .filter((k) => report[k])
              .map((k) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{t(`interview.${k}`)}</dt>
                  <dd className="whitespace-pre-line">{report[k]}</dd>
                </div>
              ))}
          </dl>
        ) : null}
        <span className="sr-only">{tc('loading')}</span>
      </CardContent>
    </Card>
  );
}

function SectionCard({
  review: r,
  section: s,
  party,
  answers,
  setSection,
  onChange,
}: {
  review: ReviewDetail;
  section: ReviewSection;
  party: Party | null;
  answers: ReviewAnswers;
  setSection: (key: string, patch: Partial<ReviewAnswers[string]>) => void;
  onChange: (d: ReviewDetail) => void;
}) {
  const t = useTranslations('performance');
  const tt = useTranslations('training');
  const label = useLabel();
  const skills = useQuery({
    queryKey: trainingKeys.skills,
    queryFn: trainingApi.skills,
    enabled: s.type === 'SKILLS',
  });
  const mine = answers[s.key] ?? {};
  const self = r.selfAnswers?.[s.key];
  const manager = r.managerAnswers?.[s.key];
  return (
    <Card>
      <CardHeader>
        <CardTitle>{label(s.labels)}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {s.type === 'QUESTIONS' &&
          s.questions.map((q) => {
            const selfEditable = party === 'SELF' && s.answeredBy !== 'MANAGER';
            const managerEditable = party === 'MANAGER' && s.answeredBy !== 'SELF';
            const qid = `${s.key}-${q.key}`;
            return (
              <div key={q.key} className="space-y-2">
                <p id={`${qid}-label`} className="text-sm font-medium">
                  {label(q.labels)}
                  {q.required ? ' *' : ''}
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  {s.answeredBy !== 'MANAGER' && (
                    <div className="space-y-1">
                      <p className="text-xs text-muted-foreground">{t('review.selfColumn')}</p>
                      <QuestionInput
                        id={`${qid}-self`}
                        q={q}
                        readOnly={!selfEditable}
                        value={selfEditable ? mine.questions?.[q.key] : self?.questions?.[q.key]}
                        onChange={(v) =>
                          setSection(s.key, {
                            questions: { ...(mine.questions ?? {}), [q.key]: v as never },
                          })
                        }
                      />
                    </div>
                  )}
                  {s.answeredBy !== 'SELF' && (r.managerAnswers || managerEditable) && (
                    <div className="space-y-1">
                      <p className="text-xs text-muted-foreground">{t('review.managerColumn')}</p>
                      <QuestionInput
                        id={`${qid}-mgr`}
                        q={q}
                        readOnly={!managerEditable}
                        value={
                          managerEditable ? mine.questions?.[q.key] : manager?.questions?.[q.key]
                        }
                        onChange={(v) =>
                          setSection(s.key, {
                            questions: { ...(mine.questions ?? {}), [q.key]: v as never },
                          })
                        }
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        {s.type === 'SKILLS' && (
          <table className="w-full text-sm">
            <caption className="sr-only">{label(s.labels)}</caption>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1 text-start font-medium">
                  {tt('catalog.skill')}
                </th>
                <th scope="col" className="py-1 text-start font-medium">
                  {t('review.expected')}
                </th>
                <th scope="col" className="py-1 text-start font-medium">
                  {t('review.selfColumn')}
                </th>
                <th scope="col" className="py-1 text-start font-medium">
                  {t('review.managerColumn')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {s.skills.map((k) => {
                const name = label(
                  skills.data?.find((x) => x.id === k.skillId)?.labels,
                  k.skillId.slice(0, 8),
                );
                const levelSelect = (value: number | undefined) => (
                  <Select
                    aria-label={name}
                    value={value ?? ''}
                    onChange={(e) =>
                      setSection(s.key, {
                        skills: { ...(mine.skills ?? {}), [k.skillId]: Number(e.target.value) },
                      })
                    }
                  >
                    <option value="">—</option>
                    {[1, 2, 3, 4].map((l) => (
                      <option key={l} value={l}>
                        {tt(`skills.levels.${l}`)}
                      </option>
                    ))}
                  </Select>
                );
                const shown = (v: number | undefined) => (v ? tt(`skills.levels.${v}`) : '—');
                return (
                  <tr key={k.skillId}>
                    <td className="py-1.5">{name}</td>
                    <td className="py-1.5">{tt(`skills.levels.${k.expectedLevel}`)}</td>
                    <td className="py-1.5">
                      {party === 'SELF'
                        ? levelSelect(mine.skills?.[k.skillId])
                        : shown(self?.skills?.[k.skillId])}
                    </td>
                    <td className="py-1.5">
                      {party === 'MANAGER'
                        ? levelSelect(mine.skills?.[k.skillId])
                        : shown(manager?.skills?.[k.skillId])}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {(s.type === 'OBJECTIVES' || s.type === 'NEXT_OBJECTIVES') && (
          <ObjectivesEditor
            review={r}
            next={s.type === 'NEXT_OBJECTIVES'}
            sectionKey={s.key}
            party={party}
            answers={mine}
            setSection={setSection}
            onChange={onChange}
          />
        )}
        {s.type === 'DEVELOPMENT' && <ActionsEditor review={r} onChange={onChange} />}
        {s.type === 'OVERALL' && (
          <div className="space-y-3">
            {party === 'MANAGER' ? (
              <>
                <Field id={`${s.key}-rating`} label={`${t('review.rating')} *`}>
                  <Select
                    id={`${s.key}-rating`}
                    value={mine.rating ?? ''}
                    onChange={(e) =>
                      setSection(s.key, { rating: Number(e.target.value) || undefined })
                    }
                  >
                    <option value="">{tt('picker.choose')}</option>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {t(`ratings.${n}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field id={`${s.key}-comment`} label={t('review.managerComment')}>
                  <Textarea
                    id={`${s.key}-comment`}
                    rows={4}
                    maxLength={4000}
                    value={mine.comment ?? ''}
                    onChange={(e) => setSection(s.key, { comment: e.target.value })}
                  />
                </Field>
              </>
            ) : r.managerAnswers ? (
              <>
                <p className="text-sm">
                  <span className="font-medium">{t('review.rating')} :</span>{' '}
                  {manager?.rating ? t(`ratings.${manager.rating}`) : '—'}
                </p>
                {manager?.comment && (
                  <p className="whitespace-pre-line text-sm">{manager.comment}</p>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t('review.notYet')}</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ObjectivesEditor({
  review: r,
  next,
  sectionKey,
  party,
  answers,
  setSection,
  onChange,
}: {
  review: ReviewDetail;
  next: boolean;
  sectionKey: string;
  party: Party | null;
  answers: ReviewAnswers[string];
  setSection: (key: string, patch: Partial<ReviewAnswers[string]>) => void;
  onChange: (d: ReviewDetail) => void;
}) {
  const t = useTranslations('performance');
  const tt = useTranslations('training');
  const errorMessage = useApiErrorMessage();
  const list = next ? r.nextObjectives : r.objectives;
  const total = list.reduce((s, o) => s + o.weight, 0);
  // Objectifs de l'année : aussi le collaborateur pendant son auto-évaluation
  const canEdit = next ? r.can.editNextObjectives : r.can.editObjectives;
  const [editing, setEditing] = useState<Objective | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (oid: string) => performanceApi.removeObjective(r.id, oid),
    onSuccess: onChange,
    onError: (error) => toast.error(errorMessage(error)),
  });
  const rateable = !next && party === 'MANAGER';
  return (
    <div className="space-y-3">
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('review.noObjective')}</p>
      ) : (
        <ul className="divide-y">
          {list.map((o) => {
            const self = r.selfAnswers?.[sectionKey]?.objectives?.[o.id];
            return (
              <li key={o.id} className="space-y-2 py-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {o.title} <span className="text-muted-foreground">· {o.weight} %</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {[
                        o.indicator && `${t('review.indicator')} : ${o.indicator}`,
                        o.target && `${t('review.target')} : ${o.target}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {!next && o.achievement !== null && (
                      <p className="text-xs">
                        {t('review.achievementValue', { value: o.achievement })}
                      </p>
                    )}
                    {party !== 'SELF' && self?.comment && (
                      <p className="whitespace-pre-line text-xs text-muted-foreground">
                        {r.steps.objectivesByEmployee
                          ? t('review.selfRealizations')
                          : t('review.selfColumn')}{' '}
                        : {self.comment}
                      </p>
                    )}
                    {party !== 'SELF' &&
                      self?.achievement !== undefined &&
                      self.achievement !== null && (
                        <p className="text-xs text-muted-foreground">
                          {t('review.selfRate', { value: self.achievement })}
                        </p>
                      )}
                  </div>
                  {canEdit && (
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(o)}>
                        {tt('edit')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={tt('remove')}
                        onClick={() => remove.mutate(o.id)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                  )}
                </div>
                {!next && party === 'SELF' && r.steps.objectivesByEmployee && (
                  <div className="grid gap-2 sm:grid-cols-[1fr_10rem]">
                    <Field id={`obj-real-${o.id}`} label={`${t('review.realizations')} *`}>
                      <Textarea
                        id={`obj-real-${o.id}`}
                        rows={3}
                        maxLength={2000}
                        value={answers.objectives?.[o.id]?.comment ?? ''}
                        onChange={(e) =>
                          setSection(sectionKey, {
                            objectives: {
                              ...(answers.objectives ?? {}),
                              [o.id]: {
                                ...(answers.objectives?.[o.id] ?? {}),
                                comment: e.target.value,
                              },
                            },
                          })
                        }
                      />
                    </Field>
                    <Field id={`obj-rate-${o.id}`} label={`${t('review.selfRateLabel')} *`}>
                      <Input
                        id={`obj-rate-${o.id}`}
                        inputMode="decimal"
                        value={answers.objectives?.[o.id]?.achievement ?? ''}
                        onChange={(e) =>
                          setSection(sectionKey, {
                            objectives: {
                              ...(answers.objectives ?? {}),
                              [o.id]: {
                                ...(answers.objectives?.[o.id] ?? {}),
                                achievement:
                                  e.target.value === ''
                                    ? null
                                    : Math.min(
                                        200,
                                        Math.max(0, Number(e.target.value.replace(',', '.'))),
                                      ),
                              },
                            },
                          })
                        }
                      />
                    </Field>
                  </div>
                )}
                {!next && party === 'SELF' && !r.steps.objectivesByEmployee && (
                  <Field id={`obj-self-${o.id}`} label={t('review.selfObjectiveComment')}>
                    <Input
                      id={`obj-self-${o.id}`}
                      maxLength={2000}
                      value={answers.objectives?.[o.id]?.comment ?? ''}
                      onChange={(e) =>
                        setSection(sectionKey, {
                          objectives: {
                            ...(answers.objectives ?? {}),
                            [o.id]: {
                              ...(answers.objectives?.[o.id] ?? {}),
                              comment: e.target.value,
                            },
                          },
                        })
                      }
                    />
                  </Field>
                )}
                {rateable && (
                  <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                    <Field id={`obj-ach-${o.id}`} label={`${t('review.achievement')} *`}>
                      <Input
                        id={`obj-ach-${o.id}`}
                        inputMode="decimal"
                        value={answers.objectives?.[o.id]?.achievement ?? ''}
                        onChange={(e) =>
                          setSection(sectionKey, {
                            objectives: {
                              ...(answers.objectives ?? {}),
                              [o.id]: {
                                ...(answers.objectives?.[o.id] ?? {}),
                                achievement:
                                  e.target.value === ''
                                    ? null
                                    : Math.min(
                                        200,
                                        Math.max(0, Number(e.target.value.replace(',', '.'))),
                                      ),
                              },
                            },
                          })
                        }
                      />
                    </Field>
                    <Field id={`obj-com-${o.id}`} label={t('review.managerComment')}>
                      <Input
                        id={`obj-com-${o.id}`}
                        maxLength={2000}
                        value={answers.objectives?.[o.id]?.comment ?? ''}
                        onChange={(e) =>
                          setSection(sectionKey, {
                            objectives: {
                              ...(answers.objectives ?? {}),
                              [o.id]: {
                                ...(answers.objectives?.[o.id] ?? {}),
                                comment: e.target.value,
                              },
                            },
                          })
                        }
                      />
                    </Field>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {list.length > 0 && (
          <span
            className={cn('text-xs', total === 100 ? 'text-muted-foreground' : 'text-destructive')}
          >
            {t('review.weights', { total })}
          </span>
        )}
        {canEdit && total < 100 && (
          <span className="text-xs text-muted-foreground">
            {t('review.weightsLeft', { left: 100 - total })}
          </span>
        )}
        {!next && r.objectivesScore !== null && (
          <Badge tone="success">{t('review.score', { value: r.objectivesScore })}</Badge>
        )}
        {canEdit && (
          <Button
            size="sm"
            variant="outline"
            disabled={total >= 100}
            title={total >= 100 ? t('review.weightsFull') : undefined}
            onClick={() => setEditing('new')}
          >
            <Plus aria-hidden />
            {t('review.addObjective')}
          </Button>
        )}
      </div>
      {editing && (
        <ObjectiveDialog
          review={r}
          next={next}
          available={100 - total + (editing === 'new' ? 0 : editing.weight)}
          objective={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={onChange}
        />
      )}
    </div>
  );
}

function ObjectiveDialog({
  review,
  next,
  available,
  objective,
  onClose,
  onSaved,
}: {
  review: ReviewDetail;
  next: boolean;
  /** Pondération encore disponible pour cet objectif (le total ne dépasse pas 100 %) */
  available: number;
  objective: Objective | null;
  onClose: () => void;
  onSaved: (d: ReviewDetail) => void;
}) {
  const t = useTranslations('performance');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [d, setD] = useState({
    title: objective?.title ?? '',
    description: objective?.description ?? '',
    indicator: objective?.indicator ?? '',
    target: objective?.target ?? '',
    weight: String(objective?.weight ?? ''),
  });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: d.title,
        description: d.description || null,
        indicator: d.indicator || null,
        target: d.target || null,
        weight: Number(d.weight),
      };
      return objective
        ? performanceApi.updateObjective(review.id, objective.id, body)
        : performanceApi.addObjective(review.id, { ...body, next });
    },
    onSuccess: (r) => {
      onSaved(r);
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const weight = Number(d.weight);
  const tooHeavy = d.weight !== '' && weight > available;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={objective ? objective.title : t('review.addObjective')}
        closeLabel={tc('close')}
      >
        <div className="space-y-3">
          <Field id="obj-title" label={t('review.objectiveTitle')}>
            <Input
              id="obj-title"
              maxLength={200}
              value={d.title}
              onChange={(e) => setD({ ...d, title: e.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field
              id="obj-weight"
              label={t('review.weight')}
              hint={t('review.weightMax', { max: available })}
              error={tooHeavy ? t('review.weightTooHigh', { max: available }) : undefined}
            >
              <Input
                id="obj-weight"
                inputMode="numeric"
                aria-invalid={tooHeavy || undefined}
                value={d.weight}
                onChange={(e) => setD({ ...d, weight: e.target.value })}
              />
            </Field>
            <Field id="obj-indicator" label={t('review.indicator')}>
              <Input
                id="obj-indicator"
                maxLength={200}
                value={d.indicator}
                onChange={(e) => setD({ ...d, indicator: e.target.value })}
              />
            </Field>
            <Field id="obj-target" label={t('review.target')}>
              <Input
                id="obj-target"
                maxLength={200}
                value={d.target}
                onChange={(e) => setD({ ...d, target: e.target.value })}
              />
            </Field>
          </div>
          <Field id="obj-desc" label={t('review.description')}>
            <Textarea
              id="obj-desc"
              rows={3}
              maxLength={2000}
              value={d.description}
              onChange={(e) => setD({ ...d, description: e.target.value })}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!d.title.trim() || !(weight >= 1 && weight <= available) || save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ActionsEditor({
  review: r,
  onChange,
}: {
  review: ReviewDetail;
  onChange: (d: ReviewDetail) => void;
}) {
  const t = useTranslations('performance');
  const tt = useTranslations('training');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const [open, setOpen] = useState(false);
  const update = useMutation({
    mutationFn: ({ actionId, body }: { actionId: string; body: object }) =>
      performanceApi.updateAction(r.id, actionId, body),
    onSuccess: onChange,
    onError: (error) => toast.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: (actionId: string) => performanceApi.removeAction(r.id, actionId),
    onSuccess: onChange,
    onError: (error) => toast.error(errorMessage(error)),
  });
  const visible = r.actions.filter((a) => a.status !== 'CANCELLED' || !r.can.editActions);
  return (
    <div className="space-y-3">
      {!r.managerAnswers && !r.can.editActions ? (
        <p className="text-sm text-muted-foreground">{t('review.notYet')}</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('review.noAction')}</p>
      ) : (
        <ul className="divide-y">
          {visible.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {a.title}{' '}
                  <span className="text-muted-foreground">· {t(`actionType.${a.type}`)}</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {a.dueDate ? `${t('review.dueDate')} ${format.date(a.dueDate)}` : ''}
                  {a.type === 'TRAINING' && a.trainingRequest !== 'NONE'
                    ? ` · ${t(`trainingLink.${a.trainingRequest}`)}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-1">
                {r.can.updateActionStatus ? (
                  <Select
                    aria-label={t('review.actionStatus')}
                    value={a.status}
                    onChange={(e) =>
                      update.mutate({ actionId: a.id, body: { status: e.target.value } })
                    }
                  >
                    {DEVELOPMENT_ACTION_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {t(`actionStatus.${s}`)}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Badge tone="neutral">{t(`actionStatus.${a.status}`)}</Badge>
                )}
                {r.can.editActions && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={tt('remove')}
                    onClick={() => remove.mutate(a.id)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {r.can.editActions && (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          {t('review.addAction')}
        </Button>
      )}
      {open && <ActionDialog review={r} onClose={() => setOpen(false)} onSaved={onChange} />}
    </div>
  );
}

function ActionDialog({
  review,
  onClose,
  onSaved,
}: {
  review: ReviewDetail;
  onClose: () => void;
  onSaved: (d: ReviewDetail) => void;
}) {
  const t = useTranslations('performance');
  const tt = useTranslations('training');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const [d, setD] = useState({
    type: 'TRAINING' as (typeof DEVELOPMENT_ACTION_TYPES)[number],
    title: '',
    description: '',
    dueDate: '',
    courseId: '',
    reasonId: '',
  });
  const training = d.type === 'TRAINING';
  const courses = useQuery({
    queryKey: trainingKeys.courses(false),
    queryFn: () => trainingApi.courses(false),
    enabled: training,
    retry: false,
  });
  const reasons = useQuery({
    queryKey: trainingKeys.reasons,
    queryFn: trainingApi.reasons,
    enabled: training,
    retry: false,
  });
  const save = useMutation({
    mutationFn: () =>
      performanceApi.addAction(review.id, {
        type: d.type,
        title: d.title,
        description: d.description || null,
        dueDate: d.dueDate || null,
        courseId: training ? d.courseId || null : null,
        reasonId: training ? d.reasonId || null : null,
      }),
    onSuccess: (r) => {
      onSaved(r);
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('review.addAction')}
        description={training ? t('review.trainingActionHint') : undefined}
        closeLabel={tc('close')}
      >
        <div className="space-y-3">
          <Field id="act-type" label={t('review.actionType')}>
            <Select
              id="act-type"
              value={d.type}
              onChange={(e) => setD({ ...d, type: e.target.value as typeof d.type })}
            >
              {DEVELOPMENT_ACTION_TYPES.map((x) => (
                <option key={x} value={x}>
                  {t(`actionType.${x}`)}
                </option>
              ))}
            </Select>
          </Field>
          {training && (
            <>
              <Field id="act-course" label={tt('requests.course')}>
                <Select
                  id="act-course"
                  value={d.courseId}
                  onChange={(e) => {
                    const c = courses.data?.find((x) => x.id === e.target.value);
                    setD({ ...d, courseId: e.target.value, title: c ? c.title : d.title });
                  }}
                >
                  <option value="">{tt('requests.offCatalog')}</option>
                  {(courses.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="act-reason" label={`${tt('requests.reason')} *`}>
                <Select
                  id="act-reason"
                  value={d.reasonId}
                  onChange={(e) => setD({ ...d, reasonId: e.target.value })}
                >
                  <option value="">{tt('picker.choose')}</option>
                  {(reasons.data ?? [])
                    .filter((x) => x.isActive)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {label(x.labels)}
                      </option>
                    ))}
                </Select>
              </Field>
            </>
          )}
          <Field id="act-title" label={t('review.actionTitle')}>
            <Input
              id="act-title"
              maxLength={200}
              value={d.title}
              onChange={(e) => setD({ ...d, title: e.target.value })}
            />
          </Field>
          <Field id="act-due" label={t('review.dueDate')}>
            <Input
              id="act-due"
              type="date"
              value={d.dueDate}
              onChange={(e) => setD({ ...d, dueDate: e.target.value })}
            />
          </Field>
          <Field id="act-desc" label={t('review.description')}>
            <Textarea
              id="act-desc"
              rows={2}
              maxLength={2000}
              value={d.description}
              onChange={(e) => setD({ ...d, description: e.target.value })}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!d.title.trim() || (training && !d.reasonId) || save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EvaluatorPicker({
  review,
  onDone,
}: {
  review: ReviewDetail;
  onDone: (d: ReviewDetail) => void;
}) {
  const t = useTranslations('performance');
  const errorMessage = useApiErrorMessage();
  const users = useQuery({
    queryKey: tenantKeys.users({ limit: 100 }),
    queryFn: () => iamApi.users({ limit: 100 }),
  });
  const [userId, setUserId] = useState('');
  const save = useMutation({
    mutationFn: () => performanceApi.assignEvaluator(review.id, userId),
    onSuccess: (d) => {
      onDone(d);
      toast.success(t('saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <div className="flex items-end gap-2">
      <Field id="evaluator" label={t('review.evaluator')} className="w-64">
        <Select id="evaluator" value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">{review.evaluatorName ?? t('reviews.noEvaluator')}</option>
          {(users.data?.data ?? [])
            .filter((u) => u.status === 'ACTIVE')
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName}
              </option>
            ))}
        </Select>
      </Field>
      <Button variant="outline" disabled={!userId || save.isPending} onClick={() => save.mutate()}>
        {t('review.assign')}
      </Button>
    </div>
  );
}
