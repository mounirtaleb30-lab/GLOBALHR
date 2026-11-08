'use client';

import {
  type EmployeeSummary,
  GENDERS,
  MARITAL_STATUSES,
  hireEmployeeSchema,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { CalendarClock, Plus, Search, Settings2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { useCan } from '@/features/tenant/session';
import { Link, useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { useCursorPagination } from '@/lib/use-cursor-pagination';
import { employeeApi, employeeKeys } from './api';
import { AssignmentFields, emptyAssignment } from './assignment-fields';

const todayIso = () => new Date().toISOString().slice(0, 10);
const orNull = (v: string) => (v.trim() ? v.trim() : null);

export const EMPLOYMENT_TONE = {
  ACTIVE: 'success',
  PRE_HIRE: 'warning',
  TERMINATED: 'neutral',
} as const;

/** Embauche : identité, emploi dans une société (matricule automatique), affectation */
function HireDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('employees');
  const tc = useTranslations('common');
  const te = useTranslations('employees.enums');
  const can = useCan();
  const label = useLabel();
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const sensitive = can('employee.record:read_sensitive');
  const companies = useQuery({
    queryKey: tenantKeys.companies({ limit: 100 }),
    queryFn: () => iamApi.companies({ limit: 100 }),
  });
  const [d, setD] = useState({
    firstName: '',
    lastName: '',
    preferredName: '',
    companyId: '',
    hireDate: todayIso(),
    birthDate: '',
    gender: '',
    maritalStatus: '',
    personalEmail: '',
    personalPhone: '',
  });
  const [assignment, setAssignment] = useState(emptyAssignment());
  const [contract, setContract] = useState({ typeId: '', endDate: '', probationEndDate: '' });
  const contractTypes = useQuery({
    queryKey: employeeKeys.contractTypes,
    queryFn: employeeApi.contractTypes,
  });
  const contractType = contractTypes.data?.find((x) => x.id === contract.typeId);
  const [invalid, setInvalid] = useState(false);
  const companyId = d.companyId || companies.data?.data[0]?.id || '';
  const hire = useMutation({
    mutationFn: (body: Parameters<typeof employeeApi.hire>[0]) => employeeApi.hire(body),
    onSuccess: (e) => {
      toast.success(t('hired', { number: e.employments[0]?.employeeNumber ?? '' }));
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'employees'] });
      onClose();
      router.push(`/app/employees/${e.id}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const submit = () => {
    const body = {
      firstName: d.firstName.trim(),
      lastName: d.lastName.trim(),
      preferredName: orNull(d.preferredName),
      companyId,
      hireDate: d.hireDate,
      ...(sensitive
        ? {
            birthDate: d.birthDate || null,
            gender: (d.gender || null) as never,
            maritalStatus: (d.maritalStatus || null) as never,
            personalEmail: orNull(d.personalEmail),
            personalPhone: orNull(d.personalPhone),
          }
        : {}),
      assignment: {
        orgUnitId: assignment.orgUnitId || null,
        establishmentId: assignment.establishmentId || null,
        managerEmploymentId: assignment.managerEmploymentId || null,
        costCenterId: assignment.costCenterId || null,
        jobId: assignment.jobId || null,
        fte: Number(assignment.fte),
      },
      ...(contractType
        ? {
            contract: {
              contractTypeId: contractType.id,
              endDate: contractType.isFixedTerm ? contract.endDate || null : null,
              probationEndDate: contract.probationEndDate || null,
            },
          }
        : {}),
    };
    const parsed = hireEmployeeSchema.safeParse(body);
    const contractOk = !contractType?.isFixedTerm || Boolean(contract.endDate);
    setInvalid(!parsed.success || !contractOk);
    if (!contractOk) return;
    if (parsed.success) hire.mutate(parsed.data);
  };
  const text = (k: keyof typeof d, labelKey: string, extra: object = {}) => (
    <Field id={`hire-${k}`} label={t(labelKey)}>
      <Input
        id={`hire-${k}`}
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
        title={t('hireTitle')}
        description={t('hireIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <fieldset className="grid gap-3 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold">{t('identity')}</legend>
            {text('firstName', 'fields.firstName', { maxLength: 100 })}
            {text('lastName', 'fields.lastName', { maxLength: 100 })}
            {text('preferredName', 'fields.preferredName', { maxLength: 100 })}
          </fieldset>
          {sensitive ? (
            <fieldset className="grid gap-3 sm:grid-cols-3">
              <legend className="mb-2 text-sm font-semibold">{t('confidential')}</legend>
              {text('birthDate', 'fields.birthDate', { type: 'date' })}
              <Field id="hire-gender" label={t('fields.gender')}>
                <Select
                  id="hire-gender"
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
              <Field id="hire-marital" label={t('fields.maritalStatus')}>
                <Select
                  id="hire-marital"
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
              {text('personalEmail', 'fields.personalEmail', { type: 'email', dir: 'ltr' })}
              {text('personalPhone', 'fields.personalPhone', { dir: 'ltr' })}
            </fieldset>
          ) : (
            <p className="text-xs text-muted-foreground">{t('confidentialHidden')}</p>
          )}
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">{t('employment')}</legend>
            <Field id="hire-company" label={t('fields.company')}>
              <Select
                id="hire-company"
                value={companyId}
                onChange={(e) => setD({ ...d, companyId: e.target.value })}
              >
                {companies.data?.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.legalName} ({c.code})
                  </option>
                ))}
              </Select>
            </Field>
            {text('hireDate', 'fields.hireDate', { type: 'date' })}
          </fieldset>
          <AssignmentFields
            companyId={companyId}
            date={d.hireDate}
            value={assignment}
            onChange={setAssignment}
          />
          <fieldset className="grid gap-3 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold">{t('contracts.title')}</legend>
            <Field id="hire-contract-type" label={t('contracts.type')}>
              <Select
                id="hire-contract-type"
                value={contract.typeId}
                onChange={(e) => setContract({ ...contract, typeId: e.target.value })}
              >
                <option value="">{t('contracts.later')}</option>
                {contractTypes.data
                  ?.filter((x) => x.isActive)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {label(x.labels, x.code)}
                    </option>
                  ))}
              </Select>
            </Field>
            {contractType?.isFixedTerm && (
              <Field
                id="hire-contract-end"
                label={t('contracts.endDate')}
                hint={t('contracts.endDateHint')}
              >
                <Input
                  id="hire-contract-end"
                  type="date"
                  value={contract.endDate}
                  onChange={(e) => setContract({ ...contract, endDate: e.target.value })}
                />
              </Field>
            )}
            {contractType && (
              <Field id="hire-contract-probation" label={t('contracts.probationEndDate')}>
                <Input
                  id="hire-contract-probation"
                  type="date"
                  value={contract.probationEndDate}
                  onChange={(e) => setContract({ ...contract, probationEndDate: e.target.value })}
                />
              </Field>
            )}
          </fieldset>
          <p className="text-xs text-muted-foreground">{t('numberHint')}</p>
          {invalid && (
            <p role="alert" className="text-sm text-destructive">
              {t('incomplete')}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={hire.isPending || !companyId}>
              {t('hire')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Échéances des 60 prochains jours : fins de contrat à durée déterminée, fins d'essai */
function DeadlinesCard() {
  const t = useTranslations('employees.deadlines');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const days = 60;
  const deadlines = useQuery({
    queryKey: employeeKeys.deadlines(days),
    queryFn: () => employeeApi.deadlines(days),
  });
  if (deadlines.isPending) return null;
  return (
    <Card role="region" aria-label={t('title', { days })}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarClock aria-hidden className="size-4" />
          {t('title', { days })}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {deadlines.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(deadlines.error)}
          </p>
        ) : deadlines.data.length === 0 ? (
          <p className="text-sm">{t('empty')}</p>
        ) : (
          <ul className="divide-y">
            {deadlines.data.map((d) => (
              <li
                key={`${d.refId}-${d.kind}`}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <Link
                  href={`/app/employees/${d.employee.id}`}
                  className="text-sm font-medium hover:underline"
                >
                  {d.employee.displayName}
                </Link>
                <span className="flex flex-wrap items-center gap-2 text-xs">
                  {[label(d.labels), d.companyCode].filter(Boolean).join(' · ')}
                  <Badge tone={d.kind === 'PROBATION_END' ? 'neutral' : 'warning'}>
                    {t(d.kind, { date: format.date(d.date) })}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function EmployeesPage() {
  const t = useTranslations('employees');
  const tc = useTranslations('common');
  const ts = useTranslations('employees.enums.status');
  const can = useCan();
  const label = useLabel();
  const format = useFormatDate();
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const [hiring, setHiring] = useState(false);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const pagination = useCursorPagination(`${q}|${status}`);
  const params = { q: q || undefined, status: status || undefined, cursor: pagination.cursor };
  const list = useQuery({
    queryKey: ['tenant', 'employees', 'list', params],
    queryFn: () => employeeApi.list(params),
  });
  const columns = useMemo<ColumnDef<EmployeeSummary, unknown>[]>(
    () => [
      {
        header: t('columns.name'),
        cell: ({ row }) => <span className="font-medium">{row.original.displayName}</span>,
      },
      {
        header: t('columns.number'),
        cell: ({ row }) =>
          row.original.employment ? (
            <code dir="ltr" className="font-mono text-xs">
              {row.original.employment.companyCode} · {row.original.employment.employeeNumber}
            </code>
          ) : (
            tc('none')
          ),
      },
      {
        header: t('columns.unit'),
        cell: ({ row }) =>
          row.original.orgUnit
            ? label(row.original.orgUnit.labels, row.original.orgUnit.code)
            : tc('none'),
      },
      {
        header: t('columns.job'),
        cell: ({ row }) =>
          row.original.job ? label(row.original.job.labels, row.original.job.code) : tc('none'),
      },
      {
        header: t('columns.manager'),
        cell: ({ row }) => row.original.manager?.displayName ?? tc('none'),
      },
      {
        header: t('columns.status'),
        cell: ({ row }) =>
          row.original.employment ? (
            <span className="space-y-0.5">
              <Badge tone={EMPLOYMENT_TONE[row.original.employment.status]}>
                {ts(row.original.employment.status)}
              </Badge>
              <span className="block text-xs text-muted-foreground">
                {format.date(row.original.employment.hireDate)}
              </span>
            </span>
          ) : null,
      },
    ],
    [t, tc, ts, label, format],
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <>
            <Link href="/app/employees/settings" className={buttonVariants({ variant: 'outline' })}>
              <Settings2 aria-hidden />
              {t('settings')}
            </Link>
            {can('employee.record:manage') && (
              <Button onClick={() => setHiring(true)}>
                <Plus aria-hidden />
                {t('hire')}
              </Button>
            )}
          </>
        }
      />
      <DeadlinesCard />
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(search.trim());
        }}
      >
        <Field id="emp-search" label={t('search')}>
          <Input
            id="emp-search"
            className="w-64"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('searchPlaceholder')}
          />
        </Field>
        <Field id="emp-status" label={t('columns.status')}>
          <Select
            id="emp-status"
            className="w-auto"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">{tc('all')}</option>
            {(['ACTIVE', 'PRE_HIRE', 'TERMINATED'] as const).map((s) => (
              <option key={s} value={s}>
                {ts(s)}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="outline">
          <Search aria-hidden />
          {tc('search')}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">{t('scopeNotice')}</p>
      {list.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      <DataTable
        caption={t('title')}
        columns={columns}
        data={list.data?.data ?? []}
        loading={list.isPending}
        loadingLabel={tc('loading')}
        emptyLabel={t('empty')}
        onRowClick={(e) => router.push(`/app/employees/${e.id}`)}
        pagination={{
          hasPrevious: pagination.hasPrevious,
          hasNext: Boolean(list.data?.page.nextCursor),
          onPrevious: pagination.previous,
          onNext: () => list.data?.page.nextCursor && pagination.next(list.data.page.nextCursor),
          labels: { previous: tc('previous'), next: tc('next') },
        }}
      />
      {hiring && <HireDialog onClose={() => setHiring(false)} />}
    </div>
  );
}
