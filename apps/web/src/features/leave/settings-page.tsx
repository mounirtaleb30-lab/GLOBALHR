'use client';

import {
  ACCRUAL_METHODS,
  type AccrualMethod,
  COUNT_METHODS,
  type HolidayCalendar,
  LEAVE_CATEGORIES,
  type LeaveType,
  type WorkSchedule,
  leavePolicyIssues,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { employeeApi, employeeKeys } from '@/features/employee/api';
import { LabelsFields, cleanLabels, toLabelsDraft } from '@/features/organization/org-ui';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { leaveApi, leaveKeys } from './api';

const CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/;
const COUNTRY = /^[A-Za-z]{2}$/;

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['tenant', 'leave'] });
}

function Checkbox({
  checked,
  onChange,
  disabled,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  children: string;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
}

// ---------------------------------------------------------------------------
// Types de congé
// ---------------------------------------------------------------------------
interface TypeDraft {
  id?: string;
  code: string;
  labels: ReturnType<typeof toLabelsDraft>;
  category: LeaveType['category'];
  countMethod: LeaveType['countMethod'];
  isPaid: boolean;
  tracksBalance: boolean;
  allowNegative: boolean;
  allowHalfDays: boolean;
  country: string;
  policy: PolicyDraft;
}

/** Règles d'acquisition, de report et de justificatif (saisie : texte, contrôlée à l'envoi) */
interface PolicyDraft {
  accrualMethod: AccrualMethod;
  annualEntitlement: string;
  accrualFrom: string;
  seniority: boolean;
  stepYears: string;
  stepDays: string;
  maxDays: string;
  carryOverMaxDays: string;
  carryOverExpiryMonths: string;
  requiresDocument: boolean;
  documentTypeId: string;
}

const text = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));
const decimal = (s: string) => (s.trim() ? Number(s.replace(',', '.')) : Number.NaN);
const halfDays = (v: number | null, min: number) =>
  v === null || (Number.isFinite(v) && v >= min && Number.isInteger(v * 2));

const policyOf = (x?: LeaveType): PolicyDraft => ({
  accrualMethod: x?.accrualMethod ?? 'NONE',
  annualEntitlement: text(x?.annualEntitlement),
  accrualFrom: x?.accrualFrom ?? '',
  seniority: Boolean(x?.seniority),
  stepYears: text(x?.seniority?.stepYears),
  stepDays: text(x?.seniority?.stepDays),
  maxDays: text(x?.seniority?.maxDays),
  carryOverMaxDays: x ? text(x.carryOverMaxDays) : '0',
  carryOverExpiryMonths: text(x?.carryOverExpiryMonths),
  requiresDocument: x?.requiresDocument ?? false,
  documentTypeId: x?.documentTypeId ?? '',
});

/** Corps de la règle pour l'API, ou null si la saisie est incohérente (mêmes règles que le serveur) */
function policyBody(d: TypeDraft) {
  const p = d.policy;
  const accrual = d.tracksBalance && p.accrualMethod !== 'NONE';
  const carry = d.tracksBalance ? decimal(p.carryOverMaxDays || '0') : 0;
  const seniority =
    accrual && p.seniority
      ? {
          stepYears: Number(p.stepYears),
          stepDays: decimal(p.stepDays),
          maxDays: decimal(p.maxDays),
        }
      : null;
  const body = {
    accrualMethod: accrual ? p.accrualMethod : ('NONE' as AccrualMethod),
    annualEntitlement: accrual ? decimal(p.annualEntitlement) : null,
    accrualFrom: accrual ? p.accrualFrom || null : null,
    seniority,
    carryOverMaxDays: carry,
    carryOverExpiryMonths:
      carry > 0 && p.carryOverExpiryMonths ? Number(p.carryOverExpiryMonths) : null,
    requiresDocument: Boolean(p.documentTypeId) && p.requiresDocument,
    documentTypeId: p.documentTypeId || null,
  };
  const numbers =
    halfDays(body.annualEntitlement, 0.5) &&
    halfDays(body.carryOverMaxDays, 0) &&
    (!seniority ||
      (Number.isInteger(seniority.stepYears) &&
        seniority.stepYears >= 1 &&
        halfDays(seniority.stepDays, 0.5) &&
        halfDays(seniority.maxDays, seniority.stepDays)));
  return numbers && leavePolicyIssues({ tracksBalance: d.tracksBalance, ...body }).length === 0
    ? body
    : null;
}

