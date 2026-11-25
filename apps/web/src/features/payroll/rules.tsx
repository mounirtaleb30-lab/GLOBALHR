'use client';

import {
  PAYROLL_COMPONENT_KINDS,
  PAYROLL_HOST_INPUTS,
  type PayrollContent,
  type PayrollIssue,
  type PayrollRuleSet,
  type PayrollVersionDetail,
  type PayrollVersionSummary,
  payrollRulesFileSchema,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Pencil, Plus, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';
import { CreateRuleSetDialog, downloadJson } from './create-rule-set';
import { completeLabels } from './format';

type Labels = { fr: string; en: string; ar: string };
type Component = PayrollContent['components'][number];
type Constant = PayrollContent['constants'][number];
type Input_ = PayrollContent['inputs'][number];
type Scale = PayrollContent['scales'][number];

const CODE = /^[A-Z][A-Z0-9_]{0,39}$/;

/** Message d'aide d'un code saisi (vide : aucun message) */
const codeError = (code: string, t: (key: string) => string) =>
  code && !CODE.test(code) ? t('editor.codeInvalid') : undefined;
const EXPRESSION_FIELDS = [
  'applicability',
  'base',
  'ceiling',
  'scaleInput',
  'rateEmployee',
  'rateEmployer',
  'amount',
] as const;

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['tenant', 'payroll'] });
}

export function StatusBadges({ version }: { version: PayrollVersionSummary }) {
  const t = useTranslations('payroll');
  return (
    <span className="flex flex-wrap gap-1.5">
      <Badge tone={version.status === 'PUBLISHED' ? 'success' : 'neutral'}>
        {t(`status.${version.status}`)}
      </Badge>
      {version.status !== 'DRAFT' && (
        <Badge tone={version.validationStatus === 'VALIDATED' ? 'success' : 'neutral'}>
          {t(`validation.${version.validationStatus}`)}
        </Badge>
      )}
    </span>
  );
}

