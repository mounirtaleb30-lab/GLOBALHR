'use client';

import {
  type EmployeeDetail,
  type EmploymentDto,
  GENDERS,
  IDENTITY_DOCUMENT_TYPES,
  MARITAL_STATUSES,
  createIdentityDocumentSchema,
} from '@ghr/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Eye, Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { AttributesForm, effectiveLayout } from '@/features/builder/attributes-form';
import { EmployeeLeaveCard } from '@/features/leave/employee-leave';
import { EmployeePayCard } from '@/features/payroll/employee-pay';
import { EmployeeSkillsCard } from '@/features/training/employee-skills';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { useHasModule, useTenantMe } from '@/features/tenant/session';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { cn } from '@/lib/utils';
import { employeeApi, employeeKeys } from './api';
import { AssignmentFields, assignmentChanges, draftAt } from './assignment-fields';
import { Period, todayIso, useApply } from './detail-shared';
import { DocumentsCard as HrDocumentsCard, EmployeePhoto } from './documents';
import { EMPLOYMENT_TONE } from './employees-page';
import { ContractsSection, MovementsSection, TerminationSection } from './lifecycle';

const orNull = (v: string) => (v.trim() ? v.trim() : null);
const covers = (p: { validFrom: string; validTo: string | null }, d: string) =>
  p.validFrom <= d && (!p.validTo || d < p.validTo);