/** Champs de la règle (types décomptés : acquisition, ancienneté, report ; tous : justificatif) */
function PolicyFields({
  draft,
  onChange,
}: {
  draft: TypeDraft;
  onChange: (policy: PolicyDraft) => void;
}) {
  const t = useTranslations('leaveSettings.policy');
  const locale = useLocale();
  const label = useLabel();
  const documentTypes = useQuery({
    queryKey: employeeKeys.documentTypes,
    queryFn: employeeApi.documentTypes,
  });
  const p = draft.policy;
  const set = (patch: Partial<PolicyDraft>) => onChange({ ...p, ...patch });
  const accrual = p.accrualMethod !== 'NONE';
  const month = (m: number) =>
    new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2000, m - 1, 1)),
    );
  return (
    <>
      {draft.tracksBalance && (
        <fieldset className="space-y-3 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">{t('title')}</legend>
          <Field id="lt-accrual" label={t('method')}>
            <Select
              id="lt-accrual"
              value={p.accrualMethod}
              onChange={(e) => set({ accrualMethod: e.target.value as AccrualMethod })}
            >
              {ACCRUAL_METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`methods.${m}`)}
                </option>
              ))}
            </Select>
          </Field>
          {accrual && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="lt-annual" label={t('annual')} hint={t('annualHint')}>
                <Input
                  id="lt-annual"
                  dir="ltr"
                  inputMode="decimal"
                  value={p.annualEntitlement}
                  onChange={(e) => set({ annualEntitlement: e.target.value })}
                />
              </Field>
              <Field id="lt-from" label={t('from')} hint={t('fromHint')}>
                <Input
                  id="lt-from"
                  type="date"
                  value={p.accrualFrom}
                  onChange={(e) => set({ accrualFrom: e.target.value })}
                />
              </Field>
            </div>
          )}
          {accrual && (
            <Checkbox checked={p.seniority} onChange={(seniority) => set({ seniority })}>
              {t('seniority')}
            </Checkbox>
          )}
          {accrual && p.seniority && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field id="lt-step-years" label={t('stepYears')}>
                <Input
                  id="lt-step-years"
                  dir="ltr"
                  inputMode="numeric"
                  value={p.stepYears}
                  onChange={(e) => set({ stepYears: e.target.value })}
                />
              </Field>
              <Field id="lt-step-days" label={t('stepDays')}>
                <Input
                  id="lt-step-days"
                  dir="ltr"
                  inputMode="decimal"
                  value={p.stepDays}
                  onChange={(e) => set({ stepDays: e.target.value })}
                />
              </Field>
              <Field id="lt-max-days" label={t('maxDays')}>
                <Input
                  id="lt-max-days"
                  dir="ltr"
                  inputMode="decimal"
                  value={p.maxDays}
                  onChange={(e) => set({ maxDays: e.target.value })}
                />
              </Field>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="lt-carry" label={t('carryMax')} hint={t('carryMaxHint')}>
              <Input
                id="lt-carry"
                dir="ltr"
                inputMode="decimal"
                value={p.carryOverMaxDays}
                onChange={(e) => set({ carryOverMaxDays: e.target.value })}
              />
            </Field>
            <Field id="lt-expiry" label={t('expiry')} hint={t('expiryHint')}>
              <Select
                id="lt-expiry"
                value={p.carryOverExpiryMonths}
                disabled={!(decimal(p.carryOverMaxDays) > 0)}
                onChange={(e) => set({ carryOverExpiryMonths: e.target.value })}
              >
                <option value="">{t('noExpiry')}</option>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={String(m)}>
                    {t('endOf', { month: month(m) })}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </fieldset>
      )}
      <fieldset className="space-y-3 rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">{t('documentTitle')}</legend>
        <Field id="lt-document" label={t('documentType')} hint={t('documentHint')}>
          <Select
            id="lt-document"
            value={p.documentTypeId}
            onChange={(e) =>
              set({
                documentTypeId: e.target.value,
                requiresDocument: Boolean(e.target.value) && p.requiresDocument,
              })
            }
          >
            <option value="">{t('noDocument')}</option>
            {documentTypes.data
              ?.filter((d) => d.isActive || d.id === p.documentTypeId)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {label(d.labels, d.code)} ({d.defaultConfidentiality})
                </option>
              ))}
          </Select>
        </Field>
        <Checkbox
          checked={p.requiresDocument}
          disabled={!p.documentTypeId}
          onChange={(requiresDocument) => set({ requiresDocument })}
        >
          {t('requiresDocument')}
        </Checkbox>
      </fieldset>
    </>
  );
}

