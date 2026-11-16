'use client';

import type { Participant, TrainingSessionDetail } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, UserPlus, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { Link } from '@/i18n/navigation';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { trainingApi, trainingKeys } from './api';
import { SessionDialog } from './sessions';
import { EmploymentPicker, StatusBadge, useMoney } from './shared';

export function SessionDetailPage({ id }: { id: string }) {
  const t = useTranslations('training');
  const format = useFormatDate();
  const money = useMoney();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const session = useQuery({
    queryKey: trainingKeys.session(id),
    queryFn: () => trainingApi.session(id),
  });
  const [editing, setEditing] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [attendance, setAttendance] = useState<Participant | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const apply = (s: TrainingSessionDetail) => {
    queryClient.setQueryData(trainingKeys.session(id), s);
    void queryClient.invalidateQueries({ queryKey: ['tenant', 'training', 'sessions'] });
  };
  const act = useMutation({
    mutationFn: (fn: () => Promise<TrainingSessionDetail>) => fn(),
    onSuccess: (s) => {
      apply(s);
      toast.success(t('sessions.saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const s = session.data;
  if (!s) return <p className="text-sm text-muted-foreground">{t('loading')}</p>;
  const open = s.status === 'PLANNED' || s.status === 'CONFIRMED';
  const active = s.participants.filter((p) => p.status !== 'CANCELLED');

  return (
    <div className="space-y-6">
      <PageHeader
        title={s.courseTitle}
        subtitle={`${s.reference} · ${s.companyName} · ${format.date(s.startDate)} → ${format.date(s.endDate)}`}
        actions={
          <>
            <Link href="/app/training" className={buttonVariants({ variant: 'outline' })}>
              {t('sessions.back')}
            </Link>
            {open && (
              <>
                <Button variant="outline" onClick={() => setEditing(true)}>
                  {t('sessions.edit')}
                </Button>
                {s.status === 'PLANNED' && (
                  <Button
                    variant="outline"
                    onClick={() => act.mutate(() => trainingApi.confirmSession(id))}
                  >
                    {t('sessions.confirm')}
                  </Button>
                )}
                <ConfirmDialog
                  trigger={(openDialog) => (
                    <Button variant="outline" onClick={openDialog}>
                      {t('sessions.cancel')}
                    </Button>
                  )}
                  title={t('sessions.cancelTitle')}
                  description={t('sessions.cancelIntro')}
                  confirmLabel={t('sessions.cancel')}
                  destructive
                  disabled={cancelReason.trim().length < 3}
                  onConfirm={() =>
                    act.mutateAsync(() => trainingApi.cancelSession(id, cancelReason))
                  }
                >
                  <Field id="cancel-reason" label={t('sessions.cancelReason')}>
                    <Textarea
                      id="cancel-reason"
                      rows={2}
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                    />
                  </Field>
                </ConfirmDialog>
                <ConfirmDialog
                  trigger={(openDialog) => (
                    <Button onClick={openDialog}>{t('sessions.complete')}</Button>
                  )}
                  title={t('sessions.completeTitle')}
                  description={t('sessions.completeIntro')}
                  confirmLabel={t('sessions.complete')}
                  onConfirm={() => act.mutateAsync(() => trainingApi.completeSession(id))}
                />
              </>
            )}
          </>
        }
      />
      <div className="flex flex-wrap gap-2">
        <StatusBadge kind="session" value={s.status} />
        <Badge tone="neutral">{t('sessions.hoursValue', { hours: s.hours })}</Badge>
        <Badge tone="neutral">{money(s.cost, s.currencyCode)}</Badge>
        {s.location && <Badge tone="neutral">{s.location}</Badge>}
        {s.trainerName && <Badge tone="neutral">{s.trainerName}</Badge>}
      </div>
      {s.cancellationReason && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm">{s.cancellationReason}</p>
      )}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>
            {t('sessions.participants')} ({active.length}
            {s.capacity ? ` / ${s.capacity}` : ''})
          </CardTitle>
          {open && (
            <Button size="sm" onClick={() => setEnrolling(true)}>
              <UserPlus aria-hidden />
              {t('sessions.enroll')}
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {s.participants.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('sessions.noParticipant')}</p>
          ) : (
            <ul className="divide-y">
              {s.participants.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium">
                      {p.employeeName}{' '}
                      <span className="text-muted-foreground">({p.employeeNumber})</span>
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <StatusBadge kind="participant" value={p.status} />
                      {p.hoursAttended !== null && p.status === 'ATTENDED' && (
                        <Badge tone="neutral">
                          {t('sessions.hoursValue', { hours: p.hoursAttended })}
                        </Badge>
                      )}
                      {p.result && (
                        <Badge tone={p.result === 'PASSED' ? 'success' : 'destructive'}>
                          {t(`result.${p.result}`)}
                        </Badge>
                      )}
                      {p.requestId && <Badge tone="neutral">{t('sessions.fromRequest')}</Badge>}
                      {p.hotEvaluation !== 'NONE' && (
                        <Badge tone="neutral">
                          {t('evaluationKind.HOT')} : {t(`evaluationState.${p.hotEvaluation}`)}
                        </Badge>
                      )}
                      {p.coldEvaluation !== 'NONE' && (
                        <Badge tone="neutral">
                          {t('evaluationKind.COLD')} : {t(`evaluationState.${p.coldEvaluation}`)}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    {open && p.status !== 'CANCELLED' && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setAttendance(p)}>
                          {t('sessions.attendance')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => act.mutate(() => trainingApi.unenroll(id, p.id))}
                        >
                          {t('sessions.unenroll')}
                        </Button>
                      </>
                    )}
                    {s.status === 'COMPLETED' &&
                      p.status === 'ATTENDED' &&
                      p.result !== 'FAILED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            trainingApi
                              .attestationPdf(p.id)
                              .then(({ blob, fileName }) => saveAs(blob, fileName))
                              .catch((error: unknown) => toast.error(errorMessage(error)))
                          }
                        >
                          <Download aria-hidden />
                          {t('my.attestation')}
                        </Button>
                      )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <EvaluationResults session={s} />
      {editing && <SessionDialog session={s} onClose={() => setEditing(false)} />}
      {enrolling && (
        <EnrollDialog
          session={s}
          onClose={() => setEnrolling(false)}
          onDone={(next) => {
            apply(next);
            setEnrolling(false);
          }}
        />
      )}
      {attendance && (
        <AttendanceDialog
          session={s}
          participant={attendance}
          onClose={() => setAttendance(null)}
          onDone={(next) => {
            apply(next);
            setAttendance(null);
          }}
        />
      )}
    </div>
  );
}

function EvaluationResults({ session }: { session: TrainingSessionDetail }) {
  const t = useTranslations('training');
  const label = useLabel();
  if (!session.evaluations.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('sessions.evaluations')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {session.evaluations.map((e) => (
          <section key={e.kind} className="space-y-2">
            <h3 className="text-sm font-semibold">
              {label(e.questionnaire)} — {t(`evaluationKind.${e.kind}`)} (
              {t('sessions.responses', { submitted: e.submitted, expected: e.expected })})
            </h3>
            <ul className="space-y-1.5 text-sm">
              {e.questions.map((q) => (
                <li key={q.key}>
                  <span className="font-medium">{label(q.labels)}</span>{' '}
                  <span className="text-muted-foreground">
                    {q.average !== null && t('sessions.average', { value: q.average })}
                    {q.yes !== null && t('sessions.yesCount', { count: q.yes })}
                    {q.counts &&
                      Object.entries(q.counts)
                        .map(([k, v]) => `${k} : ${v}`)
                        .join(' · ')}
                  </span>
                  {q.comments.length > 0 && (
                    <ul className="ms-4 list-disc text-muted-foreground">
                      {q.comments.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </CardContent>
    </Card>
  );
}

function EnrollDialog({
  session,
  onClose,
  onDone,
}: {
  session: TrainingSessionDetail;
  onClose: () => void;
  onDone: (s: TrainingSessionDetail) => void;
}) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [employmentId, setEmploymentId] = useState('');
  const [requestId, setRequestId] = useState('');
  const approved = useQuery({
    queryKey: trainingKeys.requests({ status: 'APPROVED', companyId: session.companyId }),
    queryFn: () => trainingApi.requests({ status: 'APPROVED', companyId: session.companyId }),
  });
  const matching = (approved.data?.data ?? []).filter(
    (r) => r.employmentId === employmentId && (!r.courseId || r.courseId === session.courseId),
  );
  const save = useMutation({
    mutationFn: () =>
      trainingApi.enroll(session.id, { employmentId, requestId: requestId || null }),
    onSuccess: (s) => {
      toast.success(t('sessions.enrolledToast'));
      onDone(s);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const fromRequests = (approved.data?.data ?? []).filter(
    (r) => !r.courseId || r.courseId === session.courseId,
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('sessions.enroll')}
        description={t('sessions.enrollIntro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="space-y-4">
          {fromRequests.length > 0 && (
            <Field id="enroll-request" label={t('sessions.approvedRequests')}>
              <Select
                id="enroll-request"
                value={requestId}
                onChange={(e) => {
                  const r = fromRequests.find((x) => x.id === e.target.value);
                  setRequestId(e.target.value);
                  if (r) setEmploymentId(r.employmentId);
                }}
              >
                <option value="">{t('sessions.noRequest')}</option>
                {fromRequests.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.employeeName} — {r.title}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <EmploymentPicker
            id="enroll-employment"
            companyId={session.companyId}
            value={employmentId}
            onChange={(next) => {
              setEmploymentId(next);
              if (!matching.some((r) => r.id === requestId && r.employmentId === next))
                setRequestId('');
            }}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!employmentId || save.isPending} onClick={() => save.mutate()}>
            {t('sessions.enroll')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AttendanceDialog({
  session,
  participant,
  onClose,
  onDone,
}: {
  session: TrainingSessionDetail;
  participant: Participant;
  onClose: () => void;
  onDone: (s: TrainingSessionDetail) => void;
}) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [status, setStatus] = useState<'ATTENDED' | 'ABSENT'>(
    participant.status === 'ABSENT' ? 'ABSENT' : 'ATTENDED',
  );
  const [hours, setHours] = useState(String(participant.hoursAttended ?? session.hours));
  const [result, setResult] = useState(participant.result ?? '');
  const save = useMutation({
    mutationFn: () =>
      trainingApi.attendance(session.id, participant.id, {
        status,
        hoursAttended: status === 'ATTENDED' ? Number(hours.replace(',', '.')) : null,
        result: status === 'ATTENDED' && result ? result : null,
      }),
    onSuccess: onDone,
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`${t('sessions.attendance')} — ${participant.employeeName}`}
        closeLabel={tc('close')}
      >
        <div className="space-y-4">
          <div className="flex gap-2" role="radiogroup" aria-label={t('sessions.attendance')}>
            {(['ATTENDED', 'ABSENT'] as const).map((v) => (
              <Button
                key={v}
                type="button"
                role="radio"
                aria-checked={status === v}
                variant={status === v ? 'default' : 'outline'}
                onClick={() => setStatus(v)}
              >
                {v === 'ATTENDED' ? <CheckCircle2 aria-hidden /> : <XCircle aria-hidden />}
                {t(`participantStatus.${v}`)}
              </Button>
            ))}
          </div>
          {status === 'ATTENDED' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="attendance-hours" label={t('sessions.hoursAttended')}>
                <Input
                  id="attendance-hours"
                  inputMode="decimal"
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                />
              </Field>
              <Field id="attendance-result" label={t('sessions.result')}>
                <Select
                  id="attendance-result"
                  value={result}
                  onChange={(e) => setResult(e.target.value as typeof result)}
                >
                  <option value="">{t('sessions.noResult')}</option>
                  <option value="PASSED">{t('result.PASSED')}</option>
                  <option value="FAILED">{t('result.FAILED')}</option>
                </Select>
              </Field>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
