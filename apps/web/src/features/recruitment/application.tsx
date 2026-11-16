'use client';

import {
  type Application,
  type ConvertResult,
  type Interview,
  RECOMMENDATIONS,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarPlus, Download, FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useMoney } from '@/features/training/shared';
import { Link } from '@/i18n/navigation';
import { openPdf, saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { recruitmentApi, recruitmentKeys } from './api';
import { ContractTypeSelect, StatusBadge, UserPicker, formatScore } from './shared';

type Act = (fn: () => Promise<Application>) => Promise<Application>;

function useAct(id: string) {
  const t = useTranslations('recruitment');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const m = useMutation({
    mutationFn: (fn: () => Promise<Application>) => fn(),
    onSuccess: (a) => {
      queryClient.setQueryData(recruitmentKeys.application(id), a);
      void queryClient.invalidateQueries({ queryKey: recruitmentKeys.all });
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return { act: m.mutateAsync as Act, pending: m.isPending };
}

function ScheduleDialog({ a, onClose }: { a: Application; onClose: () => void }) {
  const t = useTranslations('recruitment');
  const tc = useTranslations('common');
  const label = useLabel();
  const { act, pending } = useAct(a.id);
  const stages = a.stages.filter((s) => s.kind !== 'HIRED');
  const [v, setV] = useState({
    stage: stages.some((s) => s.code === a.stage) ? a.stage : (stages[0]?.code ?? ''),
    at: '',
    duration: 60,
    location: '',
  });
  const [people, setPeople] = useState<{ id: string; displayName: string }[]>([]);
  const valid = v.stage && v.at && people.length > 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('interviews.schedule')}
        description={t('interviews.scheduleIntro')}
        closeLabel={tc('close')}
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="iv-stage" label={t('fields.stage')}>
              <Select
                id="iv-stage"
                value={v.stage}
                onChange={(e) => setV({ ...v, stage: e.target.value })}
              >
                {stages.map((s) => (
                  <option key={s.code} value={s.code}>
                    {label(s.labels, s.code)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="iv-at" label={t('fields.scheduledAt')}>
              <Input
                id="iv-at"
                type="datetime-local"
                value={v.at}
                onChange={(e) => setV({ ...v, at: e.target.value })}
              />
            </Field>
            <Field id="iv-duration" label={t('fields.duration')}>
              <Input
                id="iv-duration"
                type="number"
                min={15}
                max={480}
                step={15}
                value={v.duration}
                onChange={(e) => setV({ ...v, duration: Number(e.target.value) })}
              />
            </Field>
            <Field id="iv-location" label={t('fields.interviewLocation')}>
              <Input
                id="iv-location"
                maxLength={300}
                value={v.location}
                onChange={(e) => setV({ ...v, location: e.target.value })}
              />
            </Field>
          </div>
          <UserPicker
            id="iv-people"
            label={t('fields.interviewers')}
            selected={people}
            onChange={setPeople}
            multiple
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!valid || pending}
            onClick={() =>
              act(() =>
                recruitmentApi.schedule(a.id, {
                  stage: v.stage,
                  scheduledAt: new Date(v.at).toISOString(),
                  durationMinutes: v.duration,
                  location: v.location.trim() || null,
                  interviewerUserIds: people.map((p) => p.id),
                }),
              ).then(onClose, () => undefined)
            }
          >
            {t('interviews.schedule')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EvaluationForm({ a, interview }: { a: Application; interview: Interview }) {
  const t = useTranslations('recruitment');
  const label = useLabel();
  const { act, pending } = useAct(a.id);
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [recommendation, setRecommendation] = useState('');
  const [comment, setComment] = useState('');
  const complete = a.scorecard.every((c) => ratings[c.key]) && recommendation;
  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      aria-label={t('interviews.evaluate')}
      onSubmit={(e) => {
        e.preventDefault();
        void act(() =>
          recruitmentApi.evaluate(interview.id, {
            ratings,
            recommendation,
            comment: comment.trim() || null,
          }),
        ).catch(() => undefined);
      }}
    >
      <p className="text-sm font-medium">{t('interviews.evaluate')}</p>
      <p className="text-xs text-muted-foreground">{t('interviews.evaluateHint')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {a.scorecard.map((c) => (
          <Field key={c.key} id={`ev-${interview.id}-${c.key}`} label={label(c.labels, c.key)}>
            <Select
              id={`ev-${interview.id}-${c.key}`}
              value={ratings[c.key] ?? ''}
              onChange={(e) => setRatings({ ...ratings, [c.key]: Number(e.target.value) })}
            >
              <option value="">—</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {t(`rating.${n}`)}
                </option>
              ))}
            </Select>
          </Field>
        ))}
        <Field id={`ev-${interview.id}-rec`} label={t('fields.recommendation')}>
          <Select
            id={`ev-${interview.id}-rec`}
            value={recommendation}
            onChange={(e) => setRecommendation(e.target.value)}
          >
            <option value="">—</option>
            {RECOMMENDATIONS.map((r) => (
              <option key={r} value={r}>
                {t(`recommendation.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field id={`ev-${interview.id}-comment`} label={t('fields.comment')}>
        <Textarea
          id={`ev-${interview.id}-comment`}
          maxLength={3000}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </Field>
      <Button type="submit" size="sm" disabled={!complete || pending}>
        {t('interviews.submit')}
      </Button>
    </form>
  );
}

function OfferDialog({ a, onClose }: { a: Application; onClose: () => void }) {
  const t = useTranslations('recruitment');
  const tc = useTranslations('common');
  const { act, pending } = useAct(a.id);
  const [v, setV] = useState({
    salary: '',
    startDate: '',
    contractTypeId: '',
    probationEndDate: '',
    conditions: '',
  });
  const valid = v.salary !== '' && Number(v.salary) >= 0 && v.startDate;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('offer.propose')}
        description={t('offer.intro')}
        closeLabel={tc('close')}
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="of-salary" label={t('fields.salary')} hint={t('offer.salaryHint')}>
              <Input
                id="of-salary"
                type="number"
                min={0}
                value={v.salary}
                onChange={(e) => setV({ ...v, salary: e.target.value })}
              />
            </Field>
            <Field id="of-start" label={t('fields.startDate')}>
              <Input
                id="of-start"
                type="date"
                value={v.startDate}
                onChange={(e) => setV({ ...v, startDate: e.target.value })}
              />
            </Field>
            <ContractTypeSelect
              id="of-contract"
              value={v.contractTypeId}
              onChange={(contractTypeId) => setV({ ...v, contractTypeId })}
            />
            <Field id="of-probation" label={t('fields.probationEndDate')}>
              <Input
                id="of-probation"
                type="date"
                value={v.probationEndDate}
                onChange={(e) => setV({ ...v, probationEndDate: e.target.value })}
              />
            </Field>
          </div>
          <Field id="of-conditions" label={t('fields.conditions')}>
            <Textarea
              id="of-conditions"
              maxLength={3000}
              value={v.conditions}
              onChange={(e) => setV({ ...v, conditions: e.target.value })}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!valid || pending}
            onClick={() =>
              act(() =>
                recruitmentApi.propose(a.id, {
                  salary: Number(v.salary),
                  startDate: v.startDate,
                  contractTypeId: v.contractTypeId || null,
                  probationEndDate: v.probationEndDate || null,
                  conditions: v.conditions.trim() || null,
                }),
              ).then(onClose, () => undefined)
            }
          >
            {t('offer.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConvertDialog({ a, onClose }: { a: Application; onClose: () => void }) {
  const t = useTranslations('recruitment');
  const tc = useTranslations('common');
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [invite, setInvite] = useState(can('iam.user:invite') && !!a.candidate.email);
  const [result, setResult] = useState<ConvertResult | null>(null);
  const convert = useMutation({
    mutationFn: () => recruitmentApi.convert(a.id, invite),
    onSuccess: (r) => {
      setResult(r);
      void queryClient.invalidateQueries({ queryKey: recruitmentKeys.all });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('convert.title')}
        description={t('convert.intro')}
        closeLabel={tc('close')}
      >
        {result ? (
          <div className="space-y-2 text-sm" role="status">
            <p className="font-medium">{t('convert.done')}</p>
            <ul className="list-disc space-y-1 ps-5">
              <li>
                <Link
                  href={`/app/employees/${result.employeeId}`}
                  className="text-link underline-offset-2 hover:underline"
                >
                  {t('convert.openRecord')}
                </Link>
              </li>
              {result.accountInvited && <li>{t('convert.invited')}</li>}
              {result.positionFilled && <li>{t('convert.positionFilled')}</li>}
              {result.requisitionFilled && <li>{t('convert.requisitionFilled')}</li>}
            </ul>
            {result.invitationUrl && (
              <code
                className="block break-all rounded-md border bg-muted/50 p-2 font-mono text-xs"
                dir="ltr"
              >
                {result.invitationUrl}
              </code>
            )}
          </div>
        ) : (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={invite}
              disabled={!can('iam.user:invite') || !a.candidate.email}
              onChange={(e) => setInvite(e.target.checked)}
            />
            {t('convert.invite')}
          </label>
        )}
        <DialogFooter>
          {result ? (
            <Button onClick={onClose}>{tc('close')}</Button>
          ) : (
            <>
              <Button variant="outline" onClick={onClose}>
                {tc('cancel')}
              </Button>
              <Button disabled={convert.isPending} onClick={() => convert.mutate()}>
                {t('convert.confirm')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OfferCard({ a }: { a: Application }) {
  const t = useTranslations('recruitment');
  const format = useFormatDate();
  const money = useMoney();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const { act, pending } = useAct(a.id);
  const [proposing, setProposing] = useState(false);
  const [converting, setConverting] = useState(false);
  const o = a.offer;
  const live = o && ['PENDING_APPROVAL', 'APPROVED', 'ACCEPTED'].includes(o.status);
  const active = a.status === 'ACTIVE';
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('offer.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {o ? (
          <dl className="grid gap-2 sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">{t('fields.status')}</dt>
              <dd>
                <StatusBadge kind="offer" value={o.status} />
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('fields.salary')}</dt>
              <dd>{money(o.salary, o.currencyCode)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('fields.startDate')}</dt>
              <dd>{format.date(o.startDate)}</dd>
            </div>
            {o.contractType && (
              <div>
                <dt className="text-muted-foreground">{t('fields.contractType')}</dt>
                <dd>{label(o.contractType.labels, o.contractType.code)}</dd>
              </div>
            )}
            {o.probationEndDate && (
              <div>
                <dt className="text-muted-foreground">{t('fields.probationEndDate')}</dt>
                <dd>{format.date(o.probationEndDate)}</dd>
              </div>
            )}
            {o.conditions && <p className="whitespace-pre-line sm:col-span-3">{o.conditions}</p>}
          </dl>
        ) : (
          <p className="text-muted-foreground">{t('offer.none')}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {active && !live && (
            <Button size="sm" onClick={() => setProposing(true)}>
              {t('offer.propose')}
            </Button>
          )}
          {o && (o.status === 'APPROVED' || o.status === 'ACCEPTED') && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                recruitmentApi
                  .letter(a.id)
                  .then(({ blob, fileName }) => openPdf(blob, fileName))
                  .catch((e: unknown) => toast.error(errorMessage(e)))
              }
            >
              <FileText aria-hidden />
              {t('offer.letter')}
            </Button>
          )}
          {active && o?.status === 'APPROVED' && (
            <>
              <Button
                size="sm"
                disabled={pending}
                onClick={() =>
                  void act(() => recruitmentApi.respond(a.id, true)).catch(() => undefined)
                }
              >
                {t('offer.accepted')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  void act(() => recruitmentApi.respond(a.id, false)).catch(() => undefined)
                }
              >
                {t('offer.declined')}
              </Button>
            </>
          )}
          {active && o && ['PENDING_APPROVAL', 'APPROVED'].includes(o.status) && (
            <ConfirmDialog
              title={t('offer.cancelTitle')}
              description={t('offer.cancelText')}
              confirmLabel={t('offer.cancel')}
              destructive
              onConfirm={() => act(() => recruitmentApi.cancelOffer(a.id))}
              trigger={(open) => (
                <Button size="sm" variant="outline" onClick={open}>
                  {t('offer.cancel')}
                </Button>
              )}
            />
          )}
          {active && o?.status === 'ACCEPTED' && (
            <Button size="sm" onClick={() => setConverting(true)}>
              {t('convert.title')}
            </Button>
          )}
        </div>
      </CardContent>
      {proposing && <OfferDialog a={a} onClose={() => setProposing(false)} />}
      {converting && <ConvertDialog a={a} onClose={() => setConverting(false)} />}
    </Card>
  );
}

function RejectDialog({ a, onClose }: { a: Application; onClose: () => void }) {
  const t = useTranslations('recruitment');
  const tc = useTranslations('common');
  const { act, pending } = useAct(a.id);
  const [reason, setReason] = useState('');
  const [notify, setNotify] = useState(!!a.candidate.email);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('applications.reject')}
        description={t('applications.rejectIntro')}
        closeLabel={tc('close')}
      >
        <div className="space-y-3">
          <Field id="rj-reason" label={t('fields.reason')} hint={t('applications.reasonHint')}>
            <Textarea
              id="rj-reason"
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={notify}
              disabled={!a.candidate.email}
              onChange={(e) => setNotify(e.target.checked)}
            />
            {t('applications.notify')}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={reason.trim().length < 3 || pending}
            onClick={() =>
              act(() => recruitmentApi.reject(a.id, { reason, notify })).then(
                onClose,
                () => undefined,
              )
            }
          >
            {t('applications.reject')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Candidature : étapes, entretiens et évaluations, proposition, embauche */
export function ApplicationPage({ id }: { id: string }) {
  const t = useTranslations('recruitment');
  const format = useFormatDate();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const query = useQuery({
    queryKey: recruitmentKeys.application(id),
    queryFn: () => recruitmentApi.application(id),
  });
  const { act, pending } = useAct(id);
  const [stage, setStage] = useState('');
  const [comment, setComment] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const a = query.data;
  if (!a)
    return (
      <p className="text-sm text-muted-foreground">
        {query.isError ? t('notFound') : t('loading')}
      </p>
    );
  const stageLabel = (code: string | null) =>
    code ? label(a.stages.find((s) => s.code === code)?.labels, code) : '';
  const manage = a.canManage && a.status === 'ACTIVE' && !a.candidate.anonymized;
  return (
    <div className="space-y-6">
      <Link
        href={`/app/recruitment/openings/${a.opening.id}`}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {a.opening.title}
      </Link>
      <PageHeader
        title={a.candidate.name}
        subtitle={`${a.opening.reference} · ${t(`source.${a.source}`)} · ${t('applications.appliedOn', { date: format.date(a.appliedAt) })}`}
        actions={
          manage ? (
            <>
              <Button variant="outline" onClick={() => setScheduling(true)}>
                <CalendarPlus aria-hidden />
                {t('interviews.schedule')}
              </Button>
              <Button variant="destructive" onClick={() => setRejecting(true)}>
                {t('applications.reject')}
              </Button>
            </>
          ) : undefined
        }
      />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge>{stageLabel(a.stage)}</Badge>
        <StatusBadge kind="application" value={a.status} />
        {a.evaluations > 0 && (
          <Badge>
            {formatScore(a.score)} · {t('applications.evaluations', { count: a.evaluations })}
          </Badge>
        )}
        {a.employeeId && (
          <Link
            href={`/app/employees/${a.employeeId}`}
            className="text-link underline-offset-2 hover:underline"
          >
            {t('convert.openRecord')}
          </Link>
        )}
      </div>
      {a.rejectionReason && (
        <p className="rounded-lg border border-destructive/30 bg-destructive-soft p-3 text-sm">
          {t('applications.rejectedFor', { reason: a.rejectionReason })}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {manage && (
            <Card>
              <CardHeader>
                <CardTitle>{t('applications.move')}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap items-end gap-2">
                <Field id="mv-stage" label={t('fields.stage')}>
                  <Select
                    id="mv-stage"
                    value={stage || a.stage}
                    onChange={(e) => setStage(e.target.value)}
                  >
                    {a.stages
                      .filter((s) => s.kind !== 'HIRED')
                      .map((s) => (
                        <option key={s.code} value={s.code}>
                          {label(s.labels, s.code)}
                        </option>
                      ))}
                  </Select>
                </Field>
                <Field id="mv-comment" label={t('fields.comment')} className="min-w-60 flex-1">
                  <Input
                    id="mv-comment"
                    maxLength={1000}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                  />
                </Field>
                <Button
                  disabled={pending || !stage || stage === a.stage}
                  onClick={() =>
                    void act(() =>
                      recruitmentApi.move(id, { stage, comment: comment.trim() || null }),
                    ).then(
                      () => {
                        setStage('');
                        setComment('');
                      },
                      () => undefined,
                    )
                  }
                >
                  {t('applications.moveSubmit')}
                </Button>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>{t('interviews.title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              {a.interviews.length === 0 && (
                <p className="text-muted-foreground">{t('interviews.none')}</p>
              )}
              {a.interviews.map((i) => (
                <article key={i.id} className="space-y-2 border-b pb-4 last:border-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">
                      {stageLabel(i.stage)} · {format.dateTime(i.scheduledAt)} · {i.durationMinutes}{' '}
                      min
                    </p>
                    <StatusBadge kind="interview" value={i.status} />
                    {manage && i.status === 'PLANNED' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={() =>
                          void act(() => recruitmentApi.cancelInterview(id, i.id)).catch(
                            () => undefined,
                          )
                        }
                      >
                        {t('interviews.cancel')}
                      </Button>
                    )}
                  </div>
                  <p className="text-muted-foreground">
                    {i.interviewers.map((p) => p.displayName).join(', ')}
                    {i.location && ` · ${i.location}`}
                  </p>
                  {i.evaluations.length > 0 && (
                    <ul className="space-y-2">
                      {i.evaluations.map((e) => (
                        <li key={e.interviewer.id} className="rounded-md bg-muted/40 p-2">
                          <p className="font-medium">
                            {e.interviewer.displayName} · {t(`recommendation.${e.recommendation}`)}
                          </p>
                          <p className="text-muted-foreground">
                            {a.scorecard
                              .map((c) => `${label(c.labels, c.key)} ${e.ratings[c.key] ?? '—'}/5`)
                              .join(' · ')}
                          </p>
                          {e.comment && <p className="whitespace-pre-line">{e.comment}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {i.canEvaluate && a.status === 'ACTIVE' && <EvaluationForm a={a} interview={i} />}
                </article>
              ))}
            </CardContent>
          </Card>
          {a.canManage && <OfferCard a={a} />}
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>{t('applications.candidate')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {a.candidate.anonymized ? (
                <p className="text-muted-foreground">{t('applications.anonymized')}</p>
              ) : (
                <>
                  <p>{a.candidate.email ?? '—'}</p>
                  <p>{a.candidate.phone ?? '—'}</p>
                  {a.candidate.hasCv && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        recruitmentApi
                          .cv(a.candidate.id)
                          .then(({ blob, fileName }) => saveAs(blob, fileName))
                          .catch((e: unknown) => toast.error(errorMessage(e)))
                      }
                    >
                      <Download aria-hidden />
                      {t('fields.cv')}
                    </Button>
                  )}
                  {a.coverLetter && (
                    <div className="space-y-1">
                      <p className="font-medium">{t('fields.coverLetter')}</p>
                      <p className="whitespace-pre-line text-muted-foreground">{a.coverLetter}</p>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('applications.history')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="space-y-2 text-sm">
                {a.events.map((e, n) => (
                  <li key={n}>
                    <p>
                      {t(`event.${e.kind}`)}
                      {e.stage && ` · ${stageLabel(e.stage)}`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {format.dateTime(e.at)}
                      {e.by && ` · ${e.by}`}
                    </p>
                    {e.comment && e.comment !== 'anonymized' && (
                      <p className="text-muted-foreground">{e.comment}</p>
                    )}
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>
      {scheduling && <ScheduleDialog a={a} onClose={() => setScheduling(false)} />}
      {rejecting && <RejectDialog a={a} onClose={() => setRejecting(false)} />}
    </div>
  );
}