function TypesCard() {
  const t = useTranslations('leaveSettings');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const list = useQuery({ queryKey: leaveKeys.types, queryFn: leaveApi.types });
  const [editing, setEditing] = useState<TypeDraft | null>(null);
  const [invalid, setInvalid] = useState(false);
  const save = useMutation({
    mutationFn: (d: TypeDraft) =>
      d.id
        ? leaveApi.updateType(d.id, {
            labels: cleanLabels(d.labels),
            isPaid: d.isPaid,
            allowNegative: d.allowNegative,
            allowHalfDays: d.allowHalfDays,
            ...policyBody(d),
          })
        : leaveApi.createType({
            code: d.code.trim(),
            labels: cleanLabels(d.labels),
            category: d.category,
            countMethod: d.countMethod,
            isPaid: d.isPaid,
            tracksBalance: d.tracksBalance,
            allowNegative: d.tracksBalance && d.allowNegative,
            allowHalfDays: d.allowHalfDays,
            countryCode: d.country.trim() ? d.country.trim().toUpperCase() : null,
            ...policyBody(d),
          }),
    onSuccess: (_, d) => {
      toast.success(d.id ? t('updated') : t('created'));
      setEditing(null);
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const open = (x?: LeaveType) => {
    setInvalid(false);
    setEditing(
      x
        ? {
            id: x.id,
            code: x.code,
            labels: toLabelsDraft(x.labels),
            category: x.category,
            countMethod: x.countMethod,
            isPaid: x.isPaid,
            tracksBalance: x.tracksBalance,
            allowNegative: x.allowNegative,
            allowHalfDays: x.allowHalfDays,
            country: x.countryCode ?? '',
            policy: policyOf(x),
          }
        : {
            code: '',
            labels: toLabelsDraft(),
            category: 'ANNUAL',
            countMethod: 'WORKING_DAYS',
            isPaid: true,
            tracksBalance: true,
            allowNegative: false,
            allowHalfDays: true,
            country: '',
            policy: policyOf(),
          },
    );
  };
  return (
    <Card role="region" aria-label={t('types.title')}>
      <CardHeader>
        <CardTitle>{t('types.title')}</CardTitle>
        <Button variant="outline" size="sm" onClick={() => open()}>
          <Plus aria-hidden />
          {t('types.create')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs">{t('types.intro')}</p>
        {list.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(list.error)}
          </p>
        )}
        {list.data?.length === 0 && <p className="text-sm">{t('types.empty')}</p>}
        <ul className="divide-y">
          {list.data?.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                {label(x.labels, x.code)}
                <code dir="ltr" className="text-xs text-muted-foreground">
                  {x.code}
                </code>
                <Badge>{t(`categories.${x.category}`)}</Badge>
                <Badge>{t(`countMethods.${x.countMethod}`)}</Badge>
                {x.tracksBalance && <Badge>{t('types.tracked')}</Badge>}
                {!x.isPaid && <Badge>{t('types.unpaid')}</Badge>}
                {x.countryCode && <Badge>{x.countryCode}</Badge>}
                {x.accrualMethod !== 'NONE' && (
                  <Badge tone="success">
                    {t('policy.badge', {
                      days: x.annualEntitlement ?? 0,
                      method: t(`policy.methods.${x.accrualMethod}`),
                    })}
                  </Badge>
                )}
                {x.carryOverMaxDays > 0 && (
                  <Badge>{t('policy.carryBadge', { days: x.carryOverMaxDays })}</Badge>
                )}
                {x.documentTypeId && (
                  <Badge>
                    {x.requiresDocument
                      ? t('policy.documentRequired')
                      : t('policy.documentOptional')}
                  </Badge>
                )}
                {!x.isActive && <Badge tone="warning">{t('inactive')}</Badge>}
              </p>
              <span className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => open(x)}>
                  {tc('edit')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    leaveApi
                      .updateType(x.id, { isActive: !x.isActive })
                      .then(() => void refresh())
                      .catch((e: unknown) => toast.error(errorMessage(e)))
                  }
                >
                  {x.isActive ? t('deactivate') : t('activate')}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent
            title={editing.id ? t('types.editTitle') : t('types.createTitle')}
            closeLabel={tc('close')}
          >
            <form
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const ok =
                  Boolean(cleanLabels(editing.labels).fr) &&
                  CODE.test(editing.code.trim()) &&
                  (!editing.country.trim() || COUNTRY.test(editing.country.trim())) &&
                  policyBody(editing) !== null;
                setInvalid(!ok);
                if (ok) save.mutate(editing);
              }}
            >
              <Field id="lt-code" label={t('code')} hint={t('codeHint')}>
                <Input
                  id="lt-code"
                  dir="ltr"
                  className="font-mono"
                  disabled={Boolean(editing.id)}
                  maxLength={30}
                  value={editing.code}
                  onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
                />
              </Field>
              <LabelsFields
                id="lt-label"
                value={editing.labels}
                onChange={(labels) => setEditing({ ...editing, labels })}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field id="lt-category" label={t('types.category')}>
                  <Select
                    id="lt-category"
                    disabled={Boolean(editing.id)}
                    value={editing.category}
                    onChange={(e) =>
                      setEditing({ ...editing, category: e.target.value as TypeDraft['category'] })
                    }
                  >
                    {LEAVE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {t(`categories.${c}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field id="lt-count" label={t('types.countMethod')}>
                  <Select
                    id="lt-count"
                    disabled={Boolean(editing.id)}
                    value={editing.countMethod}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        countMethod: e.target.value as TypeDraft['countMethod'],
                      })
                    }
                  >
                    {COUNT_METHODS.map((c) => (
                      <option key={c} value={c}>
                        {t(`countMethods.${c}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field id="lt-country" label={t('types.country')} hint={t('types.countryHint')}>
                <Input
                  id="lt-country"
                  dir="ltr"
                  maxLength={2}
                  disabled={Boolean(editing.id)}
                  value={editing.country}
                  onChange={(e) => setEditing({ ...editing, country: e.target.value })}
                />
              </Field>
              <Checkbox
                checked={editing.isPaid}
                onChange={(isPaid) => setEditing({ ...editing, isPaid })}
              >
                {t('types.isPaid')}
              </Checkbox>
              <Checkbox
                checked={editing.tracksBalance}
                disabled={Boolean(editing.id)}
                onChange={(tracksBalance) =>
                  setEditing({
                    ...editing,
                    tracksBalance,
                    allowNegative: tracksBalance && editing.allowNegative,
                  })
                }
              >
                {t('types.tracksBalance')}
              </Checkbox>
              <Checkbox
                checked={editing.allowNegative}
                disabled={!editing.tracksBalance}
                onChange={(allowNegative) => setEditing({ ...editing, allowNegative })}
              >
                {t('types.allowNegative')}
              </Checkbox>
              <Checkbox
                checked={editing.allowHalfDays}
                onChange={(allowHalfDays) => setEditing({ ...editing, allowHalfDays })}
              >
                {t('types.allowHalfDays')}
              </Checkbox>
              <PolicyFields
                draft={editing}
                onChange={(policy) => setEditing({ ...editing, policy })}
              />
              {invalid && (
                <p role="alert" className="text-sm text-destructive">
                  {tc('invalidValue')}
                </p>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditing(null)}>
                  {tc('cancel')}
                </Button>
                <Button type="submit" disabled={save.isPending}>
                  {editing.id ? tc('save') : tc('create')}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Horaires de travail
// ---------------------------------------------------------------------------
interface ScheduleDraft {
  id?: string;
  code: string;
  labels: ReturnType<typeof toLabelsDraft>;
  days: number[];
  isDefault: boolean;
}

function SchedulesCard() {
  const t = useTranslations('leaveSettings');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const list = useQuery({ queryKey: leaveKeys.schedules, queryFn: leaveApi.schedules });
  const [editing, setEditing] = useState<ScheduleDraft | null>(null);
  const [invalid, setInvalid] = useState(false);
  const save = useMutation({
    mutationFn: (d: ScheduleDraft) =>
      d.id
        ? leaveApi.updateSchedule(d.id, {
            labels: cleanLabels(d.labels),
            days: d.days,
            ...(d.isDefault ? { isDefault: true } : {}),
          })
        : leaveApi.createSchedule({
            code: d.code.trim(),
            labels: cleanLabels(d.labels),
            days: d.days,
            isDefault: d.isDefault,
          }),
    onSuccess: (_, d) => {
      toast.success(d.id ? t('updated') : t('created'));
      setEditing(null);
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const dayFraction = (v: number) =>
    t(`fractions.${v === 0.5 ? 'half' : v === 1 ? 'full' : 'off'}`);
  const open = (x?: WorkSchedule) => {
    setInvalid(false);
    setEditing(
      x
        ? {
            id: x.id,
            code: x.code,
            labels: toLabelsDraft(x.labels),
            days: [...x.days],
            isDefault: x.isDefault,
          }
        : { code: '', labels: toLabelsDraft(), days: [1, 1, 1, 1, 1, 0, 0], isDefault: false },
    );
  };
  return (
    <Card role="region" aria-label={t('schedules.title')}>
      <CardHeader>
        <CardTitle>{t('schedules.title')}</CardTitle>
        <Button variant="outline" size="sm" onClick={() => open()}>
          <Plus aria-hidden />
          {t('schedules.create')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs">{t('schedules.intro')}</p>
        {list.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(list.error)}
          </p>
        )}
        {list.data?.length === 0 && <p className="text-sm">{t('schedules.empty')}</p>}
        <ul className="divide-y">
          {list.data?.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="space-y-0.5">
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                  {label(x.labels, x.code)}
                  <code dir="ltr" className="text-xs text-muted-foreground">
                    {x.code}
                  </code>
                  {x.isDefault && <Badge tone="success">{t('default')}</Badge>}
                  {!x.isActive && <Badge tone="warning">{t('inactive')}</Badge>}
                </span>
                <span className="block text-xs">
                  {x.days.map((v, i) => `${t(`weekdays.${i}`)} ${dayFraction(v)}`).join(' · ')}
                </span>
              </span>
              <span className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => open(x)}>
                  {tc('edit')}
                </Button>
                {!x.isDefault && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      leaveApi
                        .updateSchedule(x.id, { isActive: !x.isActive })
                        .then(() => void refresh())
                        .catch((e: unknown) => toast.error(errorMessage(e)))
                    }
                  >
                    {x.isActive ? t('deactivate') : t('activate')}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent
            title={editing.id ? t('schedules.editTitle') : t('schedules.createTitle')}
            closeLabel={tc('close')}
          >
            <form
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const ok =
                  Boolean(cleanLabels(editing.labels).fr) &&
                  CODE.test(editing.code.trim()) &&
                  editing.days.some((v) => v > 0);
                setInvalid(!ok);
                if (ok) save.mutate(editing);
              }}
            >
              <Field id="ws-code" label={t('code')} hint={t('codeHint')}>
                <Input
                  id="ws-code"
                  dir="ltr"
                  className="font-mono"
                  disabled={Boolean(editing.id)}
                  maxLength={30}
                  value={editing.code}
                  onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
                />
              </Field>
              <LabelsFields
                id="ws-label"
                value={editing.labels}
                onChange={(labels) => setEditing({ ...editing, labels })}
              />
              <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <legend className="mb-2 text-sm font-medium">{t('schedules.days')}</legend>
                {editing.days.map((v, i) => (
                  <Field key={i} id={`ws-day-${i}`} label={t(`weekdays.${i}`)}>
                    <Select
                      id={`ws-day-${i}`}
                      value={String(v)}
                      onChange={(e) => {
                        const days = [...editing.days];
                        days[i] = Number(e.target.value);
                        setEditing({ ...editing, days });
                      }}
                    >
                      {[1, 0.5, 0].map((f) => (
                        <option key={f} value={String(f)}>
                          {dayFraction(f)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ))}
              </fieldset>
              <Checkbox
                checked={editing.isDefault}
                onChange={(isDefault) => setEditing({ ...editing, isDefault })}
              >
                {t('schedules.isDefault')}
              </Checkbox>
              {invalid && (
                <p role="alert" className="text-sm text-destructive">
                  {tc('invalidValue')}
                </p>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditing(null)}>
                  {tc('cancel')}
                </Button>
                <Button type="submit" disabled={save.isPending}>
                  {editing.id ? tc('save') : tc('create')}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Calendriers de jours fériés
// ---------------------------------------------------------------------------
function HolidaysDialog({ calendar, onClose }: { calendar: HolidayCalendar; onClose: () => void }) {
  const t = useTranslations('leaveSettings');
  const tc = useTranslations('common');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const [d, setD] = useState({ date: '', labels: toLabelsDraft(), halfDay: false });
  const [invalid, setInvalid] = useState(false);
  const add = useMutation({
    mutationFn: () =>
      leaveApi.addHoliday(calendar.id, {
        date: d.date,
        labels: cleanLabels(d.labels),
        halfDay: d.halfDay,
      }),
    onSuccess: () => {
      toast.success(t('holidays.added'));
      setD({ date: '', labels: toLabelsDraft(), halfDay: false });
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={t('holidays.title', { name: label(calendar.labels, calendar.code) })}
        description={t('holidays.intro')}
        closeLabel={tc('close')}
      >
        {calendar.holidays.length === 0 && <p className="text-sm">{t('holidays.empty')}</p>}
        <ul className="max-h-64 divide-y overflow-y-auto rounded-md border">
          {calendar.holidays.map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span>
                <span className="font-medium text-foreground">{format.date(h.date)}</span> ·{' '}
                {label(h.labels)}
                {h.halfDay && <Badge className="ms-2">{t('holidays.halfDay')}</Badge>}
              </span>
              <ConfirmDialog
                title={t('holidays.removeTitle')}
                description={t('holidays.removeIntro', { date: format.date(h.date) })}
                confirmLabel={t('holidays.remove')}
                destructive
                onConfirm={() =>
                  leaveApi
                    .removeHoliday(calendar.id, h.id)
                    .then(() => {
                      toast.success(t('holidays.removed'));
                      void refresh();
                    })
                    .catch((e: unknown) => {
                      toast.error(errorMessage(e));
                      throw e;
                    })
                }
                trigger={(open) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('holidays.remove')}
                    onClick={open}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              />
            </li>
          ))}
        </ul>
        <form
          noValidate
          aria-label={t('holidays.add')}
          className="space-y-3 rounded-md border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            const ok = Boolean(d.date) && Boolean(cleanLabels(d.labels).fr);
            setInvalid(!ok);
            if (ok) add.mutate();
          }}
        >
          <Field id="hd-date" label={t('holidays.date')}>
            <Input
              id="hd-date"
              type="date"
              value={d.date}
              onChange={(e) => setD({ ...d, date: e.target.value })}
            />
          </Field>
          <LabelsFields
            id="hd-label"
            value={d.labels}
            onChange={(labels) => setD({ ...d, labels })}
          />
          <Checkbox checked={d.halfDay} onChange={(halfDay) => setD({ ...d, halfDay })}>
            {t('holidays.halfDayLabel')}
          </Checkbox>
          {invalid && (
            <p role="alert" className="text-sm text-destructive">
              {tc('invalidValue')}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={add.isPending}>
              <Plus aria-hidden />
              {t('holidays.add')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface CalendarDraft {
  id?: string;
  code: string;
  labels: ReturnType<typeof toLabelsDraft>;
  country: string;
  isDefault: boolean;
}

function CalendarsCard() {
  const t = useTranslations('leaveSettings');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const list = useQuery({ queryKey: leaveKeys.calendars, queryFn: leaveApi.calendars });
  const [editing, setEditing] = useState<CalendarDraft | null>(null);
  const [holidaysOf, setHolidaysOf] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const save = useMutation({
    mutationFn: (d: CalendarDraft) =>
      d.id
        ? leaveApi.updateCalendar(d.id, {
            labels: cleanLabels(d.labels),
            ...(d.isDefault ? { isDefault: true } : {}),
          })
        : leaveApi.createCalendar({
            code: d.code.trim(),
            labels: cleanLabels(d.labels),
            countryCode: d.country.trim().toUpperCase(),
            isDefault: d.isDefault,
          }),
    onSuccess: (_, d) => {
      toast.success(d.id ? t('updated') : t('created'));
      setEditing(null);
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const current = list.data?.find((c) => c.id === holidaysOf);
  return (
    <Card role="region" aria-label={t('calendars.title')}>
      <CardHeader>
        <CardTitle>{t('calendars.title')}</CardTitle>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setInvalid(false);
            setEditing({ code: '', labels: toLabelsDraft(), country: '', isDefault: true });
          }}
        >
          <Plus aria-hidden />
          {t('calendars.create')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs">{t('calendars.intro')}</p>
        {list.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(list.error)}
          </p>
        )}
        {list.data?.length === 0 && <p className="text-sm">{t('calendars.empty')}</p>}
        <ul className="divide-y">
          {list.data?.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                {label(x.labels, x.code)}
                <code dir="ltr" className="text-xs text-muted-foreground">
                  {x.code}
                </code>
                <Badge>{x.countryCode}</Badge>
                {x.isDefault && <Badge tone="success">{t('default')}</Badge>}
                {!x.isActive && <Badge tone="warning">{t('inactive')}</Badge>}
                <span className="text-xs font-normal">
                  {t('calendars.count', { count: x.holidays.length })}
                </span>
              </p>
              <span className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setHolidaysOf(x.id)}>
                  {t('calendars.holidays')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setInvalid(false);
                    setEditing({
                      id: x.id,
                      code: x.code,
                      labels: toLabelsDraft(x.labels),
                      country: x.countryCode,
                      isDefault: x.isDefault,
                    });
                  }}
                >
                  {tc('edit')}
                </Button>
                {!x.isDefault && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      leaveApi
                        .updateCalendar(x.id, { isActive: !x.isActive })
                        .then(() => void refresh())
                        .catch((e: unknown) => toast.error(errorMessage(e)))
                    }
                  >
                    {x.isActive ? t('deactivate') : t('activate')}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
      {current && <HolidaysDialog calendar={current} onClose={() => setHolidaysOf(null)} />}
      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent
            title={editing.id ? t('calendars.editTitle') : t('calendars.createTitle')}
            closeLabel={tc('close')}
          >
            <form
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const ok =
                  Boolean(cleanLabels(editing.labels).fr) &&
                  CODE.test(editing.code.trim()) &&
                  COUNTRY.test(editing.country.trim());
                setInvalid(!ok);
                if (ok) save.mutate(editing);
              }}
            >
              <Field id="hc-code" label={t('code')} hint={t('codeHint')}>
                <Input
                  id="hc-code"
                  dir="ltr"
                  className="font-mono"
                  disabled={Boolean(editing.id)}
                  maxLength={30}
                  value={editing.code}
                  onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
                />
              </Field>
              <LabelsFields
                id="hc-label"
                value={editing.labels}
                onChange={(labels) => setEditing({ ...editing, labels })}
              />
              <Field
                id="hc-country"
                label={t('calendars.country')}
                hint={t('calendars.countryHint')}
              >
                <Input
                  id="hc-country"
                  dir="ltr"
                  maxLength={2}
                  disabled={Boolean(editing.id)}
                  value={editing.country}
                  onChange={(e) => setEditing({ ...editing, country: e.target.value })}
                />
              </Field>
              <Checkbox
                checked={editing.isDefault}
                onChange={(isDefault) => setEditing({ ...editing, isDefault })}
              >
                {t('calendars.isDefault')}
              </Checkbox>
              {invalid && (
                <p role="alert" className="text-sm text-destructive">
                  {tc('invalidValue')}
                </p>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditing(null)}>
                  {tc('cancel')}
                </Button>
                <Button type="submit" disabled={save.isPending}>
                  {editing.id ? tc('save') : tc('create')}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Établissements : horaire et calendrier propres (sinon : défauts)
// ---------------------------------------------------------------------------
function EstablishmentsCard() {
  const t = useTranslations('leaveSettings');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const list = useQuery({ queryKey: leaveKeys.establishments, queryFn: leaveApi.establishments });
  const schedules = useQuery({ queryKey: leaveKeys.schedules, queryFn: leaveApi.schedules });
  const calendars = useQuery({ queryKey: leaveKeys.calendars, queryFn: leaveApi.calendars });
  const set = (
    id: string,
    body: { workScheduleId: string | null; holidayCalendarId: string | null },
  ) =>
    leaveApi
      .setEstablishment(id, body)
      .then(() => {
        toast.success(t('updated'));
        void refresh();
      })
      .catch((e: unknown) => toast.error(errorMessage(e)));
  return (
    <Card role="region" aria-label={t('establishments.title')}>
      <CardHeader>
        <CardTitle>{t('establishments.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs">{t('establishments.intro')}</p>
        {list.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(list.error)}
          </p>
        )}
        {list.data?.length === 0 && <p className="text-sm">{t('establishments.empty')}</p>}
        <ul className="divide-y">
          {list.data?.map((x) => (
            <li key={x.establishmentId} className="grid gap-2 py-3 sm:grid-cols-3 sm:items-end">
              <p className="text-sm font-medium text-foreground">
                {x.name}{' '}
                <code dir="ltr" className="text-xs text-muted-foreground">
                  {x.code}
                </code>
              </p>
              <Field id={`es-ws-${x.establishmentId}`} label={t('establishments.schedule')}>
                <Select
                  id={`es-ws-${x.establishmentId}`}
                  value={x.workScheduleId ?? ''}
                  onChange={(e) =>
                    set(x.establishmentId, {
                      workScheduleId: e.target.value || null,
                      holidayCalendarId: x.holidayCalendarId,
                    })
                  }
                >
                  <option value="">{t('establishments.useDefault')}</option>
                  {schedules.data
                    ?.filter((s) => s.isActive || s.id === x.workScheduleId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {label(s.labels, s.code)}
                      </option>
                    ))}
                </Select>
              </Field>
              <Field id={`es-hc-${x.establishmentId}`} label={t('establishments.calendar')}>
                <Select
                  id={`es-hc-${x.establishmentId}`}
                  value={x.holidayCalendarId ?? ''}
                  onChange={(e) =>
                    set(x.establishmentId, {
                      workScheduleId: x.workScheduleId,
                      holidayCalendarId: e.target.value || null,
                    })
                  }
                >
                  <option value="">{t('establishments.useCountryDefault')}</option>
                  {calendars.data
                    ?.filter((c) => c.isActive || c.id === x.holidayCalendarId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {label(c.labels, c.code)} ({c.countryCode})
                      </option>
                    ))}
                </Select>
              </Field>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Calcul immédiat des droits (aussi fait chaque heure par le worker ; sans effet s'il est à jour) */
function AccrualsCard() {
  const t = useTranslations('leaveSettings.accruals');
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const run = useMutation({
    mutationFn: leaveApi.runAccruals,
    onSuccess: (r) => {
      toast.success(
        t('done', {
          entries: r.entries,
          accrued: r.accruedDays,
          carried: r.carriedDays,
          expired: r.expiredDays,
        }),
      );
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <Button variant="outline" size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? t('running') : t('run')}
        </Button>
      </CardHeader>
      <CardContent>
        <p className="text-xs">{t('intro')}</p>
      </CardContent>
    </Card>
  );
}

export function LeaveSettingsPage() {
  const t = useTranslations('leaveSettings');
  const tl = useTranslations('leave');
  return (
    <div className="space-y-6">
      <Link
        href="/app/leave"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {tl('title')}
      </Link>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <TypesCard />
      <AccrualsCard />
      <SchedulesCard />
      <CalendarsCard />
      <EstablishmentsCard />
    </div>
  );
}
