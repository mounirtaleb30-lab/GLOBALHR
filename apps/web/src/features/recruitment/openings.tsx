'use client';

import type { ApplicationCard, Opening, Requisition } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Globe, Lock, UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { Link, useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { recruitmentApi, recruitmentKeys } from './api';
import { CandidateDialog } from './candidates';
import { StatusBadge, formatScore } from './shared';

/** Création (depuis une demande approuvée) ou modification d'une offre */
export function OpeningDialog({
  requisition,
  opening,
  onClose,
}: {
  requisition: Requisition | null;
  opening: Opening | null;
  onClose: (id?: string) => void;
}) {
  const t = useTranslations('recruitment');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [v, setV] = useState({
    title: opening?.title ?? requisition?.title ?? '',
    description: opening?.description ?? '',
    location: opening?.location ?? '',
    contractLabel: opening?.contractLabel ?? '',
    isPublic: opening?.isPublic ?? true,
  });
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: v.title,
        description: v.description,
        location: v.location.trim() || null,
        contractLabel: v.contractLabel.trim() || null,
        isPublic: v.isPublic,
      };
      return opening
        ? recruitmentApi.updateOpening(opening.id, body)
        : recruitmentApi.createOpening({ ...body, requisitionId: requisition!.id });
    },
    onSuccess: (o) => {
      void queryClient.invalidateQueries({ queryKey: recruitmentKeys.all });
      toast.success(t('saved'));
      onClose(o.id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid = v.title.trim().length >= 2 && v.description.trim().length >= 10;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={opening ? opening.title : t('openings.new')}
        description={t('openings.intro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="max-h-[65vh] space-y-3 overflow-y-auto pe-1">
          <Field id="op-title" label={t('fields.title')}>
            <Input
              id="op-title"
              maxLength={150}
              value={v.title}
              onChange={(e) => set({ title: e.target.value })}
            />
          </Field>
          <Field
            id="op-description"
            label={t('fields.description')}
            hint={t('openings.descriptionHint')}
          >
            <Textarea
              id="op-description"
              rows={8}
              maxLength={20000}
              value={v.description}
              onChange={(e) => set({ description: e.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="op-location" label={t('fields.location')}>
              <Input
                id="op-location"
                maxLength={150}
                value={v.location}
                onChange={(e) => set({ location: e.target.value })}
              />
            </Field>
            <Field id="op-contract" label={t('fields.contractLabel')}>
              <Input
                id="op-contract"
                maxLength={100}
                value={v.contractLabel}
                onChange={(e) => set({ contractLabel: e.target.value })}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={v.isPublic}
              onChange={(e) => set({ isPublic: e.target.checked })}
            />
            {t('openings.isPublic')}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            {tc('cancel')}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Offres : recruteurs (toutes) ; demandeur (celles de ses demandes) */
export function OpeningsPanel() {
  const t = useTranslations('recruitment');
  const format = useFormatDate();
  const list = useQuery({ queryKey: recruitmentKeys.openings, queryFn: recruitmentApi.openings });
  const rows = list.data ?? [];
  if (list.isLoading) return <p className="text-sm text-muted-foreground">{t('loading')}</p>;
  if (!rows.length) return <p className="text-sm text-muted-foreground">{t('openings.empty')}</p>;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {rows.map((o) => {
        const active = Object.entries(o.counts)
          .filter(([k]) => !['REJECTED', 'WITHDRAWN', 'HIRED'].includes(k))
          .reduce((a, [, n]) => a + n, 0);
        return (
          <li key={o.id}>
            <Link href={`/app/recruitment/openings/${o.id}`} className="block h-full">
              <Card className="h-full transition-colors hover:border-primary/50">
                <CardContent className="space-y-2 pt-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium">{o.title}</p>
                    <StatusBadge kind="opening" value={o.status} />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {o.reference} · {o.company.name}
                    {o.location && ` · ${o.location}`}
                  </p>
                  <p className="flex flex-wrap gap-2 text-sm">
                    <Badge>{t('openings.active', { count: active })}</Badge>
                    {(o.counts['HIRED'] ?? 0) > 0 && (
                      <Badge tone="success">
                        {t('openings.hired', { count: o.counts['HIRED'] ?? 0 })}
                      </Badge>
                    )}
                    {o.publishedAt && (
                      <span className="text-muted-foreground">
                        {t('openings.publishedOn', { date: format.date(o.publishedAt) })}
                      </span>
                    )}
                  </p>
                </CardContent>
              </Card>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function PipelineCard({ card }: { card: ApplicationCard }) {
  const t = useTranslations('recruitment');
  return (
    <li>
      <Link
        href={`/app/recruitment/applications/${card.id}`}
        className="block rounded-lg border bg-card p-3 text-sm shadow-sm transition-colors hover:border-primary/50"
      >
        <p className="font-medium">{card.candidate.name}</p>
        <p className="text-xs text-muted-foreground">{t(`source.${card.source}`)}</p>
        <p className="mt-1 flex flex-wrap items-center gap-1 text-xs">
          {card.evaluations > 0 && <Badge>{formatScore(card.score)}</Badge>}
          {card.offerStatus && <StatusBadge kind="offer" value={card.offerStatus} />}
          {card.status !== 'ACTIVE' && <StatusBadge kind="application" value={card.status} />}
        </p>
      </Link>
    </li>
  );
}

/** Offre : publication, pipeline en colonnes (vue Kanban), ajout de candidats */
export function OpeningPage({ id }: { id: string }) {
  const t = useTranslations('recruitment');
  const label = useLabel();
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState(false);
  const [adding, setAdding] = useState(false);
  const [closedShown, setClosedShown] = useState(false);
  const opening = useQuery({
    queryKey: recruitmentKeys.opening(id),
    queryFn: () => recruitmentApi.opening(id),
  });
  const pipeline = useQuery({
    queryKey: recruitmentKeys.pipeline(id),
    queryFn: () => recruitmentApi.pipeline(id),
  });
  const status = useMutation({
    mutationFn: (action: 'publish' | 'close') => recruitmentApi.setOpeningStatus(id, action),
    onSuccess: (o) => {
      queryClient.setQueryData(recruitmentKeys.opening(id), o);
      void queryClient.invalidateQueries({ queryKey: recruitmentKeys.openings });
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const o = opening.data;
  if (!o)
    return (
      <p className="text-sm text-muted-foreground">
        {opening.isError ? t('notFound') : t('loading')}
      </p>
    );
  const cards = pipeline.data ?? [];
  const closed = cards.filter((c) => c.status === 'REJECTED' || c.status === 'WITHDRAWN');
  return (
    <div className="space-y-6">
      <Link
        href="/app/recruitment?tab=openings"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <PageHeader
        title={o.title}
        subtitle={`${o.reference} · ${o.company.name} · ${t('openings.fromRequisition', { reference: o.requisition.reference })}`}
        actions={
          o.canManage && o.status !== 'CLOSED' ? (
            <>
              <Button variant="outline" onClick={() => setEdit(true)}>
                {t('edit')}
              </Button>
              {o.status === 'DRAFT' && (
                <Button disabled={status.isPending} onClick={() => status.mutate('publish')}>
                  {t('openings.publish')}
                </Button>
              )}
              <ConfirmDialog
                title={t('openings.closeTitle')}
                description={t('openings.closeText')}
                confirmLabel={t('openings.close')}
                onConfirm={() => status.mutateAsync('close')}
                trigger={(open) => (
                  <Button variant="outline" onClick={open}>
                    {t('openings.close')}
                  </Button>
                )}
              />
              <Button onClick={() => setAdding(true)}>
                <UserPlus aria-hidden />
                {t('candidates.add')}
              </Button>
            </>
          ) : undefined
        }
      />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge kind="opening" value={o.status} />
        <Badge>
          {o.isPublic ? (
            <Globe aria-hidden className="size-3" />
          ) : (
            <Lock aria-hidden className="size-3" />
          )}
          {t(o.isPublic ? 'openings.public' : 'openings.internal')}
        </Badge>
        {o.location && <span className="text-muted-foreground">{o.location}</span>}
        {o.contractLabel && <span className="text-muted-foreground">· {o.contractLabel}</span>}
      </div>
      <section aria-labelledby="pipeline-title" className="space-y-3">
        <h2 id="pipeline-title" className="text-lg font-semibold">
          {t('openings.pipeline')}
        </h2>
        <div className="flex gap-3 overflow-x-auto pb-2" data-testid="pipeline">
          {o.stages.map((s) => {
            const column = cards.filter(
              (c) => c.stage === s.code && (c.status === 'ACTIVE' || c.status === 'HIRED'),
            );
            return (
              <section
                key={s.code}
                aria-label={label(s.labels, s.code)}
                className="w-60 shrink-0 space-y-2 rounded-lg bg-muted/40 p-2"
              >
                <h3 className="flex items-center justify-between px-1 text-sm font-semibold">
                  {label(s.labels, s.code)}
                  <span className="text-xs text-muted-foreground">{column.length}</span>
                </h3>
                <ul className="space-y-2">
                  {column.map((c) => (
                    <PipelineCard key={c.id} card={c} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
        {closed.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-base">
                {t('openings.closedApplications', { count: closed.length })}
                <Button size="sm" variant="ghost" onClick={() => setClosedShown(!closedShown)}>
                  {t(closedShown ? 'hide' : 'show')}
                </Button>
              </CardTitle>
            </CardHeader>
            {closedShown && (
              <CardContent>
                <ul className="grid gap-2 sm:grid-cols-3">
                  {closed.map((c) => (
                    <PipelineCard key={c.id} card={c} />
                  ))}
                </ul>
              </CardContent>
            )}
          </Card>
        )}
      </section>
      <Card>
        <CardHeader>
          <CardTitle>{t('fields.description')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-line text-sm">{o.description}</p>
        </CardContent>
      </Card>
      {edit && <OpeningDialog requisition={null} opening={o} onClose={() => setEdit(false)} />}
      {adding && (
        <CandidateDialog
          openingId={o.id}
          onClose={(applicationId) => {
            setAdding(false);
            void queryClient.invalidateQueries({ queryKey: recruitmentKeys.pipeline(id) });
            if (applicationId) router.push(`/app/recruitment/applications/${applicationId}`);
          }}
        />
      )}
    </div>
  );
}
