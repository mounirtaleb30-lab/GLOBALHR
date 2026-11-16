'use client';

import {
  RISK_LEVELS,
  SUCCESSION_READINESS,
  type Position,
  type PositionDetail,
  type TalentPool,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeft, Plus } from 'lucide-react';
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
import { useCompanies } from '@/features/training/sessions';
import {
  EmploymentPicker,
  LabelsFields,
  emptyLabels,
  labelsBody,
} from '@/features/training/shared';
import { Link, useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { talentApi, talentKeys } from './api';
import { PlacementSummary, RISK_TONE, RiskBadge } from './shared';

function PositionDialog({
  position,
  onClose,
  onSaved,
}: {
  position: PositionDetail | null;
  onClose: () => void;
  onSaved: (p: PositionDetail) => void;
}) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const companies = useCompanies();
  const [code, setCode] = useState(position?.code ?? '');
  const [labels, setLabels] = useState(emptyLabels(position?.labels));
  const [companyId, setCompanyId] = useState(position?.company.id ?? '');
  const [incumbent, setIncumbent] = useState(position?.incumbent?.employmentId ?? '');
  const [isKey, setIsKey] = useState(position?.isKey ?? true);
  const [keyReason, setKeyReason] = useState(position?.keyReason ?? '');
  const save = useMutation({
    mutationFn: () =>
      talentApi.savePosition(
        position?.id ?? null,
        position
          ? {
              labels: labelsBody(labels),
              incumbentEmploymentId: incumbent || null,
              isKey,
              keyReason: isKey ? keyReason.trim() || null : null,
            }
          : {
              code,
              labels: labelsBody(labels),
              companyId,
              incumbentEmploymentId: incumbent || null,
              isKey,
              keyReason: isKey ? keyReason.trim() || null : null,
            },
      ),
    onSuccess: (p) => {
      void queryClient.invalidateQueries({ queryKey: talentKeys.positions });
      queryClient.setQueryData(talentKeys.position(p.id), p);
      toast.success(t('saved'));
      onSaved(p);
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={position ? position.code : t('positions.new')}
        description={t('positions.intro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {!position && (
              <Field id="po-code" label={t('code')}>
                <Input
                  id="po-code"
                  maxLength={30}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </Field>
            )}
            {!position && (
              <Field id="po-company" label={t('positions.company')}>
                <Select
                  id="po-company"
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                >
                  <option value="">{t('choose')}</option>
                  {(companies.data?.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.legalName}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          <LabelsFields id="po-labels" value={labels} onChange={setLabels} />
          {(companyId || position) && (
            <div className="space-y-1">
              <p className="text-sm font-medium">{t('positions.incumbent')}</p>
              <EmploymentPicker
                id="po-incumbent"
                value={incumbent}
                companyId={position?.company.id ?? companyId}
                onChange={(v) => setIncumbent(v)}
              />
              {incumbent && (
                <Button size="sm" variant="ghost" onClick={() => setIncumbent('')}>
                  {t('positions.vacant')}
                </Button>
              )}
            </div>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isKey} onChange={(e) => setIsKey(e.target.checked)} />
            {t('positions.isKey')}
          </label>
          {isKey && (
            <Field id="po-reason" label={t('positions.keyReason')}>
              <Textarea
                id="po-reason"
                rows={2}
                maxLength={1000}
                value={keyReason}
                onChange={(e) => setKeyReason(e.target.value)}
              />
            </Field>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={
              save.isPending || !labels.fr.trim() || (!position && (!code.trim() || !companyId))
            }
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Carte des risques des postes clés et liste des postes */
export function PositionsPanel() {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const label = useLabel();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const positions = useQuery({
    queryKey: talentKeys.positions,
    queryFn: () => talentApi.positions(),
  });
  const key = (positions.data ?? []).filter((p) => p.isKey && p.status === 'ACTIVE');
  const columns: ColumnDef<Position, unknown>[] = [
    {
      header: t('positions.position'),
      cell: ({ row }) => (
        <span className="block">
          <span className="block font-medium">{label(row.original.labels)}</span>
          <span className="block text-xs text-muted-foreground">
            {row.original.code} · {row.original.company.code}
            {row.original.isKey && ` · ${t('positions.key')}`}
          </span>
        </span>
      ),
    },
    {
      header: t('positions.incumbent'),
      cell: ({ row }) =>
        row.original.incumbent ? (
          <span className="block space-y-1">
            <span className="block">{row.original.incumbent.displayName}</span>
            <PlacementSummary placement={row.original.incumbent.placement} />
          </span>
        ) : (
          <Badge tone="warning">{t('positions.vacant')}</Badge>
        ),
    },
    {
      header: t('positions.successors'),
      cell: ({ row }) =>
        t('positions.successorCount', {
          count: row.original.successorCount,
          now: row.original.readyNow,
        }),
    },
    { header: t('positions.risk'), cell: ({ row }) => <RiskBadge risk={row.original.risk} /> },
    {
      header: tc('status'),
      cell: ({ row }) => t(`positionStatus.${row.original.status}`),
    },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap gap-2" aria-label={t('positions.riskMap')}>
          {RISK_LEVELS.map((r) => (
            <li key={r}>
              <Badge tone={RISK_TONE[r]}>
                {t('positions.riskCount', {
                  risk: t(`risk.${r}`),
                  count: key.filter((p) => p.risk === r).length,
                })}
              </Badge>
            </li>
          ))}
        </ul>
        <Button onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          {t('positions.new')}
        </Button>
      </div>
      <DataTable
        columns={columns}
        data={positions.data ?? []}
        loading={positions.isLoading}
        loadingLabel={tc('loading')}
        emptyLabel={t('positions.empty')}
        caption={t('positions.caption')}
        onRowClick={(p) => router.push(`/app/talent/positions/${p.id}`)}
      />
      {open && (
        <PositionDialog
          position={null}
          onClose={() => setOpen(false)}
          onSaved={(p) => router.push(`/app/talent/positions/${p.id}`)}
        />
      )}
    </div>
  );
}

export function PositionPage({ id }: { id: string }) {
  const t = useTranslations('talent');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const position = useQuery({
    queryKey: talentKeys.position(id),
    queryFn: () => talentApi.position(id),
  });
  const [edit, setEdit] = useState(false);
  const [successor, setSuccessor] = useState('');
  const [readiness, setReadiness] =
    useState<(typeof SUCCESSION_READINESS)[number]>('ONE_TWO_YEARS');
  const done = (p: PositionDetail) => {
    queryClient.setQueryData(talentKeys.position(id), p);
    void queryClient.invalidateQueries({ queryKey: talentKeys.positions });
  };
  const act = useMutation({
    mutationFn: (fn: () => Promise<PositionDetail>) => fn(),
    onSuccess: (p) => {
      done(p);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const p = position.data;
  if (!p) return null;
  return (
    <div className="space-y-6">
      <Link
        href="/app/talent?tab=positions"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <PageHeader
        title={label(p.labels)}
        subtitle={`${p.code} · ${p.company.name}${p.isKey ? ` · ${t('positions.key')}` : ''}`}
        actions={
          <>
            <Button variant="outline" onClick={() => setEdit(true)}>
              {t('edit')}
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                act.mutate(() =>
                  talentApi.savePosition(id, {
                    status: p.status === 'ACTIVE' ? 'CLOSED' : 'ACTIVE',
                  }),
                )
              }
            >
              {t(p.status === 'ACTIVE' ? 'positions.close' : 'positions.reopen')}
            </Button>
          </>
        }
      />
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>{t('positions.incumbent')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {p.incumbent ? (
              <>
                <p className="font-medium">{p.incumbent.displayName}</p>
                <PlacementSummary placement={p.incumbent.placement} />
              </>
            ) : (
              <>
                <Badge tone="warning">{t('positions.vacant')}</Badge>
                {p.suggestedIncumbents.length > 0 && (
                  <p className="text-muted-foreground">
                    {t('positions.suggested')} :{' '}
                    {p.suggestedIncumbents.map((s) => s.displayName).join(', ')}
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t('positions.risk')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <RiskBadge risk={p.risk} />
            <p className="text-muted-foreground">{t('positions.riskHelp')}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t('positions.keyReason')}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">{p.keyReason ?? '—'}</CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t('positions.successionPlan')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {p.successors.length === 0 && (
            <p className="text-sm text-muted-foreground">{t('positions.noSuccessor')}</p>
          )}
          <ol className="divide-y">
            {p.successors.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="space-y-1">
                  <span className="block font-medium">
                    {s.rank}. {s.person.displayName}
                  </span>
                  <PlacementSummary placement={s.placement} />
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <Select
                    aria-label={t('positions.readiness')}
                    value={s.readiness}
                    onChange={(e) =>
                      act.mutate(() =>
                        talentApi.updateSuccessor(id, s.id, { readiness: e.target.value }),
                      )
                    }
                  >
                    {SUCCESSION_READINESS.map((r) => (
                      <option key={r} value={r}>
                        {t(`readiness.${r}`)}
                      </option>
                    ))}
                  </Select>
                  <ConfirmDialog
                    title={t('positions.removeSuccessorTitle')}
                    description={t('positions.removeSuccessorIntro', {
                      name: s.person.displayName,
                    })}
                    confirmLabel={t('positions.removeSuccessor')}
                    onConfirm={() =>
                      talentApi
                        .removeSuccessor(id, s.id)
                        .then(done)
                        .catch((e: unknown) => {
                          toast.error(errorMessage(e));
                          throw e;
                        })
                    }
                    trigger={(open) => (
                      <Button size="sm" variant="ghost" onClick={open}>
                        {t('positions.removeSuccessor')}
                      </Button>
                    )}
                  />
                </span>
              </li>
            ))}
          </ol>
          {p.status === 'ACTIVE' && (
            <div className="flex flex-wrap items-end gap-2 border-t pt-4">
              <div className="min-w-0 flex-1">
                <EmploymentPicker
                  id="po-successor"
                  value={successor}
                  onChange={(v) => setSuccessor(v)}
                />
              </div>
              <Field id="po-readiness" label={t('positions.readiness')}>
                <Select
                  id="po-readiness"
                  value={readiness}
                  onChange={(e) => setReadiness(e.target.value as typeof readiness)}
                >
                  {SUCCESSION_READINESS.map((r) => (
                    <option key={r} value={r}>
                      {t(`readiness.${r}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button
                disabled={!successor || act.isPending}
                onClick={() =>
                  act.mutate(() =>
                    talentApi.addSuccessor(id, { employmentId: successor, readiness }).then((r) => {
                      setSuccessor('');
                      return r;
                    }),
                  )
                }
              >
                {t('positions.addSuccessor')}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      {edit && <PositionDialog position={p} onClose={() => setEdit(false)} onSaved={done} />}
    </div>
  );
}

// ---- Viviers -------------------------------------------------------------------------------
function PoolDialog({
  pool,
  onClose,
}: {
  pool: TalentPool | null;
  onClose: (id?: string) => void;
}) {
  const t = useTranslations('talent');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(pool?.code ?? '');
  const [labels, setLabels] = useState(emptyLabels(pool?.labels));
  const [description, setDescription] = useState(pool?.description ?? '');
  const [isActive, setIsActive] = useState(pool?.isActive ?? true);
  const save = useMutation({
    mutationFn: () =>
      talentApi.savePool(pool?.id ?? null, {
        ...(!pool && { code }),
        labels: labelsBody(labels),
        description: description.trim() || null,
        isActive,
      }),
    onSuccess: (p) => {
      void queryClient.invalidateQueries({ queryKey: talentKeys.pools });
      queryClient.setQueryData(talentKeys.pool(p.id), p);
      toast.success(t('saved'));
      onClose(p.id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={pool ? pool.code : t('pools.new')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="space-y-4">
          {!pool && (
            <Field id="pl-code" label={t('code')}>
              <Input
                id="pl-code"
                maxLength={30}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
          )}
          <LabelsFields id="pl-labels" value={labels} onChange={setLabels} />
          <Field id="pl-desc" label={t('pools.description')}>
            <Textarea
              id="pl-desc"
              rows={2}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            {t('active')}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={save.isPending || !labels.fr.trim() || (!pool && !code.trim())}
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PoolsPanel() {
  const t = useTranslations('talent');
  const label = useLabel();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const pools = useQuery({ queryKey: talentKeys.pools, queryFn: talentApi.pools });
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          {t('pools.new')}
        </Button>
      </div>
      {(pools.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('pools.empty')}</p>
      )}
      <ul className="divide-y rounded-xl border bg-card">
        {(pools.data ?? []).map((p) => (
          <li key={p.id}>
            <button
              type="button"
              className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-start hover:bg-muted/50"
              onClick={() => router.push(`/app/talent/pools/${p.id}`)}
            >
              <span>
                <span className="block font-medium">{label(p.labels)}</span>
                <span className="block text-xs text-muted-foreground">
                  {p.description ?? p.code}
                </span>
              </span>
              <span className="flex gap-1.5">
                {!p.isActive && <Badge>{t('inactive')}</Badge>}
                <Badge tone="success">{t('pools.memberCount', { count: p.memberCount })}</Badge>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <PoolDialog
          pool={null}
          onClose={(id) => {
            setOpen(false);
            if (id) router.push(`/app/talent/pools/${id}`);
          }}
        />
      )}
    </div>
  );
}

export function PoolPage({ id }: { id: string }) {
  const t = useTranslations('talent');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const pool = useQuery({ queryKey: talentKeys.pool(id), queryFn: () => talentApi.pool(id) });
  const [edit, setEdit] = useState(false);
  const [pick, setPick] = useState('');
  const act = useMutation({
    mutationFn: (fn: () => ReturnType<typeof talentApi.pool>) => fn(),
    onSuccess: (p) => {
      queryClient.setQueryData(talentKeys.pool(id), p);
      void queryClient.invalidateQueries({ queryKey: talentKeys.pools });
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const p = pool.data;
  if (!p) return null;
  return (
    <div className="space-y-6">
      <Link
        href="/app/talent?tab=pools"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <PageHeader
        title={label(p.labels)}
        subtitle={p.description ?? p.code}
        actions={
          <Button variant="outline" onClick={() => setEdit(true)}>
            {t('edit')}
          </Button>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('pools.members', { count: p.memberCount })}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {p.members.length === 0 && (
              <p className="text-sm text-muted-foreground">{t('pools.noMember')}</p>
            )}
            <ul className="divide-y">
              {p.members.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span className="space-y-1">
                    <span className="block font-medium">{m.person.displayName}</span>
                    <span className="block text-xs text-muted-foreground">
                      {t('pools.since', { date: format.date(m.addedAt) })}
                      {m.reason && ` · ${m.reason}`}
                    </span>
                    <PlacementSummary placement={m.placement} />
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => act.mutate(() => talentApi.removeMember(id, m.id))}
                  >
                    {t('pools.removeMember')}
                  </Button>
                </li>
              ))}
            </ul>
            {p.isActive && (
              <div className="flex flex-wrap items-end gap-2 border-t pt-4">
                <div className="min-w-0 flex-1">
                  <EmploymentPicker id="pl-member" value={pick} onChange={(v) => setPick(v)} />
                </div>
                <Button
                  disabled={!pick || act.isPending}
                  onClick={() =>
                    act.mutate(() =>
                      talentApi.addMember(id, { employmentId: pick }).then((r) => (setPick(''), r)),
                    )
                  }
                >
                  {t('add')}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t('pools.suggestions')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{t('pools.suggestionsHelp')}</p>
            <ul className="divide-y">
              {p.suggestions.map((s) => (
                <li
                  key={s.employmentId}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <span className="space-y-1">
                    <span className="block font-medium">{s.displayName}</span>
                    <PlacementSummary placement={s.placement} />
                  </span>
                  {p.isActive && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        act.mutate(() => talentApi.addMember(id, { employmentId: s.employmentId }))
                      }
                    >
                      {t('add')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
      {edit && <PoolDialog pool={p} onClose={() => setEdit(false)} />}
    </div>
  );
}
