'use client';

import {
  AMENDMENT_KINDS,
  type ContractDto,
  type EmployeeDetail,
  type EmploymentDto,
  MOVEMENT_KINDS,
  OFFBOARDING_TASKS,
  amendContractSchema,
  createContractSchema,
  createMovementSchema,
  createTerminationSchema,
} from '@ghr/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { FilePlus2, LogOut, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { useTenantMe } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { employeeApi, employeeKeys } from './api';
import { AssignmentFields, assignmentChanges, draftAt } from './assignment-fields';
import { Period, todayIso, useApply } from './detail-shared';

const CONTRACT_TONE = {
  ACTIVE: 'success',
  UPCOMING: 'warning',
  ENDED: 'neutral',
  CANCELLED: 'neutral',
} as const;
const MOVEMENT_TONE = {
  PENDING_APPROVAL: 'warning',
  APPLIED: 'success',
  REJECTED: 'destructive',
  CANCELLED: 'neutral',
  FAILED: 'destructive',
} as const;

type Props = { employee: EmployeeDetail; employment: EmploymentDto };

function SectionTitle({ children, action }: { children: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 pt-5">
      <h4 className="text-xs font-semibold uppercase tracking-wide">{children}</h4>
      {action}
    </div>
  );
}

function Alert({ show, children }: { show: boolean; children: string }) {
  return show ? (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  ) : null;
}

