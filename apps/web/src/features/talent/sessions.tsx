'use client';

import {
  RISK_LEVELS,
  type TalentAssessment,
  type TalentSession,
  performanceFromRating,
  potentialFromCriteria,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeft, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCompanies } from '@/features/training/sessions';
import { Link, useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { talentApi, talentKeys } from './api';
import { BoxBadge, LevelSelect, NineBoxGrid, RiskBadge, UserSearch } from './shared';

const STATUS_TONE = {
  DRAFT: 'neutral',
  PROPOSALS: 'warning',
  CALIBRATION: 'warning',
  CLOSED: 'success',
} as const;

function SessionDialog({
  session,
  onClose,
  onSaved,
}: {
  session: TalentSession | null;
  onClose: () => void;
  onSaved: (s: TalentSession) => void;
}) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const companies = useCompanies();
  const draft = !session || session.status === 'DRAFT';
  const [name, setName] = useState(session?.name ?? '');
  const [year, setYear] = useState(session?.year ?? new Date().getUTCFullYear());
  const [companyIds, setCompanyIds] = useState<string[]>(session?.companies.map((c) => c.id) ?? []);
  const [dueDate, setDueDate] = useState(session?.dueDate ?? '');
  const [committee, setCommittee] = useState(session?.committee ?? []);
  const [pick, setPick] = useState({ id: '', name: '' });
  const save = useMutation({
    mutationFn: () =>
      talentApi.saveSession(session?.id ?? null, {
        name: name.trim(),
        ...(draft && { year, companyIds }),
        dueDate: dueDate || null,
        committeeUserIds: committee.map((c) => c.id),
      }),
    onSuccess: (s) => {
      toast.success(t('saved'));
      onSaved(s);
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={session ? session.name : t('sessions.new')}
        description={t('sessions.intro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field id="ts-name" label={t('sessions.name')} className="sm:col-span-2">
              <Input
                id="ts-name"
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field id="ts-year" label={t('sessions.year')}>
              <Input
                id="ts-year"
                type="number"
                disabled={!draft}
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
              />
            </Field>
            <Field id="ts-due" label={t('sessions.dueDate')}>
              <Input
                id="ts-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </Field>
          </div>
          <fieldset className="space-y-1.5" disabled={!draft}>
            <legend className="text-sm font-medium">{t('sessions.companies')}</legend>
            {(companies.data?.data ?? []).map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={companyIds.includes(c.id)}
                  onChange={(e) =>
                    setCompanyIds(
                      e.target.checked
                        ? [...companyIds, c.id]
                        : companyIds.filter((x) => x !== c.id),
                    )
                  }
                />
                {c.code} — {c.legalName}
              </label>
            ))}
          </fieldset>
          <div className="space-y-2">
            <p className="text-sm font-medium">{t('sessions.committee')}</p>
            <p className="text-xs text-muted-foreground">{t('sessions.committeeHint')}</p>
            <ul className="flex flex-wrap gap-1.5">
              {committee.map((c) => (
                <li key={c.id}>
                  <Badge>
                    {c.displayName}
                    <button
                      type="button"
                      aria-label={t('remove', { name: c.displayName })}
                      onClick={() => setCommittee(committee.filter((x) => x.id !== c.id))}
                    >
                      <X aria-hidden className="size-3" />
                    </button>
                  </Badge>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1">
                <UserSearch
                  id="ts-member"
                  label={t('sessions.member')}
                  value={pick.id}
                  onChange={(id, n) => setPick({ id, name: n })}
                />
              </div>
              <Button
                variant="outline"
                disabled={!pick.id || committee.some((c) => c.id === pick.id)}
                onClick={() => {
                  setCommittee([...committee, { id: pick.id, displayName: pick.name }]);
                  setPick({ id: '', name: '' });
                }}
              >
                {t('add')}
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={save.isPending || !name.trim() || companyIds.length === 0}
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Revues des talents : celles que je pilote, où je siège, ou pour lesquelles je propose */
export function SessionsPanel({ canManage }: { canManage: boolean }) {
  const t = useTranslations('talent');
  const format = useFormatDate();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const sessions = useQuery({ queryKey: talentKeys.sessions, queryFn: talentApi.sessions });
  return (
    <div className="space-y-3">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={() => setOpen(true)}>
            <Plus aria-hidden />
            {t('sessions.new')}
          </Button>
        </div>
      )}
      {(sessions.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('sessions.empty')}</p>
      )}
      <ul className="divide-y rounded-xl border bg-card">
        {(sessions.data ?? []).map((s) => (
          <li key={s.id}>
            <button
              type="button"
              className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-start hover:bg-muted/50"
              onClick={() => router.push(`/app/talent/sessions/${s.id}`)}
            >
              <span className="min-w-0">
                <span className="block font-medium">{s.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {s.year} · {s.companies.map((c) => c.code).join(', ')}
                  {s.dueDate && ` · ${t('sessions.dueOn', { date: format.date(s.dueDate) })}`}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                <Badge tone={STATUS_TONE[s.status]}>{t(`sessionStatus.${s.status}`)}</Badge>
                {s.status !== 'DRAFT' && (
                  <Badge>
                    {t('sessions.progress', {
                      done: s.counts.proposed + s.counts.calibrated,
                      total: s.counts.total,
                    })}
                  </Badge>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <SessionDialog
          session={null}
          onClose={() => setOpen(false)}
          onSaved={(s) => router.push(`/app/talent/sessions/${s.id}`)}
        />
      )}
    </div>
  );
}

function ProposeDialog({
  session,
  assessment,
  onClose,
}: {
  session: TalentSession;
  assessment: TalentAssessment;
  onClose: () => void;
}) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [scores, setScores] = useState<Record<string, number>>(assessment.criteriaScores ?? {});
  const [override, setOverride] = useState<number | null>(assessment.performanceOverride);
  const [reason, setReason] = useState(assessment.overrideReason ?? '');
  const [flightRisk, setFlightRisk] = useState(assessment.flightRisk ?? 'LOW');
  const [impact, setImpact] = useState(assessment.departureImpact ?? 'MEDIUM');
  const [comment, setComment] = useState(assessment.comment ?? '');
  const complete = session.criteria.every((c) => scores[c.key]);
  const potential = complete
    ? potentialFromCriteria(session.criteria.map((c) => scores[c.key]!))
    : null;
  const performance = override ?? assessment.suggestedPerformance;
  const save = useMutation({
    mutationFn: () =>
      talentApi.propose(assessment.id, {
        criteriaScores: scores,
        performanceOverride: override,
        overrideReason: override ? reason.trim() : null,
        flightRisk,
        departureImpact: impact,
        comment: comment.trim() || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: talentKeys.assessments(session.id) });
      void queryClient.invalidateQueries({ queryKey: talentKeys.session(session.id) });
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('assessments.proposeTitle', { name: assessment.person.displayName })}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="max-h-[65vh] space-y-4 overflow-y-auto pe-1">
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{t('assessments.performance')}</h3>
            <p className="text-sm text-muted-foreground">
              {assessment.review
                ? t('assessments.fromReview', {
                    rating: assessment.review.rating,
                    level: t(`level.${performanceFromRating(assessment.review.rating) ?? 1}`),
                  })
                : t('assessments.noReview')}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <LevelSelect
                id="pa-override"
                label={t('assessments.override')}
                value={override}
                onChange={setOverride}
                allowEmpty={
                  assessment.suggestedPerformance
                    ? t('assessments.keepSuggested')
                    : t('assessments.choose')
                }
              />
              {override !== null && (
                <Field id="pa-reason" label={t('assessments.overrideReason')}>
                  <Input
                    id="pa-reason"
                    maxLength={1000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </Field>
              )}
            </div>
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{t('assessments.potential')}</h3>
            {session.criteria.map((c) => (
              <fieldset key={c.key} className="space-y-1">
                <legend className="text-sm">
                  <span className="font-medium">{label(c.labels)}</span>
                  {c.description && (
                    <span className="block text-xs text-muted-foreground">{c.description}</span>
                  )}
                </legend>
                <div className="flex flex-wrap gap-3">
                  {[1, 2, 3].map((n) => (
                    <label key={n} className="flex items-center gap-1.5 text-sm">
                      <input
                        type="radio"
                        name={`crit-${c.key}`}
                        checked={scores[c.key] === n}
                        onChange={() => setScores({ ...scores, [c.key]: n })}
                      />
                      {t(`level.${n}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </section>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ['pa-flight', 'flightLabel', flightRisk, setFlightRisk],
                ['pa-impact', 'impactLabel', impact, setImpact],
              ] as const
            ).map(([id, key, value, set]) => (
              <Field key={id} id={id} label={t(key)}>
                <Select id={id} value={value} onChange={(e) => set(e.target.value as typeof value)}>
                  {RISK_LEVELS.map((r) => (
                    <option key={r} value={r}>
                      {t(`risk.${r}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            ))}
          </div>
          <Field id="pa-comment" label={t('assessments.comment')}>
            <Textarea
              id="pa-comment"
              rows={3}
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
          <p className="text-sm">
            {t('assessments.preview')}{' '}
            <BoxBadge box={performance && potential ? (potential - 1) * 3 + performance : null} />
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={
              save.isPending || !complete || !performance || (override !== null && !reason.trim())
            }
            onClick={() => save.mutate()}
          >
            {t('assessments.propose')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CalibrateDialog({
  sessionId,
  assessment,
  onClose,
}: {
  sessionId: string;
  assessment: TalentAssessment;
  onClose: () => void;
}) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [performance, setPerformance] = useState<number | null>(
    assessment.finalPerformance ?? assessment.proposedPerformance,
  );
  const [potential, setPotential] = useState<number | null>(
    assessment.finalPotential ?? assessment.proposedPotential,
  );
  const [comment, setComment] = useState(assessment.calibrationComment ?? '');
  const save = useMutation({
    mutationFn: () =>
      talentApi.calibrate(assessment.id, {
        performance,
        potential,
        comment: comment.trim() || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: talentKeys.assessments(sessionId) });
      void queryClient.invalidateQueries({ queryKey: talentKeys.session(sessionId) });
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('assessments.calibrateTitle', { name: assessment.person.displayName })}
        description={t('assessments.calibrateIntro')}
        closeLabel={tc('close')}
      >
        <div className="space-y-4">
          <p className="text-sm">
            {t('assessments.proposed')}{' '}
            <BoxBadge
              box={
                assessment.proposedPerformance && assessment.proposedPotential
                  ? (assessment.proposedPotential - 1) * 3 + assessment.proposedPerformance
                  : null
              }
            />
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <LevelSelect
              id="ca-perf"
              label={t('assessments.performance')}
              value={performance}
              onChange={setPerformance}
            />
            <LevelSelect
              id="ca-pot"
              label={t('assessments.potential')}
              value={potential}
              onChange={setPotential}
            />
          </div>
          <Field id="ca-comment" label={t('assessments.calibrationComment')}>
            <Textarea
              id="ca-comment"
              rows={3}
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={save.isPending || !performance || !potential}
            onClick={() => save.mutate()}
          >
            {t('assessments.calibrate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Une revue des talents : étapes, matrice 9 cases, positionnements */
export function SessionPage({ id }: { id: string }) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const session = useQuery({
    queryKey: talentKeys.session(id),
    queryFn: () => talentApi.session(id),
  });
  const list = useQuery({
    queryKey: talentKeys.assessments(id),
    queryFn: () => talentApi.assessments(id),
  });
  const [box, setBox] = useState<number | null>(null);
  const [edit, setEdit] = useState(false);
  const [propose, setPropose] = useState<TalentAssessment | null>(null);
  const [calibrate, setCalibrate] = useState<TalentAssessment | null>(null);
  const counts = useMemo(() => {
    const c: Record<number, number> = {};
    for (const a of list.data ?? []) if (a.box) c[a.box] = (c[a.box] ?? 0) + 1;
    return c;
  }, [list.data]);
  const rows = (list.data ?? []).filter((a) => box === null || a.box === box);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: talentKeys.session(id) });
    void queryClient.invalidateQueries({ queryKey: talentKeys.assessments(id) });
    void queryClient.invalidateQueries({ queryKey: talentKeys.sessions });
  };
  const s = session.data;
  const columns: ColumnDef<TalentAssessment, unknown>[] = [
    {
      header: t('assessments.employee'),
      cell: ({ row }) => (
        <span className="block">
          <span className="block font-medium">{row.original.person.displayName}</span>
          <span className="block text-xs text-muted-foreground">
            {[
              label(row.original.jobLabels ?? undefined),
              label(row.original.orgUnitLabels ?? undefined),
            ]
              .filter(Boolean)
              .join(' · ') || row.original.person.companyCode}
          </span>
        </span>
      ),
    },
    {
      header: t('assessments.proposer'),
      cell: ({ row }) => row.original.proposer?.displayName ?? t('assessments.noProposer'),
    },
    {
      header: t('assessments.performance'),
      cell: ({ row }) => {
        const v =
          row.original.finalPerformance ??
          row.original.proposedPerformance ??
          row.original.suggestedPerformance;
        return v ? t(`level.${v}`) : '—';
      },
    },
    {
      header: t('assessments.potential'),
      cell: ({ row }) => {
        const v = row.original.finalPotential ?? row.original.proposedPotential;
        return v ? t(`level.${v}`) : '—';
      },
    },
    { header: t('assessments.box'), cell: ({ row }) => <BoxBadge box={row.original.box} /> },
    {
      header: t('flightLabel'),
      cell: ({ row }) => <RiskBadge risk={row.original.flightRisk} kind="flight" />,
    },
    {
      header: tc('status'),
      cell: ({ row }) => (
        <Badge tone={row.original.status === 'PENDING' ? 'warning' : 'success'}>
          {t(`assessmentStatus.${row.original.status}`)}
        </Badge>
      ),
    },
    {
      header: t('actions'),
      cell: ({ row }) => (
        <span className="flex gap-1.5">
          {row.original.canPropose && (
            <Button size="sm" variant="outline" onClick={() => setPropose(row.original)}>
              {t(row.original.status === 'PENDING' ? 'assessments.propose' : 'edit')}
            </Button>
          )}
          {row.original.canCalibrate && (
            <Button size="sm" variant="outline" onClick={() => setCalibrate(row.original)}>
              {t('assessments.calibrate')}
            </Button>
          )}
        </span>
      ),
    },
  ];
  const step = (name: 'launch' | 'calibration' | 'close', key: string) => (
    <ConfirmDialog
      title={t(`sessions.${key}Title`)}
      description={t(`sessions.${key}Intro`)}
      confirmLabel={t(`sessions.${key}`)}
      onConfirm={() =>
        talentApi
          .sessionStep(id, name)
          .then(refresh)
          .catch((e: unknown) => {
            toast.error(errorMessage(e));
            throw e;
          })
      }
      trigger={(open) => <Button onClick={open}>{t(`sessions.${key}`)}</Button>}
    />
  );
  return (
    <div className="space-y-6">
      <Link
        href="/app/talent?tab=reviews"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      {s && (
        <PageHeader
          title={s.name}
          subtitle={`${s.year} · ${s.companies.map((c) => c.code).join(', ')} · ${t(`sessionStatus.${s.status}`)}`}
          actions={
            s.canManage && (
              <>
                {s.status !== 'CLOSED' && (
                  <Button variant="outline" onClick={() => setEdit(true)}>
                    {t('edit')}
                  </Button>
                )}
                {s.status === 'DRAFT' && step('launch', 'launch')}
                {s.status === 'PROPOSALS' && step('calibration', 'calibrate')}
                {s.status === 'CALIBRATION' && step('close', 'close')}
              </>
            )
          }
        />
      )}
      {s && s.status !== 'DRAFT' && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <Card>
            <CardHeader>
              <CardTitle>{t('nineBox')}</CardTitle>
            </CardHeader>
            <CardContent>
              <NineBoxGrid counts={counts} selected={box} onSelect={setBox} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('sessions.summary')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p>
                {t('sessions.progress', {
                  done: s.counts.proposed + s.counts.calibrated,
                  total: s.counts.total,
                })}
              </p>
              <p>{t('sessions.calibratedCount', { count: s.counts.calibrated })}</p>
              <p className="text-muted-foreground">
                {t('sessions.committee')} :{' '}
                {s.committee.map((c) => c.displayName).join(', ') || '—'}
              </p>
              <p className="text-muted-foreground">{t(`sessions.stepHelp.${s.status}`)}</p>
            </CardContent>
          </Card>
        </div>
      )}
      {s?.status === 'DRAFT' && (
        <p className="text-sm text-muted-foreground">{t('sessions.draftHelp')}</p>
      )}
      {s && s.status !== 'DRAFT' && (
        <DataTable
          columns={columns}
          data={rows}
          loading={list.isLoading}
          loadingLabel={tc('loading')}
          emptyLabel={t('assessments.empty')}
          caption={
            box
              ? t('assessments.filtered', { box, name: t(`box.${box}`) })
              : t('assessments.caption')
          }
        />
      )}
      {edit && s && <SessionDialog session={s} onClose={() => setEdit(false)} onSaved={refresh} />}
      {propose && s && (
        <ProposeDialog session={s} assessment={propose} onClose={() => setPropose(null)} />
      )}
      {calibrate && (
        <CalibrateDialog sessionId={id} assessment={calibrate} onClose={() => setCalibrate(null)} />
      )}
    </div>
  );
}
