'use client';

import {
  FEEDBACK_RELATIONSHIPS,
  type FeedbackRelationship,
  type FeedbackRequest,
  type MobilityWish,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeft, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useTenantMe } from '@/features/tenant/session';
import { EmploymentPicker } from '@/features/training/shared';
import { Link, useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { talentApi, talentKeys } from './api';
import { WishSummary } from './me';
import { UserSearch } from './shared';

type Pick = {
  userId: string;
  displayName: string;
  relationship: Exclude<FeedbackRelationship, 'SELF'>;
};
const RELATIONS = FEEDBACK_RELATIONSHIPS.filter((r) => r !== 'SELF') as Pick['relationship'][];
const STATUS_TONE = { OPEN: 'warning', CLOSED: 'success', CANCELLED: 'neutral' } as const;

/** Ajout de répondants : recherche par nom et lien avec la personne évaluée */
function RespondentsEditor({ value, onChange }: { value: Pick[]; onChange: (v: Pick[]) => void }) {
  const t = useTranslations('talent');
  const me = useTenantMe();
  const [pick, setPick] = useState({ id: '', name: '' });
  const [relationship, setRelationship] = useState<Pick['relationship']>('PEER');
  const mine = value.some((v) => v.userId === me.id);
  return (
    <div className="space-y-2">
      <ul className="flex flex-wrap gap-1.5">
        {value.map((v) => (
          <li key={v.userId}>
            <Badge>
              {v.displayName} · {t(`relationship.${v.relationship}`)}
              <button
                type="button"
                aria-label={t('remove', { name: v.displayName })}
                onClick={() => onChange(value.filter((x) => x.userId !== v.userId))}
              >
                <X aria-hidden className="size-3" />
              </button>
            </Badge>
          </li>
        ))}
      </ul>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={mine}
          onChange={(e) =>
            onChange(
              e.target.checked
                ? [
                    ...value,
                    { userId: me.id, displayName: me.displayName, relationship: 'MANAGER' },
                  ]
                : value.filter((x) => x.userId !== me.id),
            )
          }
        />
        {t('feedback.iAnswer')}
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <UserSearch
            id="fb-resp"
            label={t('feedback.respondent')}
            value={pick.id}
            onChange={(id, name) => setPick({ id, name })}
          />
        </div>
        <Field id="fb-rel" label={t('feedback.relationship')}>
          <Select
            id="fb-rel"
            value={relationship}
            onChange={(e) => setRelationship(e.target.value as Pick['relationship'])}
          >
            {RELATIONS.map((r) => (
              <option key={r} value={r}>
                {t(`relationship.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Button
          variant="outline"
          disabled={!pick.id || value.some((v) => v.userId === pick.id)}
          onClick={() => {
            onChange([...value, { userId: pick.id, displayName: pick.name, relationship }]);
            setPick({ id: '', name: '' });
          }}
        >
          {t('add')}
        </Button>
      </div>
    </div>
  );
}

function FeedbackDialog({ onClose }: { onClose: (id?: string) => void }) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const templates = useQuery({
    queryKey: [...talentKeys.templates, 'active'],
    queryFn: () => talentApi.templates(true),
  });
  const [subject, setSubject] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [includeSelf, setIncludeSelf] = useState(true);
  const [respondents, setRespondents] = useState<Pick[]>([]);
  const save = useMutation({
    mutationFn: () =>
      talentApi.createFeedback({
        subjectEmploymentId: subject,
        templateId,
        dueDate,
        includeSelf,
        respondents: respondents.map(({ userId, relationship }) => ({ userId, relationship })),
      }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: talentKeys.feedback('managed') });
      toast.success(t('saved'));
      onClose(r.id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('feedback.new')}
        description={t('feedback.intro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="max-h-[65vh] space-y-4 overflow-y-auto pe-1">
          <EmploymentPicker id="fb-subject" value={subject} onChange={(v) => setSubject(v)} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="fb-template" label={t('feedback.template')}>
              <Select
                id="fb-template"
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
              >
                <option value="">{t('choose')}</option>
                {(templates.data ?? []).map((x) => (
                  <option key={x.id} value={x.id}>
                    {label(x.labels)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="fb-due" label={t('feedback.dueDate')}>
              <Input
                id="fb-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </Field>
          </div>
          {(templates.data ?? []).length === 0 && (
            <p className="text-sm text-warning">{t('feedback.noTemplate')}</p>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={includeSelf}
              onChange={(e) => setIncludeSelf(e.target.checked)}
            />
            {t('feedback.includeSelf')}
          </label>
          <RespondentsEditor value={respondents} onChange={setRespondents} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={
              save.isPending || !subject || !templateId || !dueDate || respondents.length === 0
            }
            onClick={() => save.mutate()}
          >
            {t('feedback.launch')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FeedbackPanel() {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const label = useLabel();
  const format = useFormatDate();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const list = useQuery({
    queryKey: talentKeys.feedback('managed'),
    queryFn: () => talentApi.feedback('managed'),
  });
  const columns: ColumnDef<FeedbackRequest, unknown>[] = [
    { header: t('feedback.subject'), cell: ({ row }) => row.original.subject.displayName },
    { header: t('feedback.template'), cell: ({ row }) => label(row.original.template.labels) },
    { header: t('feedback.dueDate'), cell: ({ row }) => format.date(row.original.dueDate) },
    {
      header: t('feedback.answersHeader'),
      cell: ({ row }) => `${row.original.counts.submitted} / ${row.original.counts.invited}`,
    },
    {
      header: tc('status'),
      cell: ({ row }) => (
        <Badge tone={STATUS_TONE[row.original.status]}>
          {t(`feedbackStatus.${row.original.status}`)}
        </Badge>
      ),
    },
  ];
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          {t('feedback.new')}
        </Button>
      </div>
      <DataTable
        columns={columns}
        data={list.data ?? []}
        loading={list.isLoading}
        loadingLabel={tc('loading')}
        emptyLabel={t('feedback.empty')}
        caption={t('tabs.feedback')}
        onRowClick={(r) => router.push(`/app/talent/feedback/${r.id}`)}
      />
      {open && (
        <FeedbackDialog
          onClose={(id) => {
            setOpen(false);
            if (id) router.push(`/app/talent/feedback/${id}`);
          }}
        />
      )}
    </div>
  );
}

function Results({ id }: { id: string }) {
  const t = useTranslations('talent');
  const label = useLabel();
  const results = useQuery({
    queryKey: talentKeys.results(id),
    queryFn: () => talentApi.results(id),
  });
  const r = results.data;
  if (!r) return null;
  const rated = r.questions.filter((q) => q.type === 'RATING');
  const texts = r.questions.filter((q) => q.type === 'TEXT');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('feedback.results')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {t('feedback.resultsHelp', { threshold: r.anonymityThreshold })}
          {r.hiddenRespondents > 0 && ` ${t('feedback.hidden', { count: r.hiddenRespondents })}`}
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('feedback.results')}</caption>
            <thead>
              <tr className="border-b text-start">
                <th scope="col" className="py-2 text-start">
                  {t('feedback.question')}
                </th>
                {r.groups.map((g) => (
                  <th key={g.relationship} scope="col" className="px-2 py-2 text-end">
                    {t(`relationship.${g.relationship}`)} ({g.respondents})
                  </th>
                ))}
                <th scope="col" className="px-2 py-2 text-end">
                  {t('feedback.overall')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rated.map((q) => (
                <tr key={q.key} className="border-b">
                  <th scope="row" className="py-2 text-start font-normal">
                    {label(q.labels)}
                  </th>
                  {r.groups.map((g) => (
                    <td key={g.relationship} className="px-2 py-2 text-end tabular-nums">
                      {g.ratings[q.key] ?? '—'}
                    </td>
                  ))}
                  <td className="px-2 py-2 text-end font-semibold tabular-nums">
                    {r.overall[q.key] ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {texts.map((q) => {
          const comments = r.groups.flatMap((g) =>
            (g.comments[q.key] ?? []).map((c) => ({ c, g: g.relationship })),
          );
          if (!comments.length) return null;
          return (
            <section key={q.key} className="space-y-1.5">
              <h3 className="text-sm font-semibold">{label(q.labels)}</h3>
              <ul className="space-y-1 text-sm">
                {comments.map((x, i) => (
                  <li key={i} className="rounded-md bg-muted/50 px-3 py-2">
                    <span className="me-2 text-xs text-muted-foreground">
                      {t(`relationship.${x.g}`)}
                    </span>
                    {x.c}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}

export function FeedbackPage({ id }: { id: string }) {
  const t = useTranslations('talent');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const request = useQuery({
    queryKey: talentKeys.feedbackOne(id),
    queryFn: () => talentApi.feedbackOne(id),
  });
  const [more, setMore] = useState<Pick[]>([]);
  const done = (r: FeedbackRequest) => {
    queryClient.setQueryData(talentKeys.feedbackOne(id), r);
    void queryClient.invalidateQueries({ queryKey: talentKeys.feedback('managed') });
  };
  const add = useMutation({
    mutationFn: () =>
      talentApi.addRespondents(
        id,
        more.map(({ userId, relationship }) => ({ userId, relationship })),
      ),
    onSuccess: (r) => {
      done(r);
      setMore([]);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const r = request.data;
  if (!r) return null;
  const step = (name: 'close' | 'cancel') => (
    <ConfirmDialog
      title={t(`feedback.${name}Title`)}
      description={t(`feedback.${name}Intro`)}
      confirmLabel={t(`feedback.${name}`)}
      destructive={name === 'cancel'}
      onConfirm={() =>
        talentApi
          .feedbackStep(id, name)
          .then(done)
          .catch((e: unknown) => {
            toast.error(errorMessage(e));
            throw e;
          })
      }
      trigger={(open) => (
        <Button variant={name === 'close' ? 'default' : 'outline'} onClick={open}>
          {t(`feedback.${name}`)}
        </Button>
      )}
    />
  );
  return (
    <div className="space-y-6">
      <Link
        href="/app/talent?tab=feedback"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <PageHeader
        title={t('feedback.pageTitle', { name: r.subject.displayName })}
        subtitle={`${label(r.template.labels)} · ${t('feedback.dueOn', { date: format.date(r.dueDate) })} · ${t(`feedbackStatus.${r.status}`)}`}
        actions={
          r.canManage && (
            <>
              {step('cancel')}
              {step('close')}
            </>
          )
        }
      />
      <p className="text-sm text-muted-foreground">
        {t('feedback.counts', {
          submitted: r.counts.submitted,
          invited: r.counts.invited,
          declined: r.counts.declined,
        })}
      </p>
      {r.respondents && (
        <Card>
          <CardHeader>
            <CardTitle>{t('feedback.respondents')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('feedback.respondentsHelp')}</p>
            <ul className="divide-y">
              {r.respondents.map((x) => (
                <li
                  key={x.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span>
                    {x.user.displayName} · {t(`relationship.${x.relationship}`)}
                  </span>
                  <Badge
                    tone={
                      x.status === 'SUBMITTED'
                        ? 'success'
                        : x.status === 'DECLINED'
                          ? 'neutral'
                          : 'warning'
                    }
                  >
                    {t(`respondentStatus.${x.status}`)}
                  </Badge>
                </li>
              ))}
            </ul>
            {r.canManage && (
              <div className="space-y-2 border-t pt-4">
                <RespondentsEditor value={more} onChange={setMore} />
                <Button disabled={!more.length || add.isPending} onClick={() => add.mutate()}>
                  {t('feedback.invite')}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {r.canSeeResults ? (
        <Results id={id} />
      ) : (
        <p className="text-sm text-muted-foreground">{t('feedback.resultsLater')}</p>
      )}
    </div>
  );
}

function CommentDialog({ wish, onClose }: { wish: MobilityWish; onClose: () => void }) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [comment, setComment] = useState(wish.managerComment ?? '');
  const save = useMutation({
    mutationFn: () => talentApi.commentWish(wish.id, comment.trim()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: talentKeys.wishes });
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('mobility.opinionTitle', { name: wish.person.displayName })}
        closeLabel={tc('close')}
      >
        <Field id="mw-comment" label={t('mobility.managerOpinion')}>
          <Textarea
            id="mw-comment"
            rows={4}
            maxLength={2000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={save.isPending || !comment.trim()} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Souhaits de mobilité actifs du périmètre (manager, RH) */
export function MobilityPanel() {
  const t = useTranslations('talent');
  const format = useFormatDate();
  const wishes = useQuery({ queryKey: talentKeys.wishes, queryFn: talentApi.wishes });
  const [comment, setComment] = useState<MobilityWish | null>(null);
  return (
    <div className="space-y-3">
      {(wishes.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('mobility.noneInScope')}</p>
      )}
      <ul className="divide-y rounded-xl border bg-card">
        {(wishes.data ?? []).map((w) => (
          <li key={w.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
            <span className="space-y-1">
              <Link
                href={`/app/talent/employees/${w.person.employeeId}`}
                className="font-medium text-link underline-offset-4 hover:underline"
              >
                {w.person.displayName}
              </Link>
              <WishSummary wish={w} />
              <span className="block text-xs text-muted-foreground">
                {format.date(w.createdAt)}
              </span>
            </span>
            {w.canComment && (
              <Button size="sm" variant="outline" onClick={() => setComment(w)}>
                {t('mobility.giveOpinion')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {comment && <CommentDialog wish={comment} onClose={() => setComment(null)} />}
    </div>
  );
}
