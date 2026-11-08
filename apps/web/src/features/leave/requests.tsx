'use client';

import type { LeaveBalance, LeaveRequestDto, LeaveRequestInput } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { leaveApi, leaveKeys, todayIso } from './api';

export const STATUS_TONE = {
  PENDING_APPROVAL: 'warning',
  APPROVED: 'success',
  REJECTED: 'destructive',
  CANCELLED: 'neutral',
} as const;

const refreshAll = (queryClient: ReturnType<typeof useQueryClient>) =>
  queryClient.invalidateQueries({ queryKey: ['tenant', 'leave'] });

/** « du lundi 4 mai (après-midi) au mardi 5 mai (matin) » */
export function usePeriod() {
  const t = useTranslations('leave');
  const format = useFormatDate();
  return (r: Pick<LeaveRequestDto, 'startDate' | 'startAfternoon' | 'endDate' | 'endMorning'>) => {
    const start = `${format.date(r.startDate)}${r.startAfternoon ? ` (${t('afternoon')})` : ''}`;
    const end = `${format.date(r.endDate)}${r.endMorning ? ` (${t('morning')})` : ''}`;
    return r.startDate === r.endDate && !r.startAfternoon && !r.endMorning
      ? format.date(r.startDate)
      : t('fromTo', { from: start, to: end });
  };
}

export interface EmploymentChoice {
  id: string;
  label: string;
}

/**
 * Nouvelle demande (ou saisie RH) : la durée et le solde après la demande sont calculés par
 * le serveur à chaque modification (aperçu), jamais par le navigateur.
 */
