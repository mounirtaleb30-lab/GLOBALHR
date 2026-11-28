'use client';

import { type Campaign, type CampaignPopulation, REVIEW_KINDS } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Rocket, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { LabelsFields, emptyLabels, labelsBody } from '@/features/training/shared';
import { useCompanies } from '@/features/training/sessions';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { performanceApi, performanceKeys } from './api';
import { ReviewsTable } from './reviews-table';

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

export function CampaignDialog({
  campaign,
  onClose,
  onSaved,
}: {
  campaign: Campaign | null;
  onClose: () => void;
  onSaved?: (c: Campaign) => void;
}) {
  const t = useTranslations('performance');
  const tt = useTranslations('training');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const companies = useCompanies();
  const templates = useQuery({
    queryKey: performanceKeys.templates,
    queryFn: performanceApi.templates,
  });
  const year = new Date().getFullYear();
  const [d, setD] = useState({
    code: campaign?.code ?? `EA${year}`,
    labels: emptyLabels(campaign?.labels),
    kind: campaign?.kind ?? 'ANNUAL',
    year: String(campaign?.year ?? year),
    companyIds: campaign?.companyIds ?? ([] as string[]),
    hiredBefore: campaign?.hiredBefore ?? inDays(0),
    dueDate: campaign?.dueDate ?? inDays(45),
    selfAssessment: campaign?.selfAssessment ?? true,
    hrReview: campaign?.hrReview ?? false,
    signature: campaign?.signature ?? true,
    // Processus ADR-086 proposé par défaut pour une nouvelle campagne
    objectivesByEmployee: campaign?.objectivesByEmployee ?? true,
    selfAssessmentOpensOn: campaign?.selfAssessmentOpensOn ?? inDays(30),
    defaultTemplateId: campaign?.defaultTemplateId ?? '',
    populations: campaign?.populations ?? ([] as CampaignPopulation[]),
  });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        labels: labelsBody(d.labels),
        kind: d.kind,
        year: Number(d.year),
        companyIds: d.companyIds,
        hiredBefore: d.hiredBefore,
        dueDate: d.dueDate,
        selfAssessment: d.selfAssessment,
        hrReview: d.hrReview,
        signature: d.signature,
        objectivesByEmployee: d.objectivesByEmployee,
        selfAssessmentOpensOn: d.objectivesByEmployee ? d.selfAssessmentOpensOn || null : null,
        defaultTemplateId: d.defaultTemplateId,
        populations: d.populations.filter((p) => p.templateId),
      };
      return performanceApi.saveCampaign(
        campaign?.id ?? null,
        campaign ? body : { ...body, code: d.code },
      );
    },
    onSuccess: (c) => {
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'performance'] });
      toast.success(t('saved'));
      onClose();
      onSaved?.(c);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const active = (templates.data ?? []).filter((x) => x.isActive);
  const ready = d.labels.fr.trim() && d.companyIds.length && d.defaultTemplateId && d.code.trim();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={campaign ? label(campaign.labels) : t('campaigns.new')}
        closeLabel={tc('close')}
        className="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {!campaign && (
              <Field id="cmp-code" label={tt('code')}>
                <Input
                  id="cmp-code"
                  maxLength={30}
                  value={d.code}
                  onChange={(e) => setD({ ...d, code: e.target.value })}
                />
              </Field>
            )}
            <Field id="cmp-kind" label={t('campaigns.kind')}>
              <Select
                id="cmp-kind"
                value={d.kind}
                onChange={(e) => setD({ ...d, kind: e.target.value as typeof d.kind })}
              >
                {REVIEW_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kind.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="cmp-year" label={t('campaigns.year')}>
              <Input
                id="cmp-year"
                type="number"
                value={d.year}
                onChange={(e) => setD({ ...d, year: e.target.value })}
              />
            </Field>
          </div>
          <LabelsFields
            id="cmp-labels"
            value={d.labels}
            onChange={(labels) => setD({ ...d, labels })}
          />
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">{t('campaigns.companies')}</legend>
            <div className="flex flex-wrap gap-3">
              {(companies.data?.data ?? []).map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--color-primary)]"
                    checked={d.companyIds.includes(c.id)}
                    onChange={(e) =>
                      setD({
                        ...d,
                        companyIds: e.target.checked
                          ? [...d.companyIds, c.id]
                          : d.companyIds.filter((x) => x !== c.id),
                      })
                    }
                  />
                  {c.legalName}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field id="cmp-hired" label={t('campaigns.hiredBefore')}>
              <Input
                id="cmp-hired"
                type="date"
                value={d.hiredBefore}
                onChange={(e) => setD({ ...d, hiredBefore: e.target.value })}
              />
            </Field>
            <Field id="cmp-due" label={t('campaigns.dueDate')}>
              <Input
                id="cmp-due"
                type="date"
                value={d.dueDate}
                onChange={(e) => setD({ ...d, dueDate: e.target.value })}
              />
            </Field>
            <Field id="cmp-template" label={t('campaigns.defaultTemplate')}>
              <Select
                id="cmp-template"
                value={d.defaultTemplateId}
                onChange={(e) => setD({ ...d, defaultTemplateId: e.target.value })}
              >
                <option value="">{tt('picker.choose')}</option>
                {active.map((x) => (
                  <option key={x.id} value={x.id}>
                    {label(x.labels)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <fieldset className="space-y-2 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{t('campaigns.process')}</legend>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-[var(--color-primary)]"
                checked={d.objectivesByEmployee}
                onChange={(e) => setD({ ...d, objectivesByEmployee: e.target.checked })}
              />
              <span>
                {t('campaigns.step.objectivesByEmployee')}
                <span className="block text-xs text-muted-foreground">
                  {t('campaigns.objectivesByEmployeeHint')}
                </span>
              </span>
            </label>
            {d.objectivesByEmployee && (
              <Field
                id="cmp-opens"
                label={t('campaigns.selfAssessmentOpensOn')}
                hint={t('campaigns.selfAssessmentOpensOnHint')}
                className="max-w-xs"
              >
                <Input
                  id="cmp-opens"
                  type="date"
                  value={d.selfAssessmentOpensOn}
                  max={d.dueDate}
                  onChange={(e) => setD({ ...d, selfAssessmentOpensOn: e.target.value })}
                />
              </Field>
            )}
          </fieldset>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">{t('campaigns.steps')}</legend>
            {(['selfAssessment', 'hrReview', 'signature'] as const).map((k) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--color-primary)]"
                  checked={d[k]}
                  onChange={(e) => setD({ ...d, [k]: e.target.checked })}
                />
                {t(`campaigns.step.${k}`)}
              </label>
            ))}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('campaigns.populations')}</legend>
            <p className="text-xs text-muted-foreground">{t('campaigns.populationsHint')}</p>
            {d.populations.map((p, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <Field id={`pop-company-${i}`} label={t('campaigns.company')} className="w-48">
                  <Select
                    id={`pop-company-${i}`}
                    value={p.companyId ?? ''}
                    onChange={(e) =>
                      setD({
                        ...d,
                        populations: d.populations.map((x, j) =>
                          j === i ? { ...x, companyId: e.target.value || null } : x,
                        ),
                      })
                    }
                  >
                    <option value="">{t('campaigns.any')}</option>
                    {(companies.data?.data ?? [])
                      .filter((c) => d.companyIds.includes(c.id))
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.legalName}
                        </option>
                      ))}
                  </Select>
                </Field>
                <Field id={`pop-template-${i}`} label={t('campaigns.template')} className="flex-1">
                  <Select
                    id={`pop-template-${i}`}
                    value={p.templateId}
                    onChange={(e) =>
                      setD({
                        ...d,
                        populations: d.populations.map((x, j) =>
                          j === i ? { ...x, templateId: e.target.value } : x,
                        ),
                      })
                    }
                  >
                    <option value="">{tt('picker.choose')}</option>
                    {active.map((x) => (
                      <option key={x.id} value={x.id}>
                        {label(x.labels)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={tt('remove')}
                  onClick={() =>
                    setD({ ...d, populations: d.populations.filter((_, j) => j !== i) })
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            ))}
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setD({
                  ...d,
                  populations: [
                    ...d.populations,
                    { templateId: '', companyId: null, jobId: null, orgUnitId: null },
                  ],
                })
              }
            >
              <Plus aria-hidden />
              {t('campaigns.addPopulation')}
            </Button>
          </fieldset>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CampaignPage({ id }: { id: string }) {
  const t = useTranslations('performance');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const campaign = useQuery({
    queryKey: performanceKeys.campaign(id),
    queryFn: () => performanceApi.campaign(id),
  });
  const draft = campaign.data?.status === 'DRAFT';
  const preview = useQuery({
    queryKey: performanceKeys.preview(id),
    queryFn: () => performanceApi.preview(id),
    enabled: draft,
  });
  const reviews = useQuery({
    queryKey: performanceKeys.campaignReviews(id),
    queryFn: () => performanceApi.campaignReviews(id),
    enabled: !!campaign.data && !draft,
  });
  const [editing, setEditing] = useState(false);
  const act = useMutation({
    mutationFn: (fn: () => Promise<Campaign>) => fn(),
    onSuccess: (c) => {
      queryClient.setQueryData(performanceKeys.campaign(id), c);
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'performance'] });
      toast.success(t('saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const c = campaign.data;
  if (!c) return <p className="text-sm text-muted-foreground">{t('loading')}</p>;
  return (
    <div className="space-y-6">
      <PageHeader
        title={label(c.labels)}
        subtitle={`${c.code} · ${t(`kind.${c.kind}`)} · ${c.year} · ${t('campaigns.dueOn', { date: format.date(c.dueDate) })}`}
        actions={
          <>
            <Link href="/app/performance" className={buttonVariants({ variant: 'outline' })}>
              {t('back')}
            </Link>
            {draft && (
              <>
                <Button variant="outline" onClick={() => setEditing(true)}>
                  {t('edit')}
                </Button>
                <ConfirmDialog
                  trigger={(open) => (
                    <Button onClick={open}>
                      <Rocket aria-hidden />
                      {t('campaigns.launch')}
                    </Button>
                  )}
                  title={t('campaigns.launchTitle')}
                  description={t('campaigns.launchIntro', { count: preview.data?.eligible ?? 0 })}
                  confirmLabel={t('campaigns.launch')}
                  onConfirm={() => act.mutateAsync(() => performanceApi.launch(id))}
                />
              </>
            )}
            {c.status === 'LAUNCHED' && (
              <ConfirmDialog
                trigger={(open) => (
                  <Button variant="outline" onClick={open}>
                    {t('campaigns.close')}
                  </Button>
                )}
                title={t('campaigns.closeTitle')}
                description={t('campaigns.closeIntro')}
                confirmLabel={t('campaigns.close')}
                destructive
                onConfirm={() => act.mutateAsync(() => performanceApi.close(id))}
              />
            )}
          </>
        }
      />
      <div className="flex flex-wrap gap-2">
        <Badge tone={c.status === 'LAUNCHED' ? 'warning' : 'neutral'}>
          {t(`campaignStatus.${c.status}`)}
        </Badge>
        {(['objectivesByEmployee', 'selfAssessment', 'hrReview', 'signature'] as const)
          .filter((k) => c[k])
          .map((k) => (
            <Badge key={k} tone="neutral">
              {t(`campaigns.step.${k}`)}
            </Badge>
          ))}
        {c.objectivesByEmployee && c.selfAssessmentOpensOn && (
          <Badge tone="neutral">
            {t('campaigns.opensOn', { date: format.date(c.selfAssessmentOpensOn) })}
          </Badge>
        )}
      </div>
      {draft && preview.data && (
        <Card>
          <CardHeader>
            <CardTitle>{t('campaigns.preview')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>{t('campaigns.eligible', { count: preview.data.eligible })}</p>
            {preview.data.withoutEvaluator > 0 && (
              <p className="text-warning">
                {t('campaigns.withoutEvaluator', { count: preview.data.withoutEvaluator })}
              </p>
            )}
            <ul className="list-disc ps-5 text-muted-foreground">
              {preview.data.byTemplate.map((b) => (
                <li key={b.templateId}>
                  {label(b.labels)} : {b.count}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      {!draft && (
        <ReviewsTable
          rows={reviews.data ?? []}
          loading={reviews.isLoading}
          caption={t('campaigns.reviews')}
        />
      )}
      {editing && <CampaignDialog campaign={c} onClose={() => setEditing(false)} />}
    </div>
  );
}