/** Envoi d'une opération qui renvoie le dossier à jour */
function useOperation(employee: EmployeeDetail, success: string, onDone?: () => void) {
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  return useMutation({
    mutationFn: (run: () => Promise<EmployeeDetail>) => run(),
    onSuccess: (e) => {
      apply(e);
      toast.success(success);
      onDone?.();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

// ---------------------------------------------------------------------------
// Contrats (T5-06)
// ---------------------------------------------------------------------------
function useContractTypes() {
  return useQuery({ queryKey: employeeKeys.contractTypes, queryFn: employeeApi.contractTypes });
}

function ContractDialog({
  employee,
  employment,
  renewing,
  onClose,
}: Props & { renewing?: ContractDto; onClose: () => void }) {
  const t = useTranslations('employees.contracts');
  const tc = useTranslations('common');
  const label = useLabel();
  const types = useContractTypes();
  const last = employment.contracts.filter((c) => c.status !== 'CANCELLED').at(-1);
  const [d, setD] = useState({
    contractTypeId: renewing?.type.id ?? '',
    startDate: renewing?.endDate ?? last?.endDate ?? employment.hireDate,
    endDate: '',
    probationEndDate: '',
    reference: '',
  });
  const [invalid, setInvalid] = useState(false);
  const typeId = d.contractTypeId || types.data?.find((x) => x.isActive)?.id || '';
  const type = types.data?.find((x) => x.id === typeId);
  const save = useOperation(employee, renewing ? t('renewed') : t('created'), onClose);
  const submit = () => {
    const common = {
      endDate: type?.isFixedTerm ? d.endDate || null : null,
      probationEndDate: d.probationEndDate || null,
    };
    if (renewing) {
      setInvalid(Boolean(type?.isFixedTerm && !d.endDate));
      if (!type?.isFixedTerm || d.endDate) {
        save.mutate(() =>
          employeeApi.renewContract(renewing.id, { contractTypeId: typeId, ...common }),
        );
      }
      return;
    }
    const body = {
      contractTypeId: typeId,
      startDate: d.startDate,
      ...common,
      ...(d.reference.trim() ? { reference: d.reference.trim() } : {}),
    };
    const parsed = createContractSchema.safeParse(body);
    const ok = parsed.success && (!type?.isFixedTerm || Boolean(d.endDate));
    setInvalid(!ok);
    if (ok && parsed.success) {
      save.mutate(() => employeeApi.createContract(employment.id, parsed.data));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={renewing ? t('renewTitle') : t('createTitle')}
        description={renewing ? t('renewIntro') : t('createIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field id="ct-type" label={t('type')}>
            <Select
              id="ct-type"
              value={typeId}
              onChange={(e) => setD({ ...d, contractTypeId: e.target.value })}
            >
              {types.data
                ?.filter((x) => x.isActive)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {label(x.labels, x.code)}
                  </option>
                ))}
            </Select>
          </Field>
          {!renewing && (
            <>
              <Field id="ct-start" label={t('startDate')}>
                <Input
                  id="ct-start"
                  type="date"
                  value={d.startDate}
                  onChange={(e) => setD({ ...d, startDate: e.target.value })}
                />
              </Field>
              <Field id="ct-ref" label={t('reference')} hint={t('referenceHint')}>
                <Input
                  id="ct-ref"
                  dir="ltr"
                  maxLength={50}
                  value={d.reference}
                  onChange={(e) => setD({ ...d, reference: e.target.value })}
                />
              </Field>
            </>
          )}
          {type?.isFixedTerm && (
            <Field id="ct-end" label={t('endDate')} hint={t('endDateHint')}>
              <Input
                id="ct-end"
                type="date"
                value={d.endDate}
                onChange={(e) => setD({ ...d, endDate: e.target.value })}
              />
            </Field>
          )}
          <Field id="ct-probation" label={t('probationEndDate')} hint={t('probationHint')}>
            <Input
              id="ct-probation"
              type="date"
              value={d.probationEndDate}
              onChange={(e) => setD({ ...d, probationEndDate: e.target.value })}
            />
          </Field>
          {types.data && types.data.every((x) => !x.isActive) && (
            <p className="text-sm sm:col-span-2">{t('noTypes')}</p>
          )}
          <div className="sm:col-span-2">
            <Alert show={invalid}>{t('incomplete')}</Alert>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {tc('cancel')}
              </Button>
              <Button type="submit" disabled={save.isPending || !typeId}>
                {renewing ? t('renew') : t('create')}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AmendDialog({
  employee,
  contract,
  onClose,
}: {
  employee: EmployeeDetail;
  contract: ContractDto;
  onClose: () => void;
}) {
  const t = useTranslations('employees.contracts');
  const tc = useTranslations('common');
  const kinds = AMENDMENT_KINDS.filter((k) => k !== 'EXTENSION' || contract.endDate);
  const [d, setD] = useState({
    kind: kinds[0] as (typeof AMENDMENT_KINDS)[number],
    effectiveDate: todayIso(),
    newEndDate: '',
    newProbationEndDate: '',
    description: '',
  });
  const [invalid, setInvalid] = useState(false);
  const save = useOperation(employee, t('amended'), onClose);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={t('amendTitle', { reference: contract.reference })}
        description={t('amendIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = amendContractSchema.safeParse({
              kind: d.kind,
              effectiveDate: d.effectiveDate,
              description: d.description.trim(),
              ...(d.kind === 'EXTENSION' ? { newEndDate: d.newEndDate } : {}),
              ...(d.kind === 'PROBATION_CHANGE'
                ? { newProbationEndDate: d.newProbationEndDate || null }
                : {}),
            });
            setInvalid(!parsed.success);
            if (parsed.success) {
              save.mutate(() => employeeApi.amendContract(contract.id, parsed.data));
            }
          }}
        >
          <Field id="am-kind" label={t('amendmentKind')}>
            <Select
              id="am-kind"
              value={d.kind}
              onChange={(e) => setD({ ...d, kind: e.target.value as typeof d.kind })}
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {t(`amendmentKinds.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="am-date" label={t('effectiveDate')}>
            <Input
              id="am-date"
              type="date"
              value={d.effectiveDate}
              onChange={(e) => setD({ ...d, effectiveDate: e.target.value })}
            />
          </Field>
          {d.kind === 'EXTENSION' && (
            <Field id="am-end" label={t('newEndDate')} hint={t('endDateHint')}>
              <Input
                id="am-end"
                type="date"
                value={d.newEndDate}
                onChange={(e) => setD({ ...d, newEndDate: e.target.value })}
              />
            </Field>
          )}
          {d.kind === 'PROBATION_CHANGE' && (
            <Field id="am-probation" label={t('newProbationEndDate')} hint={t('noProbationHint')}>
              <Input
                id="am-probation"
                type="date"
                value={d.newProbationEndDate}
                onChange={(e) => setD({ ...d, newProbationEndDate: e.target.value })}
              />
            </Field>
          )}
          <div className="sm:col-span-2">
            <Field id="am-description" label={t('description')}>
              <Textarea
                id="am-description"
                maxLength={1000}
                value={d.description}
                onChange={(e) => setD({ ...d, description: e.target.value })}
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Alert show={invalid}>{t('incomplete')}</Alert>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {tc('cancel')}
              </Button>
              <Button type="submit" disabled={save.isPending}>
                {t('amend')}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ContractsSection({ employee, employment }: Props) {
  const t = useTranslations('employees.contracts');
  const format = useFormatDate();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const [dialog, setDialog] = useState<
    { type: 'create' } | { type: 'amend' | 'renew'; contract: ContractDto } | null
  >(null);
  const manage = employee.access.manage && employment.status !== 'TERMINATED';
  return (
    <section aria-label={t('title')}>
      <SectionTitle
        action={
          manage && (
            <Button variant="outline" size="sm" onClick={() => setDialog({ type: 'create' })}>
              <FilePlus2 aria-hidden />
              {t('create')}
            </Button>
          )
        }
      >
        {t('title')}
      </SectionTitle>
      {employment.contracts.length === 0 && <p className="text-sm">{t('empty')}</p>}
      <ol className="space-y-2">
        {[...employment.contracts].reverse().map((c) => {
          const open = manage && (c.status === 'ACTIVE' || c.status === 'UPCOMING');
          return (
            <li key={c.id} className="space-y-1 rounded-md border p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex flex-wrap items-center gap-2 text-sm text-foreground">
                  <span className="font-medium">{label(c.type.labels, c.type.code)}</span>
                  <code dir="ltr" className="text-xs">
                    {c.reference}
                  </code>
                  <Badge tone={CONTRACT_TONE[c.status]}>{t(`status.${c.status}`)}</Badge>
                </p>
                {open && (
                  <span className="flex flex-wrap gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDialog({ type: 'amend', contract: c })}
                    >
                      {t('amend')}
                    </Button>
                    {c.endDate && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setDialog({ type: 'renew', contract: c })}
                      >
                        {t('renew')}
                      </Button>
                    )}
                    <ConfirmDialog
                      title={t('cancelTitle', { reference: c.reference })}
                      description={t('cancelIntro')}
                      confirmLabel={t('cancel')}
                      destructive
                      onConfirm={() =>
                        employeeApi
                          .cancelContract(c.id)
                          .then(apply)
                          .catch((e: unknown) => {
                            toast.error(errorMessage(e));
                            throw e;
                          })
                      }
                      trigger={(openConfirm) => (
                        <Button variant="ghost" size="sm" onClick={openConfirm}>
                          {t('cancel')}
                        </Button>
                      )}
                    />
                  </span>
                )}
              </div>
              <p className="text-xs">
                <Period from={c.startDate} to={c.endDate} />
                {c.probationEndDate &&
                  ` · ${t('probationUntil', { date: format.date(c.probationEndDate) })}`}
              </p>
              {c.amendments.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-xs font-medium">
                    {t('amendments', { count: c.amendments.length })}
                  </summary>
                  <ol className="mt-1 space-y-1">
                    {c.amendments.map((a) => (
                      <li key={a.id} className="text-xs">
                        <span className="font-medium text-foreground">
                          {format.date(a.effectiveDate)} — {t(`amendmentKinds.${a.kind}`)}
                        </span>
                        {(a.previousValue || a.newValue) &&
                          ` (${format.date(a.previousValue)} → ${format.date(a.newValue)})`}
                        <span dir="auto" className="block">
                          {a.description}
                        </span>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </li>
          );
        })}
      </ol>
      {dialog?.type === 'create' && (
        <ContractDialog
          employee={employee}
          employment={employment}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'renew' && (
        <ContractDialog
          employee={employee}
          employment={employment}
          renewing={dialog.contract}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'amend' && (
        <AmendDialog
          employee={employee}
          contract={dialog.contract}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Mouvements (T5-07)
// ---------------------------------------------------------------------------
function MovementDialog({ employee, employment, onClose }: Props & { onClose: () => void }) {
  const t = useTranslations('employees.movements');
  const tc = useTranslations('common');
  const [d, setD] = useState({
    kind: 'TRANSFER' as (typeof MOVEMENT_KINDS)[number],
    effectiveDate: todayIso(),
    reason: '',
  });
  const [draft, setDraft] = useState(() => draftAt(employment, todayIso()));
  const [noChange, setNoChange] = useState(false);
  const save = useOperation(employee, t('requested'), onClose);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-3xl"
        title={t('requestTitle')}
        description={t('requestIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = createMovementSchema.safeParse({
              kind: d.kind,
              effectiveDate: d.effectiveDate,
              ...(d.reason.trim() ? { reason: d.reason.trim() } : {}),
              changes: assignmentChanges(draft, draftAt(employment, d.effectiveDate)),
            });
            setNoChange(!parsed.success);
            if (parsed.success) {
              save.mutate(() => employeeApi.requestMovement(employment.id, parsed.data));
            }
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="mv-kind" label={t('kind')}>
              <Select
                id="mv-kind"
                value={d.kind}
                onChange={(e) => setD({ ...d, kind: e.target.value as typeof d.kind })}
              >
                {MOVEMENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kinds.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="mv-date" label={t('effectiveDate')}>
              <Input
                id="mv-date"
                type="date"
                value={d.effectiveDate}
                onChange={(e) => {
                  setD({ ...d, effectiveDate: e.target.value });
                  if (e.target.value) setDraft(draftAt(employment, e.target.value));
                }}
              />
            </Field>
          </div>
          <AssignmentFields
            companyId={employment.company.id}
            date={d.effectiveDate}
            value={draft}
            onChange={setDraft}
            excludeEmploymentId={employment.id}
          />
          <Field id="mv-reason" label={t('reason')}>
            <Textarea
              id="mv-reason"
              maxLength={1000}
              value={d.reason}
              onChange={(e) => setD({ ...d, reason: e.target.value })}
            />
          </Field>
          <Alert show={noChange}>{t('noChange')}</Alert>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {t('submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function MovementsSection({ employee, employment }: Props) {
  const t = useTranslations('employees.movements');
  const ta = useTranslations('employees.assignment');
  const te = useTranslations('errors.orgRules');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const me = useTenantMe();
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const [requesting, setRequesting] = useState(false);
  const canRequest = employee.access.requestMovement && employment.status !== 'TERMINATED';
  if (employment.movements.length === 0 && !canRequest) return null;
  const fieldLabel: Record<string, string> = {
    orgUnitId: ta('orgUnit'),
    establishmentId: ta('establishment'),
    managerEmploymentId: ta('manager'),
    costCenterId: ta('costCenter'),
    jobId: ta('job'),
    fte: ta('fte'),
  };
  return (
    <section aria-label={t('title')}>
      <SectionTitle
        action={
          canRequest && (
            <Button variant="outline" size="sm" onClick={() => setRequesting(true)}>
              <Plus aria-hidden />
              {t('request')}
            </Button>
          )
        }
      >
        {t('title')}
      </SectionTitle>
      {employment.movements.length === 0 && <p className="text-sm">{t('empty')}</p>}
      <ul className="space-y-2">
        {employment.movements.map((m) => (
          <li key={m.id} className="space-y-1 rounded-md border p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex flex-wrap items-center gap-2 text-sm text-foreground">
                <span className="font-medium">{t(`kinds.${m.kind}`)}</span>
                {t('effectiveOn', { date: format.date(m.effectiveDate) })}
                <Badge tone={MOVEMENT_TONE[m.status]}>{t(`status.${m.status}`)}</Badge>
              </p>
              {m.status === 'PENDING_APPROVAL' &&
                (employee.access.manage || m.requestedById === me.id) && (
                  <ConfirmDialog
                    title={t('withdrawTitle')}
                    description={t('withdrawIntro')}
                    confirmLabel={t('withdraw')}
                    destructive
                    onConfirm={() =>
                      employeeApi
                        .cancelMovement(m.id)
                        .then(apply)
                        .catch((e: unknown) => {
                          toast.error(errorMessage(e));
                          throw e;
                        })
                    }
                    trigger={(open) => (
                      <Button variant="ghost" size="sm" onClick={open}>
                        {t('withdraw')}
                      </Button>
                    )}
                  />
                )}
            </div>
            <p className="text-xs">
              {Object.keys(m.changes)
                .map((k) =>
                  k === 'fte'
                    ? `${fieldLabel[k]} ${Math.round(Number(m.changes[k]) * 100)} %`
                    : (fieldLabel[k] ?? k),
                )
                .join(' · ')}
              {' — '}
              {t('requestedBy', {
                name: m.requestedBy ?? tc('none'),
                date: format.dateTime(m.createdAt),
              })}
            </p>
            {m.reason && (
              <p dir="auto" className="text-xs">
                {m.reason}
              </p>
            )}
            {m.status === 'FAILED' && m.failureReason && (
              <p className="text-xs text-destructive">
                {t('failed', {
                  reason: te.has(m.failureReason) ? te(m.failureReason) : m.failureReason,
                })}
              </p>
            )}
          </li>
        ))}
      </ul>
      {requesting && (
        <MovementDialog
          employee={employee}
          employment={employment}
          onClose={() => setRequesting(false)}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Départ (T5-08)
// ---------------------------------------------------------------------------
function TerminationDialog({ employee, employment, onClose }: Props & { onClose: () => void }) {
  const t = useTranslations('employees.termination');
  const tc = useTranslations('common');
  const label = useLabel();
  const reasons = useQuery({
    queryKey: employeeKeys.terminationReasons,
    queryFn: employeeApi.terminationReasons,
  });
  const [d, setD] = useState({
    reasonId: '',
    noticeDate: '',
    lastWorkingDay: todayIso(),
    rehireEligible: true,
    comment: '',
  });
  const [invalid, setInvalid] = useState(false);
  const active = reasons.data?.filter((r) => r.isActive) ?? [];
  const reasonId = d.reasonId || active[0]?.id || '';
  const save = useOperation(employee, t('recorded'), onClose);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={t('createTitle')}
        description={t('createIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = createTerminationSchema.safeParse({
              reasonId,
              noticeDate: d.noticeDate || null,
              lastWorkingDay: d.lastWorkingDay,
              rehireEligible: d.rehireEligible,
              ...(d.comment.trim() ? { comment: d.comment.trim() } : {}),
            });
            setInvalid(!parsed.success);
            if (parsed.success) {
              save.mutate(() => employeeApi.terminate(employment.id, parsed.data));
            }
          }}
        >
          <Field id="tm-reason" label={t('reason')}>
            <Select
              id="tm-reason"
              value={reasonId}
              onChange={(e) => setD({ ...d, reasonId: e.target.value })}
            >
              {active.map((r) => (
                <option key={r.id} value={r.id}>
                  {label(r.labels, r.code)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="tm-notice" label={t('noticeDate')}>
            <Input
              id="tm-notice"
              type="date"
              value={d.noticeDate}
              onChange={(e) => setD({ ...d, noticeDate: e.target.value })}
            />
          </Field>
          <Field id="tm-last" label={t('lastWorkingDay')} hint={t('lastWorkingDayHint')}>
            <Input
              id="tm-last"
              type="date"
              value={d.lastWorkingDay}
              onChange={(e) => setD({ ...d, lastWorkingDay: e.target.value })}
            />
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input
              type="checkbox"
              checked={d.rehireEligible}
              onChange={(e) => setD({ ...d, rehireEligible: e.target.checked })}
            />
            {t('rehireEligible')}
          </label>
          <div className="sm:col-span-2">
            <Field id="tm-comment" label={t('comment')}>
              <Textarea
                id="tm-comment"
                maxLength={1000}
                value={d.comment}
                onChange={(e) => setD({ ...d, comment: e.target.value })}
              />
            </Field>
          </div>
          <p className="text-xs sm:col-span-2">{t('effects')}</p>
          {reasons.data && active.length === 0 && (
            <p className="text-sm sm:col-span-2">{t('noReasons')}</p>
          )}
          <div className="sm:col-span-2">
            <Alert show={invalid}>{t('incomplete')}</Alert>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {tc('cancel')}
              </Button>
              <Button type="submit" disabled={save.isPending || !reasonId}>
                {t('submit')}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TerminationSection({ employee, employment }: Props) {
  const t = useTranslations('employees.termination');
  const format = useFormatDate();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const [creating, setCreating] = useState(false);
  const task = useOperation(employee, t('taskSaved'));
  const term = employment.termination;
  const manage = employee.access.manage;
  if (!term) {
    if (!manage || employment.status === 'TERMINATED') return null;
    return (
      <section aria-label={t('title')}>
        <SectionTitle
          action={
            <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
              <LogOut aria-hidden className="rtl:rotate-180" />
              {t('create')}
            </Button>
          }
        >
          {t('title')}
        </SectionTitle>
        <p className="text-sm">{t('none')}</p>
        {creating && (
          <TerminationDialog
            employee={employee}
            employment={employment}
            onClose={() => setCreating(false)}
          />
        )}
      </section>
    );
  }
  const future = term.terminationDate > todayIso();
  return (
    <section aria-label={t('title')}>
      <SectionTitle
        action={
          manage &&
          future && (
            <ConfirmDialog
              title={t('cancelTitle')}
              description={t('cancelIntro')}
              confirmLabel={t('cancel')}
              destructive
              onConfirm={() =>
                employeeApi
                  .cancelTermination(term.id)
                  .then(apply)
                  .catch((e: unknown) => {
                    toast.error(errorMessage(e));
                    throw e;
                  })
              }
              trigger={(open) => (
                <Button variant="outline" size="sm" onClick={open}>
                  {t('cancel')}
                </Button>
              )}
            />
          )
        }
      >
        {t('title')}
      </SectionTitle>
      <div className="space-y-2 rounded-md border border-warning/40 bg-warning-soft/40 p-2">
        <p className="flex flex-wrap items-center gap-2 text-sm text-foreground">
          <span className="font-medium">{label(term.reason.labels, term.reason.code)}</span>
          <Badge tone={term.status === 'COMPLETED' ? 'neutral' : 'warning'}>
            {t(`status.${term.status}`)}
          </Badge>
        </p>
        <p className="text-xs">
          {[
            t('lastDay', { date: format.date(term.lastWorkingDay) }),
            t('leavesOn', { date: format.date(term.terminationDate) }),
            term.noticeDate ? t('notifiedOn', { date: format.date(term.noticeDate) }) : null,
            term.rehireEligible ? t('rehireYes') : t('rehireNo'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <p className="text-xs">
          {term.accessDisabledAt
            ? t('accessDisabled', { date: format.dateTime(term.accessDisabledAt) })
            : t('accessWillBeDisabled', { date: format.date(term.terminationDate) })}
        </p>
        {term.comment && (
          <p dir="auto" className="text-xs">
            {term.comment}
          </p>
        )}
        <fieldset className="space-y-1">
          <legend className="text-xs font-semibold">{t('checklist')}</legend>
          {OFFBOARDING_TASKS.map((code) => {
            const state = term.tasks.find((x) => x.code === code);
            return (
              <label key={code} className="flex flex-wrap items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!manage || task.isPending}
                  checked={Boolean(state?.doneAt)}
                  onChange={(e) => {
                    // Valeur lue MAINTENANT : React rétablit l'état contrôlé avant l'envoi
                    const done = e.target.checked;
                    task.mutate(() => employeeApi.setOffboardingTask(term.id, code, done));
                  }}
                />
                {t(`tasks.${code}`)}
                {state?.doneAt && (
                  <span className="text-xs text-muted-foreground">
                    {t('doneBy', {
                      name: state.doneBy ?? '—',
                      date: format.dateTime(state.doneAt),
                    })}
                  </span>
                )}
              </label>
            );
          })}
        </fieldset>
      </div>
    </section>
  );
}