// ---------------------------------------------------------------------------
// Identité
// ---------------------------------------------------------------------------
function PersonalChangeDialog({
  employee,
  onClose,
}: {
  employee: EmployeeDetail;
  onClose: () => void;
}) {
  const t = useTranslations('employees');
  const te = useTranslations('employees.enums');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const p = employee.personal;
  const sensitive = employee.access.sensitive;
  const [date, setDate] = useState(todayIso());
  const [d, setD] = useState({
    firstName: p.firstName,
    lastName: p.lastName,
    preferredName: p.preferredName ?? '',
    birthLastName: p.birthLastName ?? '',
    nationalityCode: p.nationalityCode ?? '',
    birthDate: p.birthDate ?? '',
    gender: p.gender ?? '',
    maritalStatus: p.maritalStatus ?? '',
    personalEmail: p.personalEmail ?? '',
    personalPhone: p.personalPhone ?? '',
  });
  const [noChange, setNoChange] = useState(false);
  /** Uniquement les champs modifiés (les champs C2 non visibles ne sont jamais envoyés) */
  const changes = () => {
    const next: Record<string, unknown> = {
      firstName: d.firstName.trim(),
      lastName: d.lastName.trim(),
      preferredName: orNull(d.preferredName),
      birthLastName: orNull(d.birthLastName),
      nationalityCode: orNull(d.nationalityCode.toUpperCase()),
      ...(sensitive
        ? {
            birthDate: d.birthDate || null,
            gender: d.gender || null,
            maritalStatus: d.maritalStatus || null,
            personalEmail: orNull(d.personalEmail),
            personalPhone: orNull(d.personalPhone),
          }
        : {}),
    };
    const before = p as Record<string, unknown>;
    return Object.fromEntries(Object.entries(next).filter(([k, v]) => (before[k] ?? null) !== v));
  };
  const save = useMutation({
    mutationFn: () =>
      employeeApi.changePersonal(employee.id, { effectiveDate: date, ...changes() }),
    onSuccess: (e) => {
      apply(e);
      toast.success(t('personalChanged'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const input = (k: keyof typeof d, labelKey: string, extra: object = {}) => (
    <Field id={`pc-${k}`} label={t(labelKey)}>
      <Input
        id={`pc-${k}`}
        value={d[k]}
        onChange={(e) => setD({ ...d, [k]: e.target.value })}
        {...extra}
      />
    </Field>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-3xl"
        title={t('personalChangeTitle')}
        description={t('datedChangeIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const none = Object.keys(changes()).length === 0;
            setNoChange(none);
            if (!none && d.firstName.trim() && d.lastName.trim()) save.mutate();
          }}
        >
          <Field id="pc-date" label={t('effectiveDate')}>
            <Input
              id="pc-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            {input('firstName', 'fields.firstName', { maxLength: 100 })}
            {input('lastName', 'fields.lastName', { maxLength: 100 })}
            {input('preferredName', 'fields.preferredName', { maxLength: 100 })}
            {input('birthLastName', 'fields.birthLastName', { maxLength: 100 })}
            {input('nationalityCode', 'fields.nationalityCode', { maxLength: 2, dir: 'ltr' })}
          </div>
          {sensitive && (
            <div className="grid gap-3 sm:grid-cols-3">
              {input('birthDate', 'fields.birthDate', { type: 'date' })}
              <Field id="pc-gender" label={t('fields.gender')}>
                <Select
                  id="pc-gender"
                  value={d.gender}
                  onChange={(e) => setD({ ...d, gender: e.target.value })}
                >
                  <option value="">{t('notProvided')}</option>
                  {GENDERS.map((g) => (
                    <option key={g} value={g}>
                      {te(`gender.${g}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="pc-marital" label={t('fields.maritalStatus')}>
                <Select
                  id="pc-marital"
                  value={d.maritalStatus}
                  onChange={(e) => setD({ ...d, maritalStatus: e.target.value })}
                >
                  <option value="">{t('notProvided')}</option>
                  {MARITAL_STATUSES.map((m) => (
                    <option key={m} value={m}>
                      {te(`marital.${m}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              {input('personalEmail', 'fields.personalEmail', { type: 'email', dir: 'ltr' })}
              {input('personalPhone', 'fields.personalPhone', { dir: 'ltr' })}
            </div>
          )}
          {noChange && (
            <p role="alert" className="text-sm text-destructive">
              {t('noChange')}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {t('apply')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function IdentityCard({ employee }: { employee: EmployeeDetail }) {
  const t = useTranslations('employees');
  const te = useTranslations('employees.enums');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const [changing, setChanging] = useState(false);
  const p = employee.personal;
  const rows: [string, string | null | undefined, boolean][] = [
    [t('fields.firstName'), p.firstName, false],
    [t('fields.lastName'), p.lastName, false],
    [t('fields.preferredName'), p.preferredName, false],
    [t('fields.birthLastName'), p.birthLastName, false],
    [t('fields.nationalityCode'), p.nationalityCode, false],
  ];
  if (employee.access.sensitive) {
    rows.push(
      [t('fields.birthDate'), p.birthDate ? format.date(p.birthDate) : null, true],
      [t('fields.gender'), p.gender ? te(`gender.${p.gender}`) : null, true],
      [t('fields.maritalStatus'), p.maritalStatus ? te(`marital.${p.maritalStatus}`) : null, true],
      [t('fields.personalEmail'), p.personalEmail, true],
      [t('fields.personalPhone'), p.personalPhone, true],
    );
  }
  return (
    <Card role="region" aria-label={t('identity')}>
      <CardHeader>
        <CardTitle>{t('identity')}</CardTitle>
        {employee.access.manage && (
          <Button variant="outline" size="sm" onClick={() => setChanging(true)}>
            <Pencil aria-hidden />
            {t('changeAtDate')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid gap-3 sm:grid-cols-3">
          {rows.map(([k, v, c2]) => (
            <div key={k} className="space-y-0.5">
              <dt className="flex items-center gap-1 text-xs uppercase tracking-wide">
                {k}
                {c2 && <Badge className="px-1.5 py-0 text-[10px]">C2</Badge>}
              </dt>
              <dd dir="auto" className="text-sm text-foreground">
                {v ?? tc('none')}
              </dd>
            </div>
          ))}
        </dl>
        {!employee.access.sensitive && (
          <p className="flex items-center gap-1.5 text-xs">
            <Lock aria-hidden className="size-3.5" />
            {t('sensitiveHidden')}
          </p>
        )}
        {employee.personalHistory.length > 1 && (
          <details>
            <summary className="cursor-pointer text-xs font-medium">
              {t('history', { count: employee.personalHistory.length })}
            </summary>
            <ol className="mt-2 space-y-1">
              {[...employee.personalHistory].reverse().map((h) => (
                <li key={h.validFrom} className="text-sm">
                  <Period from={h.validFrom} to={h.validTo} /> — {h.firstName} {h.lastName}
                  {h.preferredName ? ` (${h.preferredName})` : ''}
                </li>
              ))}
            </ol>
          </details>
        )}
      </CardContent>
      {changing && <PersonalChangeDialog employee={employee} onClose={() => setChanging(false)} />}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Emplois et affectations
// ---------------------------------------------------------------------------
function AssignmentChangeDialog({
  employee,
  employment,
  onClose,
}: {
  employee: EmployeeDetail;
  employment: EmploymentDto;
  onClose: () => void;
}) {
  const t = useTranslations('employees');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const [date, setDate] = useState(todayIso());
  const [draft, setDraft] = useState(() => draftAt(employment, todayIso()));
  const [noChange, setNoChange] = useState(false);
  const changes = () => assignmentChanges(draft, draftAt(employment, date));
  const save = useMutation({
    mutationFn: () =>
      employeeApi.changeAssignment(employment.id, { effectiveDate: date, ...changes() }),
    onSuccess: (e) => {
      apply(e);
      toast.success(t('assignmentChanged'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-3xl"
        title={t('assignmentChangeTitle')}
        description={t('datedChangeIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const none = Object.keys(changes()).length === 0;
            setNoChange(none);
            if (!none) save.mutate();
          }}
        >
          <Field id="ac-date" label={t('effectiveDate')}>
            <Input
              id="ac-date"
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                if (e.target.value) setDraft(draftAt(employment, e.target.value));
              }}
            />
          </Field>
          <AssignmentFields
            companyId={employment.company.id}
            date={date}
            value={draft}
            onChange={setDraft}
            excludeEmploymentId={employment.id}
          />
          {noChange && (
            <p role="alert" className="text-sm text-destructive">
              {t('noChange')}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {t('apply')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EmploymentCard({
  employee,
  employment,
}: {
  employee: EmployeeDetail;
  employment: EmploymentDto;
}) {
  const t = useTranslations('employees');
  const ts = useTranslations('employees.enums.status');
  const tc = useTranslations('common');
  const label = useLabel();
  const format = useFormatDate();
  const [changing, setChanging] = useState(false);
  const today = todayIso();
  return (
    <Card role="region" aria-label={t('employmentAt', { company: employment.company.legalName })}>
      <CardHeader>
        <div className="space-y-1">
          <CardTitle>{t('employmentAt', { company: employment.company.legalName })}</CardTitle>
          <p className="flex flex-wrap items-center gap-2 text-xs">
            <code dir="ltr">{employment.employeeNumber}</code>
            <Badge tone={EMPLOYMENT_TONE[employment.status]}>{ts(employment.status)}</Badge>
            {t('hiredOn', { date: format.date(employment.hireDate) })}
            {employment.seniorityDate !== employment.hireDate &&
              ` · ${t('seniorityOn', { date: format.date(employment.seniorityDate) })}`}
          </p>
        </div>
        {employee.access.manage && employment.status !== 'TERMINATED' && (
          <Button variant="outline" size="sm" onClick={() => setChanging(true)}>
            {t('changeAssignment')}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <h4 className="pb-2 text-xs font-semibold uppercase tracking-wide">{t('assignments')}</h4>
        <ol className="space-y-2">
          {[...employment.assignments].reverse().map((a) => (
            <li
              key={a.id}
              className={cn(
                'rounded-md border p-2',
                covers(a, today) && 'border-primary/50 bg-primary/5',
              )}
            >
              <Period from={a.validFrom} to={a.validTo} />
              <p className="text-sm text-foreground">
                {a.job ? label(a.job.labels, a.job.code) : t('noJob')} ·{' '}
                {a.orgUnit ? label(a.orgUnit.labels, a.orgUnit.code) : t('noUnit')}
              </p>
              <p className="text-xs">
                {[
                  a.establishment?.name,
                  a.manager ? t('managedBy', { name: a.manager.displayName }) : null,
                  a.costCenter?.code,
                  a.fte < 1 ? t('fteShort', { fte: Math.round(a.fte * 100) }) : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || tc('none')}
              </p>
            </li>
          ))}
        </ol>
        <ContractsSection employee={employee} employment={employment} />
        <MovementsSection employee={employee} employment={employment} />
        <TerminationSection employee={employee} employment={employment} />
      </CardContent>
      {changing && (
        <AssignmentChangeDialog
          employee={employee}
          employment={employment}
          onClose={() => setChanging(false)}
        />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Pièces d'identité (C3)
// ---------------------------------------------------------------------------
function DocumentsCard({ employee }: { employee: EmployeeDetail }) {
  const t = useTranslations('employees.documents');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [d, setD] = useState({
    docType: 'NATIONAL_ID',
    number: '',
    issuingCountry: 'MA',
    expiresOn: '',
  });
  const [invalid, setInvalid] = useState(false);
  const add = useMutation({
    mutationFn: () =>
      employeeApi.addDocument(employee.id, {
        docType: d.docType as never,
        number: d.number.trim(),
        issuingCountry: d.issuingCountry.toUpperCase(),
        expiresOn: d.expiresOn || null,
      }),
    onSuccess: (e) => {
      apply(e);
      toast.success(t('added'));
      setAdding(false);
      setD({ docType: 'NATIONAL_ID', number: '', issuingCountry: 'MA', expiresOn: '' });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const docs = employee.identityDocuments ?? [];
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {t('title')}
          <Badge tone="warning">C3</Badge>
        </CardTitle>
        {employee.access.manage && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {t('add')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs">{t('intro')}</p>
        {docs.length === 0 && <p>{t('empty')}</p>}
        <ul className="divide-y">
          {docs.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="space-y-0.5">
                <span className="block text-sm font-medium text-foreground">
                  {t(`types.${doc.docType}`)} · {doc.issuingCountry}
                </span>
                <code dir="ltr" className="block text-sm">
                  {revealed[doc.id] ?? doc.numberMasked}
                </code>
                {doc.expiresOn && (
                  <span className="block text-xs">
                    {t('expires', { date: format.date(doc.expiresOn) })}
                  </span>
                )}
              </span>
              <span className="flex gap-2">
                {!revealed[doc.id] && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      employeeApi
                        .revealDocument(employee.id, doc.id)
                        .then((r) => setRevealed((s) => ({ ...s, [doc.id]: r.number })))
                        .catch((e: unknown) => toast.error(errorMessage(e)))
                    }
                  >
                    <Eye aria-hidden />
                    {t('reveal')}
                  </Button>
                )}
                {employee.access.manage && (
                  <ConfirmDialog
                    title={t('removeTitle')}
                    description={t('removeIntro')}
                    confirmLabel={t('remove')}
                    destructive
                    onConfirm={() =>
                      employeeApi
                        .removeDocument(employee.id, doc.id)
                        .then(apply)
                        .catch((e: unknown) => {
                          toast.error(errorMessage(e));
                          throw e;
                        })
                    }
                    trigger={(open) => (
                      <Button variant="ghost" size="sm" aria-label={t('remove')} onClick={open}>
                        <Trash2 aria-hidden />
                      </Button>
                    )}
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
      {adding && (
        <Dialog open onOpenChange={(o) => !o && setAdding(false)}>
          <DialogContent title={t('addTitle')} description={t('addIntro')} closeLabel={tc('close')}>
            <form
              noValidate
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                const ok = createIdentityDocumentSchema.safeParse({
                  ...d,
                  issuingCountry: d.issuingCountry.toUpperCase(),
                  expiresOn: d.expiresOn || null,
                }).success;
                setInvalid(!ok);
                if (ok) add.mutate();
              }}
            >
              <Field id="doc-type" label={t('type')}>
                <Select
                  id="doc-type"
                  value={d.docType}
                  onChange={(e) => setD({ ...d, docType: e.target.value })}
                >
                  {IDENTITY_DOCUMENT_TYPES.map((ty) => (
                    <option key={ty} value={ty}>
                      {t(`types.${ty}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="doc-number" label={t('number')}>
                <Input
                  id="doc-number"
                  dir="ltr"
                  autoComplete="off"
                  maxLength={40}
                  value={d.number}
                  onChange={(e) => setD({ ...d, number: e.target.value })}
                />
              </Field>
              <Field id="doc-country" label={t('country')}>
                <Input
                  id="doc-country"
                  dir="ltr"
                  maxLength={2}
                  value={d.issuingCountry}
                  onChange={(e) => setD({ ...d, issuingCountry: e.target.value })}
                />
              </Field>
              <Field id="doc-expires" label={t('expiresOn')}>
                <Input
                  id="doc-expires"
                  type="date"
                  value={d.expiresOn}
                  onChange={(e) => setD({ ...d, expiresOn: e.target.value })}
                />
              </Field>
              {invalid && (
                <p role="alert" className="text-sm text-destructive sm:col-span-2">
                  {tc('invalidValue')}
                </p>
              )}
              <div className="sm:col-span-2">
                <DialogFooter>
                  <Button variant="outline" onClick={() => setAdding(false)}>
                    {tc('cancel')}
                  </Button>
                  <Button type="submit" disabled={add.isPending}>
                    {t('add')}
                  </Button>
                </DialogFooter>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Compte utilisateur lié, champs personnalisés
// ---------------------------------------------------------------------------
function AccountCard({ employee }: { employee: EmployeeDetail }) {
  const t = useTranslations('employees.account');
  const me = useTenantMe();
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const [userId, setUserId] = useState('');
  const users = useQuery({
    queryKey: tenantKeys.users({ limit: 100 }),
    queryFn: () => iamApi.users({ limit: 100 }),
    enabled: employee.access.manage && !employee.user,
  });
  const link = (value: string | null) =>
    employeeApi
      .update(employee.id, { userId: value })
      .then((e) => {
        apply(e);
        toast.success(value ? t('linked') : t('unlinked'));
        setUserId('');
      })
      .catch((e: unknown) => toast.error(errorMessage(e)));
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs">{t('intro')}</p>
        {employee.user ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-foreground">
              {employee.user.displayName}{' '}
              <span className="text-xs text-muted-foreground">({employee.user.email})</span>
            </p>
            {employee.access.manage && (
              <Button variant="outline" size="sm" onClick={() => void link(null)}>
                {t('unlink')}
              </Button>
            )}
          </div>
        ) : employee.access.manage ? (
          <div className="flex flex-wrap items-end gap-2">
            <Field id="link-user" label={t('choose')}>
              <Select
                id="link-user"
                className="w-auto"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
              >
                <option value="">{t('none')}</option>
                {users.data?.data
                  .filter((u) => u.id !== me.id)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} ({u.email})
                    </option>
                  ))}
              </Select>
            </Field>
            <Button size="sm" disabled={!userId} onClick={() => void link(userId)}>
              {t('link')}
            </Button>
          </div>
        ) : (
          <p className="text-sm">{t('none')}</p>
        )}
      </CardContent>
    </Card>
  );
}

function AttributesCard({ employee }: { employee: EmployeeDetail }) {
  const t = useTranslations('builder.form');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const [editing, setEditing] = useState(false);
  const save = useMutation({
    mutationFn: (values: Record<string, unknown>) =>
      employeeApi.update(employee.id, { customAttributes: values }),
    onSuccess: (e) => {
      apply(e);
      setEditing(false);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const attributes = employee.attributes;
  if (!attributes || attributes.fields.length === 0) return null;
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        {employee.access.manage && !editing && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            {tc('edit')}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <AttributesForm
          key={editing ? 'edit' : 'view'}
          fields={attributes.fields}
          layout={effectiveLayout(attributes.fields, attributes.layout, t('defaultSection'))}
          values={attributes.values}
          computed={attributes.computed}
          editing={editing}
          pending={save.isPending}
          onSubmit={(v) => save.mutate(v)}
          onCancel={() => setEditing(false)}
        />
      </CardContent>
    </Card>
  );
}

/** Compétences (module « skill ») : auto-déclaration sur sa propre fiche */
function SkillsSection({ employee }: { employee: EmployeeDetail }) {
  const hasModule = useHasModule();
  const me = useTenantMe();
  if (!hasModule('skill')) return null;
  return <EmployeeSkillsCard employeeId={employee.id} self={employee.user?.id === me.id} />;
}

export function EmployeeDetailPage({ id }: { id: string }) {
  const t = useTranslations('employees');
  const hasModule = useHasModule();
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const employee = useQuery({
    queryKey: employeeKeys.detail(id),
    queryFn: () => employeeApi.detail(id),
    staleTime: 0,
  });
  if (employee.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (employee.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(employee.error)}
      </p>
    );
  const e = employee.data;
  const primary = e.employments[0];
  return (
    <div className="space-y-6">
      <Link
        href="/app/employees"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <div className="flex flex-wrap items-center gap-4">
        <EmployeePhoto employee={e} />
        <div className="flex-1">
          <PageHeader
            title={e.displayName}
            subtitle={
              primary ? `${primary.company.legalName} · ${primary.employeeNumber}` : undefined
            }
            actions={
              hasModule('talent') && (
                <Link
                  href={`/app/talent/employees/${e.id}`}
                  className={buttonVariants({ variant: 'outline' })}
                >
                  {t('talentProfile')}
                </Link>
              )
            }
          />
        </div>
      </div>
      <IdentityCard employee={e} />
      {e.employments.map((m) => (
        <EmploymentCard key={m.id} employee={e} employment={m} />
      ))}
      <HrDocumentsCard employee={e} />
      <EmployeeLeaveCard employee={e} />
      <EmployeePayCard employee={e} />
      <SkillsSection employee={e} />
      {e.access.restricted && <DocumentsCard employee={e} />}
      <AttributesCard employee={e} />
      <AccountCard employee={e} />
    </div>
  );
}