export function LabelsFields({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: Labels;
  onChange: (v: Labels) => void;
}) {
  const t = useTranslations('payroll.editor');
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {(['fr', 'en', 'ar'] as const).map((locale) => (
        <Field key={locale} id={`${idPrefix}-${locale}`} label={t(`label_${locale}`)}>
          <Input
            id={`${idPrefix}-${locale}`}
            dir={locale === 'ar' ? 'rtl' : 'ltr'}
            value={value[locale]}
            onChange={(e) => onChange({ ...value, [locale]: e.target.value })}
          />
        </Field>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Installation d'un pack pays
// ---------------------------------------------------------------------------
function PackInstaller() {
  const t = useTranslations('payroll');
  const label = useLabel();
  const can = useCan();
  const refresh = useRefresh();
  const errorMessage = useApiErrorMessage();
  const packs = useQuery({ queryKey: payrollKeys.packs, queryFn: payrollApi.packs });
  const install = useMutation({
    mutationFn: payrollApi.install,
    onSuccess: async () => {
      toast.success(t('installed'));
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('packs')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{t('packsIntro')}</p>
        {packs.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(packs.error)}
          </p>
        )}
        <ul className="space-y-3">
          {(packs.data ?? []).map((pack) => (
            <li key={pack.code} className="rounded-xl border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-medium">
                    {label(pack.label)}{' '}
                    <span className="text-muted-foreground">v{pack.version}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{pack.legalReference}</p>
                  <Badge>{t('validation.TO_VALIDATE')}</Badge>
                </div>
                {pack.canInstall ? (
                  <Button disabled={install.isPending} onClick={() => install.mutate(pack.code)}>
                    {t('install')}
                  </Button>
                ) : (
                  !pack.installed && (
                    <p className="max-w-xs text-xs text-muted-foreground">
                      {can('payroll.rules:manage')
                        ? t('outOfScope', { country: pack.country })
                        : t('installNeedsRights')}
                    </p>
                  )
                )}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Jeux de règles et versions
// ---------------------------------------------------------------------------
export function PayrollRules() {
  const t = useTranslations('payroll');
  const tc = useTranslations('common');
  const label = useLabel();
  const can = useCan();
  const refresh = useRefresh();
  const { date, dateTime } = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const sets = useQuery({ queryKey: payrollKeys.ruleSets, queryFn: payrollApi.ruleSets });
  const packs = useQuery({
    queryKey: payrollKeys.packs,
    queryFn: payrollApi.packs,
    enabled: can('payroll.rules:manage'),
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [draftFor, setDraftFor] = useState<PayrollRuleSet | null>(null);
  const [creating, setCreating] = useState(false);
  // Mise à jour du pack : brouillon au 1er du mois en cours (modifiable avant publication)
  const fromPack = useMutation({
    mutationFn: (ruleSetId: string) =>
      payrollApi.createDraft(ruleSetId, {
        fromPack: true,
        effectiveFrom: `${new Date().toISOString().slice(0, 7)}-01`,
      }),
    onSuccess: async (v) => {
      toast.success(t('updateDraftCreated'));
      setSelected(v.id);
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const all = (sets.data ?? []).flatMap((s) => s.versions);
  const setOf = (versionId: string) =>
    (sets.data ?? []).find((s) => s.versions.some((v) => v.id === versionId));
  const current = selected && all.some((v) => v.id === selected) ? selected : (all[0]?.id ?? null);

  if (sets.isLoading) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (sets.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(sets.error)}
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {can('payroll.rules:manage') && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
          <p className="text-sm text-muted-foreground">{t('createSet.teaser')}</p>
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus aria-hidden />
            {t('createSet.open')}
          </Button>
        </div>
      )}
      {creating && (
        <CreateRuleSetDialog
          sets={sets.data ?? []}
          onClose={() => setCreating(false)}
          onCreated={async (id) => {
            setCreating(false);
            setSelected(id);
            await refresh();
          }}
        />
      )}
      {(sets.data ?? []).length === 0 && <PackInstaller />}
      {(sets.data ?? []).map((set) => (
        <Card key={set.id}>
          <CardHeader>
            <CardTitle>
              {label(set.labels)}{' '}
              <span className="text-sm font-normal text-muted-foreground">
                {set.countryCode} · {set.currency}
                {set.sourcePack ? ` · ${t('fromPack', { pack: set.sourcePack })}` : ''}
              </span>
            </CardTitle>
            {set.canManage && !set.versions.some((v) => v.status === 'DRAFT') && (
              <span className="flex flex-wrap gap-2">
                {(() => {
                  const pack = packs.data?.find(
                    (p) => p.country === set.countryCode && p.updateAvailable,
                  );
                  return pack ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={fromPack.isPending}
                      onClick={() => fromPack.mutate(set.id)}
                    >
                      {t('updateFromPack', { version: pack.version })}
                    </Button>
                  ) : null;
                })()}
                <Button size="sm" onClick={() => setDraftFor(set)}>
                  <Plus aria-hidden />
                  {t('newDraft')}
                </Button>
              </span>
            )}
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('versions')}</caption>
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('version')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('state')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('effectiveFrom')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('published')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('validated')}
                    </th>
                    <th scope="col" className="px-3 py-2">
                      <span className="sr-only">{t('editor.actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {set.versions.map((v) => (
                    <tr
                      key={v.id}
                      className={v.id === current ? 'bg-primary-soft' : 'border-t'}
                      aria-current={v.id === current ? 'true' : undefined}
                    >
                      <td className="px-3 py-2 font-medium">v{v.versionNumber}</td>
                      <td className="px-3 py-2">
                        <StatusBadges version={v} />
                      </td>
                      <td className="px-3 py-2">{date(v.effectiveFrom)}</td>
                      <td className="px-3 py-2">
                        {v.publishedAt
                          ? `${dateTime(v.publishedAt)} · ${v.publishedBy?.displayName ?? '—'}`
                          : '—'}
                      </td>
                      <td className="px-3 py-2">
                        {v.validatedAt
                          ? `${dateTime(v.validatedAt)} · ${v.validatedBy?.displayName ?? '—'}`
                          : '—'}
                      </td>
                      <td className="px-3 py-2 text-end">
                        <Button size="sm" variant="outline" onClick={() => setSelected(v.id)}>
                          {t('open')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ))}
      {current && (
        <VersionPanel
          key={current}
          id={current}
          canManage={setOf(current)?.canManage ?? false}
          canValidate={setOf(current)?.canValidate ?? false}
          onDeleted={() => setSelected(null)}
        />
      )}
      {draftFor && (
        <NewDraftDialog
          set={draftFor}
          onClose={() => setDraftFor(null)}
          onCreated={async (id) => {
            setDraftFor(null);
            setSelected(id);
            await refresh();
          }}
        />
      )}
    </div>
  );
}

function NewDraftDialog({
  set,
  onClose,
  onCreated,
}: {
  set: PayrollRuleSet;
  onClose: () => void;
  onCreated: (id: string) => Promise<void>;
}) {
  const t = useTranslations('payroll');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const published = set.versions.filter((v) => v.status !== 'DRAFT');
  const [from, setFrom] = useState(published[0]?.id ?? '');
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const create = useMutation({
    mutationFn: () =>
      payrollApi.createDraft(set.id, {
        ...(from ? { fromVersionId: from } : {}),
        effectiveFrom: `${month}-01`,
      }),
    onSuccess: (v) => onCreated(v.id),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('newDraft')}
        description={t('newDraftIntro')}
        closeLabel={tc('close')}
      >
        <div className="space-y-4">
          <Field id="draft-from" label={t('copyOf')}>
            <Select id="draft-from" value={from} onChange={(e) => setFrom(e.target.value)}>
              {published.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.versionNumber} — {t(`status.${v.status}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="draft-month" label={t('effectiveMonth')} hint={t('effectiveHint')}>
            <Input
              id="draft-month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!month || !from || create.isPending} onClick={() => create.mutate()}>
            {t('createDraft')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Version : contenu, édition du brouillon, publication, validation
// ---------------------------------------------------------------------------
function IssuesList({ issues }: { issues: readonly PayrollIssue[] }) {
  const t = useTranslations('payroll');
  if (!issues.length) return null;
  return (
    <div
      role="alert"
      className="space-y-2 rounded-xl border border-destructive/30 bg-destructive-soft px-4 py-3 text-sm text-destructive"
    >
      <p className="font-medium">{t('issuesTitle', { count: issues.length })}</p>
      <ul className="list-disc space-y-1 ps-5">
        {issues.map((issue, index) => (
          <li key={`${issue.path}-${issue.code}-${index}`}>
            <code className="text-xs">{issue.path}</code> — {t(`issues.${issue.code}`)}
            {issue.cycle ? ` (${issue.cycle.join(' → ')})` : ''}
            {issue.detail ? ` [${issue.detail}]` : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}

function VersionPanel({
  id,
  canManage,
  canValidate,
  onDeleted,
}: {
  id: string;
  /** Droits sur le PAYS de ces règles (périmètre), fournis par le serveur */
  canManage: boolean;
  canValidate: boolean;
  onDeleted: () => void;
}) {
  const t = useTranslations('payroll');
  const tc = useTranslations('common');
  const refresh = useRefresh();
  const errorMessage = useApiErrorMessage();
  const { dateTime } = useFormatDate();
  const query = useQuery({
    queryKey: payrollKeys.version(id),
    queryFn: () => payrollApi.version(id),
  });
  const version = query.data;
  const editable = version?.status === 'DRAFT' && canManage;
  const [content, setContent] = useState<PayrollContent | null>(null);
  const [month, setMonth] = useState('');
  const [validating, setValidating] = useState(false);

  useEffect(() => {
    if (version) {
      setContent(structuredClone(version.content));
      setMonth(version.effectiveFrom.slice(0, 7));
    }
  }, [version]);

  const dirty =
    !!version &&
    !!content &&
    (JSON.stringify(content) !== JSON.stringify(version.content) ||
      `${month}-01` !== version.effectiveFrom);

  const onDone = async (message: string, detail?: PayrollVersionDetail) => {
    toast.success(message);
    if (detail) setContent(structuredClone(detail.content));
    await refresh();
  };
  const save = useMutation({
    mutationFn: () =>
      payrollApi.updateDraft(id, {
        content: content as PayrollContent,
        effectiveFrom: `${month}-01`,
        version: (version as PayrollVersionDetail).version,
      }),
    onSuccess: (d) => onDone(t('saved'), d),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const publish = useMutation({
    mutationFn: () => payrollApi.publish(id, (version as PayrollVersionDetail).version),
    onSuccess: (d) => onDone(t('publishedToast'), d),
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (query.isLoading || !version || !content) {
    return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  }
  const update = (next: PayrollContent) => setContent(next);

  return (
    <Card role="region" aria-label={t('versionTitle', { number: version.versionNumber })}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {t('versionTitle', { number: version.versionNumber })}
          <StatusBadges version={version} />
        </CardTitle>
        <span className="flex flex-wrap gap-2">
          {editable && (
            <>
              <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
                {t('save')}
              </Button>
              <ConfirmDialog
                trigger={(open) => (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={dirty || version.issues.length > 0}
                    onClick={open}
                  >
                    {t('publish')}
                  </Button>
                )}
                title={t('publishTitle')}
                description={t('publishIntro')}
                confirmLabel={t('publish')}
                onConfirm={() => publish.mutateAsync()}
              />
              <ConfirmDialog
                trigger={(open) => (
                  <Button size="sm" variant="destructive" onClick={open}>
                    <Trash2 aria-hidden />
                    {t('deleteDraft')}
                  </Button>
                )}
                title={t('deleteDraftTitle')}
                description={t('deleteDraftIntro')}
                confirmLabel={t('editor.delete')}
                destructive
                onConfirm={async () => {
                  try {
                    await payrollApi.deleteDraft(id);
                    toast.success(t('deleted'));
                    onDeleted();
                    await refresh();
                  } catch (e) {
                    toast.error(errorMessage(e));
                    throw e;
                  }
                }}
              />
            </>
          )}
          {version.status === 'PUBLISHED' &&
            version.validationStatus === 'TO_VALIDATE' &&
            canValidate && (
              <Button size="sm" onClick={() => setValidating(true)}>
                <ShieldCheck aria-hidden />
                {t('validate')}
              </Button>
            )}
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              try {
                const file = await payrollApi.exportVersion(id);
                downloadJson(
                  `regles-paie-${file.countryCode}-v${version.versionNumber}.json`,
                  file,
                );
              } catch (e) {
                toast.error(errorMessage(e));
              }
            }}
          >
            <Download aria-hidden />
            {t('exportFile')}
          </Button>
          {editable && (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-input bg-card px-3 py-1.5 text-xs font-medium shadow-sm hover:bg-muted">
              <Upload aria-hidden className="size-4" />
              {t('importFile')}
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={async (e) => {
                  const selected = e.target.files?.[0];
                  e.target.value = '';
                  if (!selected) return;
                  try {
                    const parsed = payrollRulesFileSchema.safeParse(
                      JSON.parse(await selected.text()),
                    );
                    if (!parsed.success) throw new Error('format');
                    // Remplace le contenu du brouillon (à enregistrer) ; rien n'est publié
                    setContent(parsed.data.content);
                    toast.success(t('imported'));
                  } catch {
                    toast.error(t('createSet.fileInvalid'));
                  }
                }}
              />
            </label>
          )}
        </span>
      </CardHeader>
      <CardContent className="space-y-4">
        {version.validationStatus === 'TO_VALIDATE' ? (
          <p
            role="note"
            className="rounded-xl border bg-muted px-4 py-3 text-sm text-muted-foreground"
          >
            {t('toValidateBanner')}
          </p>
        ) : (
          <p className="rounded-xl border border-success/30 bg-success-soft px-4 py-3 text-sm text-success">
            {t('validatedBanner', {
              name: version.validatedBy?.displayName ?? '—',
              date: dateTime(version.validatedAt),
            })}
            {version.validationComment ? ` « ${version.validationComment} »` : ''}
          </p>
        )}
        <div className="flex flex-wrap items-end gap-4 text-sm">
          {editable ? (
            <Field id="version-month" label={t('effectiveMonth')} hint={t('effectiveHint')}>
              <Input
                id="version-month"
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
              />
            </Field>
          ) : (
            <p>
              {t('effectiveFrom')} : <strong>{version.effectiveFrom}</strong>
            </p>
          )}
          <p className="text-muted-foreground">
            {t('source')} : {version.source}
          </p>
          {version.contentUpdatedBy && (
            <p className="text-muted-foreground">
              {t('lastAuthor')} : {version.contentUpdatedBy.displayName}
            </p>
          )}
        </div>
        {dirty && <p className="text-sm text-warning">{t('unsaved')}</p>}
        <IssuesList issues={version.issues} />
        {editable ? (
          <Field id="version-reference" label={t('editor.generalReference')}>
            <Textarea
              id="version-reference"
              rows={2}
              value={content.legalReference}
              onChange={(e) => update({ ...content, legalReference: e.target.value })}
            />
          </Field>
        ) : (
          <p className="text-xs text-muted-foreground">{content.legalReference}</p>
        )}
        <Tabs defaultValue="components">
          <TabsList>
            <TabsTrigger value="components">
              {t('tabs.components')} ({content.components.length})
            </TabsTrigger>
            <TabsTrigger value="constants">
              {t('tabs.constants')} ({content.constants.length})
            </TabsTrigger>
            <TabsTrigger value="scales">
              {t('tabs.scales')} ({content.scales.length})
            </TabsTrigger>
            <TabsTrigger value="inputs">
              {t('tabs.inputs')} ({content.inputs.length})
            </TabsTrigger>
          </TabsList>
          <TabsContent value="components" className="pt-4">
            <ComponentsTab content={content} editable={editable} onChange={update} />
          </TabsContent>
          <TabsContent value="constants" className="pt-4">
            <ConstantsTab content={content} editable={editable} onChange={update} />
          </TabsContent>
          <TabsContent value="scales" className="pt-4">
            <ScalesTab content={content} editable={editable} onChange={update} />
          </TabsContent>
          <TabsContent value="inputs" className="pt-4">
            <InputsTab content={content} editable={editable} onChange={update} />
          </TabsContent>
        </Tabs>
      </CardContent>
      {validating && (
        <ValidateDialog
          version={version}
          onClose={() => setValidating(false)}
          onValidated={async (d) => {
            setValidating(false);
            await onDone(t('validatedToast'), d);
          }}
        />
      )}
    </Card>
  );
}

function ValidateDialog({
  version,
  onClose,
  onValidated,
}: {
  version: PayrollVersionDetail;
  onClose: () => void;
  onValidated: (d: PayrollVersionDetail) => Promise<void>;
}) {
  const t = useTranslations('payroll');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [comment, setComment] = useState('');
  const validate = useMutation({
    mutationFn: () => payrollApi.validate(version.id, version.version, comment.trim()),
    onSuccess: onValidated,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('validateTitle')}
        description={t('validateIntro')}
        closeLabel={tc('close')}
      >
        <Field id="validate-comment" label={t('validateComment')} hint={t('validateCommentHint')}>
          <Textarea
            id="validate-comment"
            rows={4}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={comment.trim().length < 10 || validate.isPending}
            onClick={() => validate.mutate()}
          >
            {t('validate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Onglets du contenu
// ---------------------------------------------------------------------------
interface TabProps {
  content: PayrollContent;
  editable: boolean;
  onChange: (content: PayrollContent) => void;
}

function Table({
  caption,
  head,
  children,
}: {
  caption: string;
  head: string[];
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={`${h}-${i}`} scope="col" className="px-3 py-2 text-start font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Formula({ component }: { component: Component }) {
  const t = useTranslations('payroll.editor');
  const parts = EXPRESSION_FIELDS.filter((f) => component[f]).map((f) => (
    <div key={f} className="text-xs">
      <span className="text-muted-foreground">{t(`fields.${f}`)} : </span>
      <code className="break-all">{component[f]}</code>
    </div>
  ));
  return (
    <div className="space-y-0.5">
      {component.scale && (
        <div className="text-xs">
          <span className="text-muted-foreground">{t('fields.scale')} : </span>
          <code>{component.scale}</code>
        </div>
      )}
      {parts}
    </div>
  );
}

function ComponentsTab({ content, editable, onChange }: TabProps) {
  const t = useTranslations('payroll');
  const label = useLabel();
  const [editing, setEditing] = useState<{ index: number; value: Component } | null>(null);
  const [wizard, setWizard] = useState(false);
  const sorted = content.components
    .map((c, index) => ({ c, index }))
    .sort((a, b) => a.c.order - b.c.order);
  return (
    <div className="space-y-3">
      {editable && <p className="text-xs text-muted-foreground">{t('editor.activationHint')}</p>}
      {editable && (
        <span className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setWizard(true)}>
            <Plus aria-hidden />
            {t('wizard.open')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setEditing({
                index: -1,
                value: {
                  code: '',
                  kind: 'EARNING',
                  order: (sorted.at(-1)?.c.order ?? 0) + 10,
                  taxable: true,
                  subjectToSocial: true,
                  amount: '',
                  label: { fr: '', en: '', ar: '' },
                },
              })
            }
          >
            <Plus aria-hidden />
            {t('editor.addComponent')}
          </Button>
        </span>
      )}
      <Table
        caption={t('tabs.components')}
        head={[
          t('editor.order'),
          t('editor.code'),
          t('editor.label'),
          t('editor.kind'),
          t('editor.rule'),
          t('editor.status'),
          ...(editable ? [t('editor.actions')] : []),
        ]}
      >
        {sorted.map(({ c, index }) => (
          <tr key={c.code} className="border-t align-top">
            <td className="px-3 py-2">{c.order}</td>
            <td className="px-3 py-2">
              <code className="text-xs">{c.code}</code>
            </td>
            <td className="px-3 py-2">
              {label(c.label)}
              {c.legalReference && (
                <p className="text-xs text-muted-foreground">{c.legalReference}</p>
              )}
            </td>
            <td className="px-3 py-2">
              <Badge>{t(`kinds.${c.kind}`)}</Badge>
              {(c.taxable || c.subjectToSocial) && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {[c.taxable && t('editor.taxable'), c.subjectToSocial && t('editor.social')]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </td>
            <td className="px-3 py-2">
              <Formula component={c} />
            </td>
            <td className="px-3 py-2">
              {editable ? (
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={t('editor.activeOf', { code: c.code })}
                    checked={c.active !== false}
                    onChange={(e) =>
                      onChange({
                        ...content,
                        components: content.components.map((x, i) =>
                          i === index ? { ...x, active: e.target.checked ? undefined : false } : x,
                        ),
                      })
                    }
                  />
                  {c.active === false ? t('editor.inactive') : t('editor.active')}
                </label>
              ) : (
                <Badge tone={c.active === false ? 'neutral' : 'success'}>
                  {c.active === false ? t('editor.inactive') : t('editor.active')}
                </Badge>
              )}
            </td>
            {editable && (
              <td className="px-3 py-2">
                <span className="flex gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('editor.editItem', { code: c.code })}
                    onClick={() => setEditing({ index, value: structuredClone(c) })}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('editor.removeItem', { code: c.code })}
                    onClick={() =>
                      onChange({
                        ...content,
                        components: content.components.filter((_, i) => i !== index),
                      })
                    }
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </span>
              </td>
            )}
          </tr>
        ))}
      </Table>
      {editing && (
        <ComponentDialog
          initial={editing.value}
          scales={content.scales.map((s) => s.code)}
          onClose={() => setEditing(null)}
          onSave={(value) => {
            const components = [...content.components];
            if (editing.index < 0) components.push(value);
            else components[editing.index] = value;
            onChange({ ...content, components });
            setEditing(null);
          }}
        />
      )}
      {wizard && (
        <ComponentWizard
          content={content}
          nextOrder={(sorted.at(-1)?.c.order ?? 0) + 10}
          onClose={() => setWizard(false)}
          onCreate={(next) => {
            onChange(next);
            setWizard(false);
          }}
        />
      )}
    </div>
  );
}

type WizardKind = 'RECURRING' | 'VARIABLE';

/**
 * Assistant de création d'une rubrique courante, sans écrire de formule : montant propre à
 * chaque collaborateur (saisi sur sa fiche, éventuellement au prorata) ou variable du mois.
 * Crée l'entrée et la rubrique dans le brouillon ; la publication et la validation suivent.
 */
function ComponentWizard({
  content,
  nextOrder,
  onClose,
  onCreate,
}: {
  content: PayrollContent;
  nextOrder: number;
  onClose: () => void;
  onCreate: (content: PayrollContent) => void;
}) {
  const t = useTranslations('payroll');
  const tc = useTranslations('common');
  const [source, setSource] = useState<WizardKind>('RECURRING');
  const [code, setCode] = useState('');
  const [labels, setLabels] = useState<Labels>({ fr: '', en: '', ar: '' });
  const [kind, setKind] = useState<'EARNING' | 'BENEFIT' | 'DEDUCTION'>('EARNING');
  const [taxable, setTaxable] = useState(true);
  const [social, setSocial] = useState(true);
  const [prorata, setProrata] = useState(true);
  const input = `${code}_AMOUNT`;
  const used = new Set([
    ...content.inputs.map((i) => i.code),
    ...content.constants.map((c) => c.code),
    ...content.components.flatMap((c) => [c.code, `${c.code}_BASE`, `${c.code}_EMPLOYER`]),
  ]);
  const taken = !!code && (used.has(code) || used.has(input));
  const tooLong = code.length > 32;
  const valid = CODE.test(code) && code.length <= 32 && !taken && !!labels.fr.trim();
  const earning = kind !== 'DEDUCTION';
  const amount =
    source === 'RECURRING' && prorata ? `${input} * EMPLOYED_DAYS / PERIOD_DAYS` : input;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('wizard.title')}
        description={t('wizard.intro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('wizard.source')}</legend>
            {(['RECURRING', 'VARIABLE'] as const).map((s) => (
              <label key={s} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="wizard-source"
                  checked={source === s}
                  onChange={() => setSource(s)}
                  className="mt-1"
                />
                <span>
                  <strong>{t(`wizard.sources.${s}`)}</strong>
                  <span className="block text-xs text-muted-foreground">
                    {t(`wizard.sourceHints.${s}`)}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              id="wizard-code"
              label={t('editor.code')}
              hint={t('editor.codeHint')}
              error={taken ? t('wizard.taken') : tooLong ? t('wizard.tooLong') : codeError(code, t)}
            >
              <Input
                id="wizard-code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </Field>
            <Field id="wizard-kind" label={t('editor.kind')}>
              <Select
                id="wizard-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as typeof kind)}
              >
                {(['EARNING', 'BENEFIT', 'DEDUCTION'] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(`kinds.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <LabelsFields idPrefix="wizard-label" value={labels} onChange={setLabels} />
          <div className="flex flex-wrap gap-4 text-sm">
            {earning && (
              <>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={taxable}
                    onChange={(e) => setTaxable(e.target.checked)}
                  />
                  {t('editor.taxable')}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={social}
                    onChange={(e) => setSocial(e.target.checked)}
                  />
                  {t('editor.social')}
                </label>
              </>
            )}
            {source === 'RECURRING' && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={prorata}
                  onChange={(e) => setProrata(e.target.checked)}
                />
                {t('wizard.prorata')}
              </label>
            )}
          </div>
          {code && (
            <p className="rounded-lg bg-muted px-3 py-2 text-xs">
              {t('wizard.preview')} <code className="break-all">{amount}</code>
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!valid}
            onClick={() =>
              onCreate({
                ...content,
                inputs: [
                  ...content.inputs,
                  {
                    code: input,
                    type: 'number',
                    source,
                    default: '0',
                    label: completeLabels(labels),
                  },
                ],
                components: [
                  ...content.components,
                  {
                    code,
                    kind,
                    order: nextOrder,
                    ...(earning ? { taxable, subjectToSocial: social } : {}),
                    applicability: `${input} > 0`,
                    amount,
                    label: completeLabels(labels),
                  },
                ],
              })
            }
          >
            {t('wizard.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ComponentDialog({
  initial,
  scales,
  onClose,
  onSave,
}: {
  initial: Component;
  scales: string[];
  onClose: () => void;
  onSave: (c: Component) => void;
}) {
  const t = useTranslations('payroll');
  const tc = useTranslations('common');
  const [value, setValue] = useState<Component>(initial);
  const earning = value.kind === 'EARNING' || value.kind === 'BENEFIT';
  const valid = CODE.test(value.code) && !!value.label.fr.trim();
  const set = (patch: Partial<Component>) => setValue((v) => ({ ...v, ...patch }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={
          initial.code ? t('editor.editItem', { code: initial.code }) : t('editor.addComponent')
        }
        description={t('editor.componentIntro')}
        closeLabel={tc('close')}
        className="max-w-3xl"
      >
        <div className="max-h-[65vh] space-y-4 overflow-y-auto pe-1">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field
              id="cmp-code"
              label={t('editor.code')}
              hint={t('editor.codeHint')}
              error={codeError(value.code, t)}
            >
              <Input
                id="cmp-code"
                value={value.code}
                onChange={(e) => set({ code: e.target.value.toUpperCase() })}
              />
            </Field>
            <Field id="cmp-kind" label={t('editor.kind')}>
              <Select
                id="cmp-kind"
                value={value.kind}
                onChange={(e) => {
                  const kind = e.target.value as Component['kind'];
                  const keepsFlags = kind === 'EARNING' || kind === 'BENEFIT';
                  set({
                    kind,
                    ...(keepsFlags ? {} : { taxable: undefined, subjectToSocial: undefined }),
                    ...(kind === 'CONTRIBUTION' ? {} : { rateEmployer: undefined }),
                  });
                }}
              >
                {PAYROLL_COMPONENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kinds.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="cmp-order" label={t('editor.order')}>
              <Input
                id="cmp-order"
                type="number"
                min={0}
                value={value.order}
                onChange={(e) => set({ order: Number(e.target.value) })}
              />
            </Field>
          </div>
          <LabelsFields
            idPrefix="cmp-label"
            value={value.label}
            onChange={(label) => set({ label })}
          />
          {earning && (
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={value.taxable === true}
                  onChange={(e) => set({ taxable: e.target.checked })}
                />
                {t('editor.taxable')}
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={value.subjectToSocial === true}
                  onChange={(e) => set({ subjectToSocial: e.target.checked })}
                />
                {t('editor.social')}
              </label>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t('editor.expressionsHelp')}</p>
          <Field id="cmp-scale" label={t('editor.fields.scale')}>
            <Select
              id="cmp-scale"
              value={value.scale ?? ''}
              onChange={(e) => set({ scale: e.target.value || undefined })}
            >
              <option value="">{t('editor.noScale')}</option>
              {scales.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </Field>
          {EXPRESSION_FIELDS.filter(
            (f) =>
              (f !== 'rateEmployer' || value.kind === 'CONTRIBUTION') &&
              (f !== 'scaleInput' || value.scale),
          ).map((field) => (
            <Field
              key={field}
              id={`cmp-${field}`}
              label={t(`editor.fields.${field}`)}
              hint={t(`editor.hints.${field}`)}
            >
              <Textarea
                id={`cmp-${field}`}
                rows={field === 'amount' ? 3 : 2}
                className="font-mono text-xs"
                value={value[field] ?? ''}
                onChange={(e) =>
                  set({ [field]: e.target.value || undefined } as Partial<Component>)
                }
              />
            </Field>
          ))}
          <Field id="cmp-ref" label={t('editor.legalReference')}>
            <Input
              id="cmp-ref"
              value={value.legalReference ?? ''}
              onChange={(e) => set({ legalReference: e.target.value || undefined })}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!valid}
            onClick={() => onSave({ ...value, label: completeLabels(value.label) })}
          >
            {t('editor.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConstantsTab({ content, editable, onChange }: TabProps) {
  const t = useTranslations('payroll');
  const label = useLabel();
  const [adding, setAdding] = useState(false);
  const setConstant = (index: number, patch: Partial<Constant>) =>
    onChange({
      ...content,
      constants: content.constants.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    });
  return (
    <div className="space-y-3">
      {editable && (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          {t('editor.addConstant')}
        </Button>
      )}
      <Table
        caption={t('tabs.constants')}
        head={[
          t('editor.code'),
          t('editor.label'),
          t('editor.value'),
          t('editor.legalReference'),
          ...(editable ? [t('editor.actions')] : []),
        ]}
      >
        {content.constants.map((c, index) => (
          <tr key={c.code} className="border-t align-top">
            <td className="px-3 py-2">
              <code className="text-xs">{c.code}</code>
            </td>
            <td className="px-3 py-2">{label(c.label)}</td>
            <td className="px-3 py-2">
              {editable ? (
                <Input
                  aria-label={t('editor.valueOf', { code: c.code })}
                  className="w-32"
                  inputMode="decimal"
                  value={c.value}
                  onChange={(e) => setConstant(index, { value: e.target.value.replace(',', '.') })}
                />
              ) : (
                <code>{c.value}</code>
              )}
            </td>
            <td className="px-3 py-2 text-xs text-muted-foreground">{c.legalReference ?? '—'}</td>
            {editable && (
              <td className="px-3 py-2">
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('editor.removeItem', { code: c.code })}
                  onClick={() =>
                    onChange({
                      ...content,
                      constants: content.constants.filter((_, i) => i !== index),
                    })
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              </td>
            )}
          </tr>
        ))}
      </Table>
      {adding && (
        <NamedValueDialog
          title={t('editor.addConstant')}
          withValue
          onClose={() => setAdding(false)}
          onSave={({ code, label: l, value, legalReference }) => {
            onChange({
              ...content,
              constants: [
                ...content.constants,
                {
                  code,
                  label: completeLabels(l),
                  value: value ?? '0',
                  ...(legalReference ? { legalReference } : {}),
                },
              ],
            });
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

function NamedValueDialog({
  title,
  withValue,
  onClose,
  onSave,
}: {
  title: string;
  withValue: boolean;
  onClose: () => void;
  onSave: (v: { code: string; label: Labels; value?: string; legalReference?: string }) => void;
}) {
  const t = useTranslations('payroll');
  const tc = useTranslations('common');
  const [code, setCode] = useState('');
  const [labels, setLabels] = useState<Labels>({ fr: '', en: '', ar: '' });
  const [value, setValue] = useState('0');
  const [reference, setReference] = useState('');
  const valid =
    CODE.test(code) && !!labels.fr.trim() && (!withValue || /^-?\d+(\.\d+)?$/.test(value));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} description={t('editor.codeHint')} closeLabel={tc('close')}>
        <div className="space-y-4">
          <Field
            id="nv-code"
            label={t('editor.code')}
            hint={t('editor.codeHint')}
            error={codeError(code, t)}
          >
            <Input
              id="nv-code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
          </Field>
          <LabelsFields idPrefix="nv-label" value={labels} onChange={setLabels} />
          <Field id="nv-value" label={withValue ? t('editor.value') : t('editor.defaultValue')}>
            <Input
              id="nv-value"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value.replace(',', '.'))}
            />
          </Field>
          <Field id="nv-ref" label={t('editor.legalReference')}>
            <Input id="nv-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!valid}
            onClick={() =>
              onSave({
                code,
                label: completeLabels(labels),
                value,
                ...(reference.trim() ? { legalReference: reference.trim() } : {}),
              })
            }
          >
            {t('editor.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ScaleDialog({
  taken,
  onClose,
  onSave,
}: {
  taken: Set<string>;
  onClose: () => void;
  onSave: (scale: Scale) => void;
}) {
  const t = useTranslations('payroll');
  const tc = useTranslations('common');
  const [code, setCode] = useState('');
  const [labels, setLabels] = useState<Labels>({ fr: '', en: '', ar: '' });
  const [mode, setMode] = useState<Scale['mode']>('PROGRESSIVE');
  const [reference, setReference] = useState('');
  const duplicate = taken.has(code);
  const valid = CODE.test(code) && !duplicate && !!labels.fr.trim();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('editor.addScale')}
        description={t('editor.scaleIntro')}
        closeLabel={tc('close')}
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              id="scale-code"
              label={t('editor.code')}
              hint={t('editor.codeHint')}
              error={duplicate ? t('wizard.taken') : codeError(code, t)}
            >
              <Input
                id="scale-code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </Field>
            <Field id="scale-mode" label={t('editor.scaleMode')}>
              <Select
                id="scale-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as Scale['mode'])}
              >
                {(['PROGRESSIVE', 'LOOKUP'] as const).map((m) => (
                  <option key={m} value={m}>
                    {t(`scaleModes.${m}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">{t(`editor.scaleModeHints.${mode}`)}</p>
          <LabelsFields idPrefix="scale-label" value={labels} onChange={setLabels} />
          <Field id="scale-ref" label={t('editor.legalReference')}>
            <Input
              id="scale-ref"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!valid}
            onClick={() =>
              onSave({
                code,
                mode,
                label: completeLabels(labels),
                brackets:
                  mode === 'PROGRESSIVE'
                    ? [{ from: '0', rate: '0', deduction: '0' }]
                    : [{ from: '0', value: '0' }],
                ...(reference.trim() ? { legalReference: reference.trim() } : {}),
              })
            }
          >
            {t('editor.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ScalesTab({ content, editable, onChange }: TabProps) {
  const t = useTranslations('payroll');
  const label = useLabel();
  const [adding, setAdding] = useState(false);
  const setScale = (index: number, scale: Scale) =>
    onChange({ ...content, scales: content.scales.map((s, i) => (i === index ? scale : s)) });
  const used = (code: string) => content.components.some((c) => c.scale === code);
  return (
    <div className="space-y-6">
      {editable && (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          {t('editor.addScale')}
        </Button>
      )}
      {content.scales.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('editor.noScales')}</p>
      )}
      {adding && (
        <ScaleDialog
          taken={new Set(content.scales.map((s) => s.code))}
          onClose={() => setAdding(false)}
          onSave={(scale) => {
            onChange({ ...content, scales: [...content.scales, scale] });
            setAdding(false);
          }}
        />
      )}
      {content.scales.map((scale, index) => {
        const progressive = scale.mode === 'PROGRESSIVE';
        const columns = progressive
          ? (['from', 'rate', 'deduction'] as const)
          : (['from', 'value'] as const);
        return (
          <section key={scale.code} className="space-y-2" aria-label={label(scale.label)}>
            <h3 className="flex flex-wrap items-center gap-2 font-medium">
              {label(scale.label)}{' '}
              <code className="text-xs text-muted-foreground">{scale.code}</code>{' '}
              <Badge>{t(`scaleModes.${scale.mode}`)}</Badge>
              {editable && (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('editor.removeItem', { code: scale.code })}
                  title={used(scale.code) ? t('editor.scaleInUse') : undefined}
                  disabled={used(scale.code)}
                  onClick={() =>
                    onChange({ ...content, scales: content.scales.filter((_, i) => i !== index) })
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              )}
            </h3>
            {scale.legalReference && (
              <p className="text-xs text-muted-foreground">{scale.legalReference}</p>
            )}
            <Table
              caption={label(scale.label)}
              head={[
                ...columns.map((c) => t(`editor.bracket.${c}`)),
                ...(editable ? [t('editor.actions')] : []),
              ]}
            >
              {scale.brackets.map((bracket, b) => (
                <tr key={`${scale.code}-${b}`} className="border-t">
                  {columns.map((column) => (
                    <td key={column} className="px-3 py-2">
                      {editable ? (
                        <Input
                          aria-label={`${t(`editor.bracket.${column}`)} ${b + 1}`}
                          className="w-32"
                          inputMode="decimal"
                          value={bracket[column] ?? ''}
                          onChange={(e) =>
                            setScale(index, {
                              ...scale,
                              brackets: scale.brackets.map((x, i) =>
                                i === b ? { ...x, [column]: e.target.value.replace(',', '.') } : x,
                              ),
                            })
                          }
                        />
                      ) : (
                        <code>{bracket[column] ?? '—'}</code>
                      )}
                    </td>
                  ))}
                  {editable && (
                    <td className="px-3 py-2">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t('editor.removeBracket', { number: b + 1 })}
                        disabled={scale.brackets.length <= 1}
                        onClick={() =>
                          setScale(index, {
                            ...scale,
                            brackets: scale.brackets.filter((_, i) => i !== b),
                          })
                        }
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </Table>
            {editable && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setScale(index, {
                    ...scale,
                    brackets: [
                      ...scale.brackets,
                      progressive ? { from: '', rate: '', deduction: '' } : { from: '', value: '' },
                    ],
                  })
                }
              >
                <Plus aria-hidden />
                {t('editor.addBracket')}
              </Button>
            )}
          </section>
        );
      })}
    </div>
  );
}

function InputsTab({ content, editable, onChange }: TabProps) {
  const t = useTranslations('payroll');
  const label = useLabel();
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t('editor.inputsIntro')}</p>
      {editable && (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          {t('editor.addInput')}
        </Button>
      )}
      <Table
        caption={t('tabs.inputs')}
        head={[
          t('editor.code'),
          t('editor.label'),
          t('editor.source'),
          t('editor.defaultValue'),
          ...(editable ? [t('editor.actions')] : []),
        ]}
      >
        {content.inputs.map((input: Input_, index) => (
          <tr key={input.code} className="border-t">
            <td className="px-3 py-2">
              <code className="text-xs">{input.code}</code>
            </td>
            <td className="px-3 py-2">{label(input.label)}</td>
            <td className="px-3 py-2">
              <Badge tone={input.source === 'EMPLOYEE' ? 'success' : 'neutral'}>
                {t(`sources.${input.source}`)}
              </Badge>
            </td>
            <td className="px-3 py-2">
              {input.default === undefined ? t('editor.required') : String(input.default)}
            </td>
            {editable && (
              <td className="px-3 py-2">
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('editor.removeItem', { code: input.code })}
                  onClick={() =>
                    onChange({ ...content, inputs: content.inputs.filter((_, i) => i !== index) })
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              </td>
            )}
          </tr>
        ))}
      </Table>
      {adding && (
        <InputDialog
          content={content}
          onClose={() => setAdding(false)}
          onSave={(input) => {
            onChange({ ...content, inputs: [...content.inputs, input] });
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

/**
 * Donnée d'entrée des règles : variable du mois (saisie dans la période), élément propre au
 * collaborateur (saisi sur sa fiche) ou donnée que la plateforme fournit depuis le dossier.
 */
function InputDialog({
  content,
  onClose,
  onSave,
}: {
  content: PayrollContent;
  onClose: () => void;
  onSave: (input: Input_) => void;
}) {
  const t = useTranslations('payroll');
  const tc = useTranslations('common');
  const [source, setSource] = useState<Input_['source']>('VARIABLE');
  const declared = new Set(content.inputs.map((i) => i.code));
  const missingHost = PAYROLL_HOST_INPUTS.filter((c) => !declared.has(c));
  const [code, setCode] = useState('');
  const [labels, setLabels] = useState<Labels>({ fr: '', en: '', ar: '' });
  const [value, setValue] = useState('0');
  const [reference, setReference] = useState('');
  const used = new Set([
    ...declared,
    ...content.constants.map((c) => c.code),
    ...content.components.flatMap((c) => [c.code, `${c.code}_BASE`, `${c.code}_EMPLOYER`]),
  ]);
  const effectiveCode = source === 'EMPLOYEE' ? ((code || missingHost[0]) ?? '') : code;
  const taken = source !== 'EMPLOYEE' && used.has(code);
  const valid =
    CODE.test(effectiveCode) && !taken && !!labels.fr.trim() && /^-?\d+(\.\d+)?$/.test(value);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('editor.addInput')}
        description={t('editor.inputsIntro')}
        closeLabel={tc('close')}
      >
        <div className="space-y-4">
          <Field id="input-source" label={t('editor.source')}>
            <Select
              id="input-source"
              value={source}
              onChange={(e) => {
                setSource(e.target.value as Input_['source']);
                setCode('');
              }}
            >
              <option value="VARIABLE">{t('sources.VARIABLE')}</option>
              <option value="RECURRING">{t('sources.RECURRING')}</option>
              {missingHost.length > 0 && <option value="EMPLOYEE">{t('sources.EMPLOYEE')}</option>}
            </Select>
          </Field>
          {source === 'EMPLOYEE' ? (
            <Field id="input-host" label={t('editor.code')} hint={t('editor.hostHint')}>
              <Select
                id="input-host"
                value={effectiveCode}
                onChange={(e) => setCode(e.target.value)}
              >
                {missingHost.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field
              id="input-code"
              label={t('editor.code')}
              hint={t('editor.codeHint')}
              error={taken ? t('wizard.taken') : codeError(code, t)}
            >
              <Input
                id="input-code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </Field>
          )}
          <LabelsFields idPrefix="input-label" value={labels} onChange={setLabels} />
          <Field id="input-default" label={t('editor.defaultValue')}>
            <Input
              id="input-default"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value.replace(',', '.'))}
            />
          </Field>
          <Field id="input-ref" label={t('editor.legalReference')}>
            <Input
              id="input-ref"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!valid}
            onClick={() =>
              onSave({
                code: effectiveCode,
                type: 'number',
                source,
                default: value,
                label: completeLabels(labels),
                ...(reference.trim() ? { legalReference: reference.trim() } : {}),
              })
            }
          >
            {t('editor.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