export function RequestDialog({
  employments,
  onClose,
}: {
  employments: EmploymentChoice[];
  onClose: () => void;
}) {
  const t = useTranslations('leave');
  const tc = useTranslations('common');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const types = useQuery({ queryKey: leaveKeys.types, queryFn: leaveApi.types });
  const active = types.data?.filter((x) => x.isActive) ?? [];
  const [d, setD] = useState({
    employmentId: employments[0]?.id ?? '',
    leaveTypeId: '',
    startDate: todayIso(),
    startAfternoon: false,
    endDate: todayIso(),
    endMorning: false,
    reason: '',
  });
  const type = active.find((x) => x.id === d.leaveTypeId) ?? active[0];
  const input: LeaveRequestInput | null =
    d.employmentId && type && d.startDate && d.endDate && d.endDate >= d.startDate
      ? {
          employmentId: d.employmentId,
          leaveTypeId: type.id,
          startDate: d.startDate,
          endDate: d.endDate,
          startAfternoon: type.allowHalfDays && d.startAfternoon,
          endMorning: type.allowHalfDays && d.endMorning,
          ...(d.reason.trim() ? { reason: d.reason.trim() } : {}),
        }
      : null;
  const preview = useQuery({
    queryKey: leaveKeys.preview(input ?? {}),
    queryFn: () => leaveApi.preview(input!),
    enabled: input !== null,
    retry: false,
  });
  const create = useMutation({
    mutationFn: () => leaveApi.create(input!),
    onSuccess: (r) => {
      toast.success(r.directEntry ? t('recorded') : t('submitted'));
      void refreshAll(queryClient);
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const excluded = preview.data?.days.filter((x) => x.excluded) ?? [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={t('newTitle')}
        description={t('newIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (input) create.mutate();
          }}
        >
          {employments.length > 1 && (
            <div className="sm:col-span-2">
              <Field id="lv-employment" label={t('employment')}>
                <Select
                  id="lv-employment"
                  value={d.employmentId}
                  onChange={(e) => setD({ ...d, employmentId: e.target.value })}
                >
                  {employments.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}
          <div className="sm:col-span-2">
            <Field id="lv-type" label={t('type')}>
              <Select
                id="lv-type"
                value={type?.id ?? ''}
                onChange={(e) => setD({ ...d, leaveTypeId: e.target.value })}
              >
                {active.map((x) => (
                  <option key={x.id} value={x.id}>
                    {label(x.labels, x.code)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field id="lv-start" label={t('startDate')}>
            <Input
              id="lv-start"
              type="date"
              value={d.startDate}
              onChange={(e) =>
                setD({
                  ...d,
                  startDate: e.target.value,
                  endDate: d.endDate < e.target.value ? e.target.value : d.endDate,
                })
              }
            />
          </Field>
          <Field id="lv-end" label={t('endDate')}>
            <Input
              id="lv-end"
              type="date"
              min={d.startDate}
              value={d.endDate}
              onChange={(e) => setD({ ...d, endDate: e.target.value })}
            />
          </Field>
          {type?.allowHalfDays && (
            <>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={d.startAfternoon}
                  onChange={(e) => setD({ ...d, startAfternoon: e.target.checked })}
                />
                {t('startAfternoon')}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={d.endMorning}
                  onChange={(e) => setD({ ...d, endMorning: e.target.checked })}
                />
                {t('endMorning')}
              </label>
            </>
          )}
          <div className="sm:col-span-2">
            <Field id="lv-reason" label={t('reason')}>
              <Textarea
                id="lv-reason"
                maxLength={1000}
                value={d.reason}
                onChange={(e) => setD({ ...d, reason: e.target.value })}
              />
            </Field>
          </div>
          <div
            role="status"
            aria-live="polite"
            className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2"
          >
            {preview.isFetching && <p>{t('computing')}</p>}
            {preview.error && <p className="text-destructive">{errorMessage(preview.error)}</p>}
            {preview.data && !preview.isFetching && (
              <>
                <p className="font-medium text-foreground">
                  {t('quantity', { count: preview.data.quantity })}
                </p>
                {excluded.length > 0 && (
                  <p className="text-xs">
                    {t('excludedDays', {
                      list: excluded
                        .map((x) => `${format.date(x.date)} (${t(`excluded.${x.excluded}`)})`)
                        .join(', '),
                    })}
                  </p>
                )}
                {preview.data.balance && (
                  <p className="text-xs">
                    {t('balanceAfter', {
                      available: preview.data.balance.available,
                      after: preview.data.balance.afterRequest,
                    })}
                  </p>
                )}
              </>
            )}
          </div>
          <div className="sm:col-span-2">
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {tc('cancel')}
              </Button>
              <Button type="submit" disabled={!input || !preview.data || create.isPending}>
                {t('submit')}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Liste de demandes (les miennes ou celles de l'équipe) avec les actions permises */
/** Demande d'annulation d'une absence validée (motif obligatoire, circuit de validation) */
function CancellationRequestDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('leave');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const send = useMutation({
    mutationFn: () => leaveApi.requestCancellation(id, reason.trim()),
    onSuccess: () => {
      toast.success(t('cancellationSent'));
      void refreshAll(queryClient);
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('cancellationTitle')}
        description={t('cancellationIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) send.mutate();
          }}
        >
          <Field id="lv-cancel-reason" label={t('cancellationReason')}>
            <Textarea
              id="lv-cancel-reason"
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={!reason.trim() || send.isPending}>
              {t('cancellationSubmit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Dépôt du justificatif (PDF, JPEG, PNG) : contrôlé par le serveur (type réel, antivirus) */
function AttachDocumentButton({ id }: { id: string }) {
  const t = useTranslations('leave');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const upload = useMutation({
    mutationFn: (file: File) => leaveApi.attachDocument(id, file),
    onSuccess: () => {
      toast.success(t('documentAttached'));
      void refreshAll(queryClient);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const inputId = `lv-doc-${id}`;
  return (
    <>
      <input
        id={inputId}
        type="file"
        className="sr-only"
        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
        disabled={upload.isPending}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) upload.mutate(file);
        }}
      />
      <label htmlFor={inputId} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
        {upload.isPending ? t('documentUploading') : t('attachDocument')}
      </label>
    </>
  );
}

export function RequestsList({
  view,
  employeeId,
  title,
}: {
  view: 'mine' | 'team';
  /** Demandes d'un seul collaborateur (fiche collaborateur) */
  employeeId?: string;
  title?: string;
}) {
  const t = useTranslations('leave');
  const label = useLabel();
  const period = usePeriod();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [cancelling, setCancelling] = useState<string | null>(null);
  const list = useQuery({
    queryKey: leaveKeys.requests(view, status, employeeId),
    queryFn: () => leaveApi.requests(view, status, employeeId),
  });
  const heading = title ?? (view === 'mine' ? t('myRequests') : t('teamRequests'));
  const filterId = `lv-status-${view}-${employeeId ?? 'all'}`;
  const act = (run: () => Promise<unknown>, done: string) =>
    run()
      .then(() => {
        toast.success(done);
        void refreshAll(queryClient);
      })
      .catch((e: unknown) => {
        toast.error(errorMessage(e));
        throw e;
      });
  return (
    <section aria-label={heading} className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide">{heading}</h2>
        <Field id={filterId} label={t('statusFilter')}>
          <Select
            id={filterId}
            className="w-auto"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">{t('allStatuses')}</option>
            {Object.keys(STATUS_TONE).map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {list.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      {list.data?.data.length === 0 && <p className="text-sm">{t('noRequests')}</p>}
      <ul className="divide-y rounded-lg border bg-card">
        {list.data?.data.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <span className="space-y-0.5">
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                {view === 'team' && !employeeId && <span>{r.employee.displayName}</span>}
                <span>{label(r.type.labels, r.type.code)}</span>
                <Badge tone={STATUS_TONE[r.status]}>{t(`status.${r.status}`)}</Badge>
                {r.directEntry && <Badge>{t('direct')}</Badge>}
                {r.documentRequired && !r.hasDocument && r.status !== 'CANCELLED' && (
                  <Badge tone="warning">{t('documentMissing')}</Badge>
                )}
                {r.hasDocument && <Badge tone="success">{t('documentProvided')}</Badge>}
                {r.cancellation && <Badge tone="warning">{t('cancellationPending')}</Badge>}
              </span>
              <span className="block text-xs">
                {period(r)} · {t('quantity', { count: r.quantity })}
                {r.reason ? ` · ${r.reason}` : ''}
              </span>
            </span>
            <span className="flex flex-wrap gap-2">
              {r.can.attachDocument && <AttachDocumentButton id={r.id} />}
              {r.can.requestCancellation && (
                <Button variant="outline" size="sm" onClick={() => setCancelling(r.id)}>
                  {t('requestCancellation')}
                </Button>
              )}
              {r.can.withdraw && (
                <ConfirmDialog
                  title={t('withdrawTitle')}
                  description={t('withdrawIntro')}
                  confirmLabel={t('withdraw')}
                  destructive
                  onConfirm={() => act(() => leaveApi.withdraw(r.id), t('withdrawn'))}
                  trigger={(open) => (
                    <Button variant="outline" size="sm" onClick={open}>
                      {t('withdraw')}
                    </Button>
                  )}
                />
              )}
              {r.can.cancel && (
                <ConfirmDialog
                  title={t('cancelTitle')}
                  description={t('cancelIntro')}
                  confirmLabel={t('cancel')}
                  destructive
                  onConfirm={() => act(() => leaveApi.cancel(r.id), t('cancelled'))}
                  trigger={(open) => (
                    <Button variant="outline" size="sm" onClick={open}>
                      {t('cancel')}
                    </Button>
                  )}
                />
              )}
            </span>
          </li>
        ))}
      </ul>
      {cancelling && (
        <CancellationRequestDialog id={cancelling} onClose={() => setCancelling(null)} />
      )}
    </section>
  );
}

/** Soldes : disponible, en attente, détail des écritures du grand livre */
export function BalancesList({ balances }: { balances: LeaveBalance[] }) {
  const t = useTranslations('leave');
  const label = useLabel();
  const format = useFormatDate();
  if (balances.length === 0) return <p className="text-sm">{t('noBalances')}</p>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {balances.map((b) => (
        <li key={b.id} className="space-y-2 rounded-lg border bg-card p-4">
          <p className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-medium text-foreground">{label(b.type.labels, b.type.code)}</span>
            <span className="text-xs">{t('periodYear', { year: b.periodStart.slice(0, 4) })}</span>
          </p>
          <p className="text-2xl font-semibold text-foreground">
            {t('available', { count: b.available })}
          </p>
          <p className="text-xs">
            {t('balanceDetail', { balance: b.balance, pending: b.pending })}
          </p>
          {b.entries.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs font-medium">
                {t('entries', { count: b.entries.length })}
              </summary>
              <ol className="mt-1 space-y-0.5 text-xs">
                {b.entries.map((e) => (
                  <li key={e.id}>
                    {format.date(e.effectiveDate)} · {t(`entryType.${e.entryType}`)} ·{' '}
                    <span dir="ltr">{e.quantity > 0 ? `+${e.quantity}` : e.quantity}</span>
                    {e.comment ? ` · ${e.comment}` : ''}
                    {e.automatic ? ` · ${t('automatic')}` : e.createdBy ? ` · ${e.createdBy}` : ''}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
