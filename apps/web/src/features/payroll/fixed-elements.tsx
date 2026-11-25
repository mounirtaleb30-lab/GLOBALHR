'use client';

import {
  FIXED_ELEMENT_KINDS,
  type FixedAmountRow,
  type FixedElement,
  FixedElementError,
  type FixedElementInput,
  type FixedElementKind,
  type PayrollContent,
  type PayrollRuleSet,
  addFixedElement,
  codeFromLabel,
  fixedElementsOf,
  removeFixedElement,
  updateFixedElement,
  usedNames,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Coins, Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';
import { completeLabels } from './format';
import { LabelsFields } from './rules';

type Labels = { fr: string; en: string; ar: string };

/** 1er du mois suivant (date d'effet proposée pour un nouveau brouillon) */
const nextMonth = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
};
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Éléments fixes de paie (ADR-079) : catalogue par pays (ajout, modification, suppression)
 * enregistré dans un BROUILLON des règles, publié à une date d'effet ; saisie en masse des
 * montants des collaborateurs d'une société.
 */
export function FixedElementsPanel({ ruleSets }: { ruleSets: PayrollRuleSet[] }) {
  const t = useTranslations('payroll.fixed');
  const tp = useTranslations('payroll');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const usable = ruleSets.filter((s) => s.versions.length > 0);
  // Par défaut : un pays dont les règles sont publiées (en vigueur), sinon le premier
  const [setId, setSetId] = useState(
    (usable.find((s) => s.versions.some((v) => v.status === 'PUBLISHED')) ?? usable[0])?.id ?? '',
  );
  const ruleSet = usable.find((s) => s.id === setId);
  const draft = ruleSet?.versions.find((v) => v.status === 'DRAFT');
  const published = ruleSet?.versions
    .filter((v) => v.status === 'PUBLISHED')
    .sort((a, b) => b.versionNumber - a.versionNumber)[0];
  const working = draft ?? published;
  const version = useQuery({
    queryKey: payrollKeys.version(working?.id ?? ''),
    queryFn: () => payrollApi.version(working!.id),
    enabled: !!working,
  });
  const usage = useQuery({
    queryKey: ['tenant', 'payroll', 'fixed-usage', ruleSet?.countryCode ?? ''],
    queryFn: () => payrollApi.fixedUsage(ruleSet!.countryCode),
    enabled: !!ruleSet,
  });
  const [editing, setEditing] = useState<FixedElement | 'new' | null>(null);
  const [removing, setRemoving] = useState<FixedElement | null>(null);
  const [amountsOf, setAmountsOf] = useState<FixedElement | null>(null);
  const content = version.data?.content;
  const elements = useMemo(() => (content ? fixedElementsOf(content) : []), [content]);
  const canManage = !!ruleSet?.canManage;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['tenant', 'payroll'] });

  /** Enregistre le contenu modifié dans le brouillon (créé à la date d'effet au besoin) */
  const save = useMutation({
    mutationFn: async ({
      next,
      effectiveFrom,
    }: {
      next: PayrollContent;
      effectiveFrom: string;
    }) => {
      let target = draft ? version.data! : null;
      if (!target) {
        target = await payrollApi.createDraft(ruleSet!.id, {
          ...(published ? { fromVersionId: published.id } : {}),
          effectiveFrom,
        });
      }
      return payrollApi.updateDraft(target.id, {
        content: next,
        effectiveFrom: target.effectiveFrom,
        notes: target.notes,
        version: target.version,
      });
    },
    onSuccess: async () => {
      toast.success(t('savedDraft'));
      setEditing(null);
      setRemoving(null);
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const publish = useMutation({
    mutationFn: () => payrollApi.publish(draft!.id, version.data!.version),
    onSuccess: async () => {
      toast.success(t('published'));
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  /** Applique une transformation du catalogue ; ses refus sont traduits */
  const apply = (fn: (c: PayrollContent) => PayrollContent, effectiveFrom = nextMonth()) => {
    try {
      save.mutate({ next: fn(content!), effectiveFrom });
    } catch (e) {
      if (e instanceof FixedElementError) toast.error(t(`issues.${e.issue}`));
      else throw e;
    }
  };

  if (!usable.length) return <p className="text-sm text-muted-foreground">{t('noRules')}</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field id="fixed-set" label={t('country')}>
          <Select
            id="fixed-set"
            className="w-auto"
            value={setId}
            onChange={(e) => setSetId(e.target.value)}
          >
            {usable.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s.labels)} ({s.countryCode})
              </option>
            ))}
          </Select>
        </Field>
        {canManage && content && (
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-4" aria-hidden />
            {t('add')}
          </Button>
        )}
      </div>

      {draft ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm"
        >
          <span>
            {t('draftBanner', { date: format.date(draft.effectiveFrom) })}
            {(version.data?.issues.length ?? 0) > 0 && (
              <span className="ms-1 text-destructive">
                {t('draftIssues', { count: version.data!.issues.length })}
              </span>
            )}
          </span>
          {canManage && (
            <ConfirmDialog
              title={t('publishTitle')}
              description={t('publishIntro', { date: format.date(draft.effectiveFrom) })}
              confirmLabel={t('publish')}
              disabled={!version.data || version.data.issues.length > 0}
              onConfirm={() => publish.mutateAsync()}
              trigger={(open) => (
                <Button
                  size="sm"
                  disabled={!version.data || version.data.issues.length > 0}
                  onClick={open}
                >
                  {t('publish')}
                </Button>
              )}
            />
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t('versionHint')}</p>
      )}

      {version.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(version.error)}
        </p>
      )}
      {content && elements.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {elements.map((e) => {
          const users = usage.data?.[e.code] ?? 0;
          return (
            <Card key={e.code} role="article" aria-label={label(e.label)}>
              <CardContent className="space-y-3 pt-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{label(e.label)}</p>
                    <p className="font-mono text-xs text-muted-foreground" dir="ltr">
                      {e.code}
                    </p>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {t('usage', { count: users })}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {e.kind && <Badge tone="neutral">{tp(`kinds.${e.kind}`)}</Badge>}
                  {e.taxable && <Badge tone="neutral">{t('taxable')}</Badge>}
                  {e.subjectToSocial && <Badge tone="neutral">{t('social')}</Badge>}
                  {e.prorata && <Badge tone="neutral">{t('prorata')}</Badge>}
                  {e.mode === 'ADVANCED' && <Badge tone="warning">{t('advanced')}</Badge>}
                  {!e.active && <Badge tone="destructive">{t('inactive')}</Badge>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setAmountsOf(e)}>
                    <Coins className="size-4" aria-hidden />
                    {t('amounts')}
                  </Button>
                  {canManage && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => setEditing(e)}>
                        <Pencil className="size-4" aria-hidden />
                        {t('edit')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('remove', { name: label(e.label) })}
                        onClick={() => setRemoving(e)}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {editing && content && (
        <ElementDialog
          element={editing === 'new' ? null : editing}
          content={content}
          needsDate={!draft}
          pending={save.isPending}
          onClose={() => setEditing(null)}
          onSave={(input, effectiveFrom) =>
            editing === 'new'
              ? apply((c) => addFixedElement(c, input), effectiveFrom)
              : apply(
                  (c) =>
                    updateFixedElement(c, editing.code, {
                      label: input.label,
                      active: input.active,
                      ...(editing.mode === 'SIMPLE'
                        ? {
                            kind: input.kind,
                            taxable: input.taxable,
                            subjectToSocial: input.subjectToSocial,
                            prorata: input.prorata,
                          }
                        : {}),
                    }),
                  effectiveFrom,
                )
          }
        />
      )}
      {removing && (
        <RemoveDialog
          element={removing}
          users={usage.data?.[removing.code] ?? 0}
          needsDate={!draft}
          pending={save.isPending}
          onClose={() => setRemoving(null)}
          onConfirm={(effectiveFrom) =>
            apply((c) => removeFixedElement(c, removing.code), effectiveFrom)
          }
        />
      )}
      {amountsOf && ruleSet && (
        <AmountsDialog
          element={amountsOf}
          countryCode={ruleSet.countryCode}
          onClose={() => setAmountsOf(null)}
        />
      )}
    </div>
  );
}

function EffectiveDateField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTranslations('payroll.fixed');
  return (
    <Field id="fixed-effective" label={t('effectiveFrom')} hint={t('effectiveHint')}>
      <Input
        id="fixed-effective"
        type="month"
        className="w-48"
        value={value.slice(0, 7)}
        onChange={(e) => e.target.value && onChange(`${e.target.value}-01`)}
      />
    </Field>
  );
}

function ElementDialog({
  element,
  content,
  needsDate,
  pending,
  onClose,
  onSave,
}: {
  element: FixedElement | null;
  content: PayrollContent;
  needsDate: boolean;
  pending: boolean;
  onClose: () => void;
  onSave: (input: FixedElementInput, effectiveFrom: string) => void;
}) {
  const t = useTranslations('payroll.fixed');
  const tp = useTranslations('payroll');
  const tc = useTranslations('common');
  const advanced = element?.mode === 'ADVANCED';
  const [labels, setLabels] = useState<Labels>({
    fr: element?.label.fr ?? '',
    en: element?.label.en ?? '',
    ar: element?.label.ar ?? '',
  });
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [kind, setKind] = useState<FixedElementKind>(element?.kind ?? 'EARNING');
  const [taxable, setTaxable] = useState(element?.taxable ?? true);
  const [social, setSocial] = useState(element?.subjectToSocial ?? true);
  const [prorata, setProrata] = useState(element?.prorata ?? true);
  const [active, setActive] = useState(element?.active ?? true);
  const [effectiveFrom, setEffectiveFrom] = useState(nextMonth());
  // Code proposé à partir du libellé (modifiable) ; jamais modifié ensuite (montants saisis)
  const proposed = codeTouched ? code : codeFromLabel(labels.fr);
  const used = usedNames(content);
  const taken = !element && !!proposed && (used.has(proposed) || used.has(`${proposed}_AMOUNT`));
  const validCode = /^[A-Z][A-Z0-9_]{1,31}$/.test(proposed);
  const earning = kind !== 'DEDUCTION';
  const valid = !!labels.fr.trim() && (!!element || (validCode && !taken));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={element ? t('editTitle') : t('addTitle')}
        description={advanced ? t('advancedHint') : t('dialogIntro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="space-y-4">
          <LabelsFields idPrefix="fixed-label" value={labels} onChange={setLabels} />
          {!element && (
            <Field
              id="fixed-code"
              label={t('code')}
              hint={t('codeHint')}
              error={
                taken
                  ? t('issues.CODE_TAKEN')
                  : proposed && !validCode
                    ? t('codeInvalid')
                    : undefined
              }
            >
              <Input
                id="fixed-code"
                dir="ltr"
                className="font-mono"
                value={proposed}
                onChange={(e) => {
                  setCodeTouched(true);
                  setCode(e.target.value.toUpperCase());
                }}
              />
            </Field>
          )}
          {!advanced && (
            <>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t('nature')}</legend>
                <div className="flex flex-wrap gap-4 text-sm">
                  {FIXED_ELEMENT_KINDS.map((k) => (
                    <label key={k} className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="fixed-kind"
                        checked={kind === k}
                        onChange={() => setKind(k)}
                      />
                      {tp(`kinds.${k}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="flex flex-wrap gap-4 text-sm">
                {earning && (
                  <>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={taxable}
                        onChange={(e) => setTaxable(e.target.checked)}
                      />
                      {t('taxable')}
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={social}
                        onChange={(e) => setSocial(e.target.checked)}
                      />
                      {t('social')}
                    </label>
                  </>
                )}
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={prorata}
                    onChange={(e) => setProrata(e.target.checked)}
                  />
                  {t('prorataLong')}
                </label>
              </div>
            </>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            {t('activeLong')}
          </label>
          {needsDate && <EffectiveDateField value={effectiveFrom} onChange={setEffectiveFrom} />}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!valid || pending}
            onClick={() =>
              onSave(
                {
                  code: element ? element.code : proposed,
                  label: completeLabels(labels),
                  kind,
                  taxable: earning && taxable,
                  subjectToSocial: earning && social,
                  prorata,
                  active,
                },
                effectiveFrom,
              )
            }
          >
            {t('saveDraft')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({
  element,
  users,
  needsDate,
  pending,
  onClose,
  onConfirm,
}: {
  element: FixedElement;
  users: number;
  needsDate: boolean;
  pending: boolean;
  onClose: () => void;
  onConfirm: (effectiveFrom: string) => void;
}) {
  const t = useTranslations('payroll.fixed');
  const tc = useTranslations('common');
  const label = useLabel();
  const [effectiveFrom, setEffectiveFrom] = useState(nextMonth());
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('removeTitle', { name: label(element.label) })}
        description={users > 0 ? t('removeBlocked', { count: users }) : t('removeIntro')}
        closeLabel={tc('close')}
      >
        {users === 0 && needsDate && (
          <EffectiveDateField value={effectiveFrom} onChange={setEffectiveFrom} />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          {users === 0 && (
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() => onConfirm(effectiveFrom)}
            >
              {t('removeConfirm')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Saisie en masse : montants d'un élément pour les collaborateurs d'une société, à une date
 * d'effet. Une cellule vide ne change rien ; « Arrêter » met fin à l'élément à la date.
 */
function AmountsDialog({
  element,
  countryCode,
  onClose,
}: {
  element: FixedElement;
  countryCode: string;
  onClose: () => void;
}) {
  const t = useTranslations('payroll.fixed');
  const tc = useTranslations('common');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const companies = useQuery({
    queryKey: tenantKeys.companies({ limit: 100 }),
    queryFn: () => iamApi.companies({ limit: 100 }),
  });
  const choices = (companies.data?.data ?? []).filter((c) => c.countryCode === countryCode);
  const [companyId, setCompanyId] = useState('');
  const company = companyId || choices[0]?.id || '';
  const [date, setDate] = useState(today());
  const [search, setSearch] = useState('');
  const [bulk, setBulk] = useState('');
  const [edits, setEdits] = useState<Record<string, string | null>>({});
  const list = useQuery({
    queryKey: ['tenant', 'payroll', 'fixed-amounts', company, element.code, date],
    queryFn: () => payrollApi.fixedAmounts({ companyId: company, code: element.code, date }),
    enabled: !!company && /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
  const rows = (list.data?.rows ?? []).filter((r) =>
    `${r.employeeNumber} ${r.displayName} ${r.orgUnit ?? ''}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const changes = Object.entries(edits)
    .filter(([, v]) => v === null || (v ?? '').trim() !== '')
    .map(([employmentId, amount]) => ({
      employmentId,
      amount: amount === null ? null : amount.trim().replace(',', '.'),
    }));
  const invalid = changes.some(
    (c) => c.amount !== null && !/^\d{1,12}(\.\d{1,2})?$/.test(c.amount),
  );
  const save = useMutation({
    mutationFn: () =>
      payrollApi.saveFixedAmounts({
        companyId: company,
        code: element.code,
        effectiveDate: date,
        changes,
      }),
    onSuccess: async (r) => {
      toast.success(t('amountsSaved', { created: r.created, ended: r.ended }));
      setEdits({});
      await queryClient.invalidateQueries({ queryKey: ['tenant', 'payroll'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const setRow = (r: FixedAmountRow, v: string | null) =>
    setEdits((prev) => {
      const next = { ...prev };
      if (v === '') delete next[r.employmentId];
      else next[r.employmentId] = v;
      return next;
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('amountsTitle', { name: label(element.label) })}
        description={t('amountsIntro')}
        closeLabel={tc('close')}
        className="max-w-5xl"
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field id="fa-company" label={t('company')}>
              <Select
                id="fa-company"
                className="w-auto"
                value={company}
                onChange={(e) => {
                  setCompanyId(e.target.value);
                  setEdits({});
                }}
              >
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.legalName}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="fa-date" label={t('effectiveDate')}>
              <Input
                id="fa-date"
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setEdits({});
                }}
              />
            </Field>
            <Field id="fa-search" label={t('search')}>
              <Input id="fa-search" value={search} onChange={(e) => setSearch(e.target.value)} />
            </Field>
            <Field id="fa-bulk" label={t('bulkAmount')}>
              <Input
                id="fa-bulk"
                inputMode="decimal"
                className="w-32"
                value={bulk}
                onChange={(e) => setBulk(e.target.value)}
              />
            </Field>
            <Button
              variant="outline"
              disabled={!bulk.trim() || rows.length === 0}
              onClick={() =>
                setEdits((prev) => ({
                  ...prev,
                  ...Object.fromEntries(
                    rows.filter((r) => r.canEdit).map((r) => [r.employmentId, bulk.trim()]),
                  ),
                }))
              }
            >
              {t('bulkApply', { count: rows.filter((r) => r.canEdit).length })}
            </Button>
          </div>
          {list.error && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(list.error)}
            </p>
          )}
          <div className="max-h-[55vh] overflow-auto rounded-lg border">
            <table className="w-full text-sm">
              <caption className="sr-only">
                {t('amountsTitle', { name: label(element.label) })}
              </caption>
              <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-start">{t('employee')}</th>
                  <th className="px-3 py-2 text-start">{t('unit')}</th>
                  <th className="px-3 py-2 text-end">
                    {t('currentAmount', { currency: list.data?.currency ?? '' })}
                  </th>
                  <th className="px-3 py-2 text-start">{t('newAmount')}</th>
                  <th className="px-3 py-2 text-start">{t('stop')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const edit = edits[r.employmentId];
                  return (
                    <tr key={r.employmentId} className="border-t">
                      <td className="px-3 py-2">
                        <span className="font-medium">{r.displayName}</span>{' '}
                        <span className="text-xs text-muted-foreground">{r.employeeNumber}</span>
                        {!r.canEdit && (
                          <Badge tone="neutral" className="ms-1">
                            {t('ownRecord')}
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs">{r.orgUnit ?? '—'}</td>
                      <td className="px-3 py-2 text-end tabular-nums">
                        {r.current ? (
                          <>
                            {r.current.amount}
                            <span className="block text-xs text-muted-foreground">
                              {t('since', { date: format.date(r.current.validFrom) })}
                            </span>
                          </>
                        ) : (
                          '—'
                        )}
                        {r.upcoming && (
                          <span className="block text-xs text-warning">
                            {t('upcoming', {
                              amount: r.upcoming.amount,
                              date: format.date(r.upcoming.validFrom),
                            })}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          aria-label={t('newAmountFor', { name: r.displayName })}
                          inputMode="decimal"
                          className="w-32"
                          disabled={!r.canEdit || edit === null}
                          value={edit ?? ''}
                          onChange={(e) => setRow(r, e.target.value)}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label={t('stopFor', { name: r.displayName })}
                          disabled={!r.canEdit || !r.current}
                          checked={edit === null}
                          onChange={(e) => setRow(r, e.target.checked ? null : '')}
                        />
                      </td>
                    </tr>
                  );
                })}
                {list.data && rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                      {t('noEmployees')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {invalid && <p className="text-sm text-destructive">{t('amountInvalid')}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('close')}
          </Button>
          <Button
            disabled={changes.length === 0 || invalid || save.isPending}
            onClick={() => save.mutate()}
          >
            {t('saveAmounts', { count: changes.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
