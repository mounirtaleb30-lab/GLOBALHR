'use client';

import type {
  DetectRetrosResult,
  PayrollCorrection,
  PayrollPeriod,
  PayrollReopening,
  PayrollRetro,
  PayrollSettings,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown, History, RotateCcw, Search, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { api, apiBlob } from '@/lib/api-client';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';
import { usePayrollFormat } from './format';

const P = '/api/v1/payroll';
const keys = {
  all: ['tenant', 'payroll', 'corrections'] as const,
  retros: (id: string) => ['tenant', 'payroll', 'corrections', 'retros', id] as const,
  corrections: (q: object) => ['tenant', 'payroll', 'corrections', 'list', q] as const,
  reopenings: (q: object) => ['tenant', 'payroll', 'corrections', 'reopenings', q] as const,
  settings: ['tenant', 'payroll', 'corrections', 'settings'] as const,
};
const post = <T,>(path: string, body?: object) =>
  api<T>(path, { method: 'POST', ...(body ? { body } : {}) });
const qs = (q: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]);
  return s.toString() ? `?${s}` : '';
};
const TONE = {
  DETECTED: 'warning',
  INCLUDED: 'brand',
  EXCLUDED: 'neutral',
  POSTED: 'success',
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'destructive',
  SETTLED: 'success',
} as const;

function useRefresh(periodId?: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: keys.all });
    if (periodId)
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'payroll', 'period', periodId] });
    void queryClient.invalidateQueries({ queryKey: payrollKeys.periods });
  };
}

/** Motif obligatoire (refus, mise à l'écart) */
function ReasonDialog({
  title,
  label,
  confirm,
  minLength = 1,
  onConfirm,
  onClose,
}: {
  title: string;
  label: string;
  confirm: string;
  minLength?: number;
  onConfirm: (reason: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const tc = useTranslations('common');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} closeLabel={tc('close')}>
        <Field id="reason-text" label={label}>
          <Textarea
            id="reason-text"
            rows={3}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={busy || reason.trim().length < minLength}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm(reason.trim());
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---- Rappels de la période ouverte ------------------------------------------------------------
export function RetrosCard({ period }: { period: PayrollPeriod }) {
  const t = useTranslations('payroll.corrections');
  const can = useCan();
  const label = useLabel();
  const { amount } = usePayrollFormat();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh(period.id);
  const queryClient = useQueryClient();
  const manage = can('payroll.period:manage') && period.status === 'OPEN';
  const retros = useQuery({
    queryKey: keys.retros(period.id),
    queryFn: () => api<PayrollRetro[]>(`${P}/periods/${period.id}/retros`),
    enabled: manage,
  });
  const [excluding, setExcluding] = useState<PayrollRetro | null>(null);
  const detect = useMutation({
    mutationFn: () => post<DetectRetrosResult>(`${P}/periods/${period.id}/retros/detect`),
    onSuccess: (r) => {
      queryClient.setQueryData(keys.retros(period.id), r.retros);
      refresh();
      toast.success(t('detected', { examined: r.examined, detected: r.detected }));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const decide = (retro: PayrollRetro, include: boolean, comment?: string) =>
    post<PayrollRetro[]>(`${P}/retros/${retro.id}/decide`, { include, comment: comment ?? null })
      .then(() => {
        refresh();
        toast.success(t('saved'));
      })
      .catch((e: unknown) => {
        toast.error(errorMessage(e));
        throw e;
      });
  if (!manage) return null;
  const rows = retros.data ?? [];
  const pending = rows.filter((r) => r.status === 'DETECTED').length;
  return (
    <Card role="region" aria-label={t('retrosTitle')}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <History aria-hidden className="size-4 text-link" />
          {t('retrosTitle')}
        </CardTitle>
        <Button
          size="sm"
          variant="outline"
          disabled={detect.isPending}
          onClick={() => detect.mutate()}
        >
          <Search aria-hidden />
          {t('detect')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">{t('retrosIntro')}</p>
        {pending > 0 && (
          <p role="status" className="text-warning">
            {t('pending', { count: pending })}
          </p>
        )}
        {retros.data && rows.length === 0 && (
          <p className="text-muted-foreground">{t('noRetro')}</p>
        )}
        <ul className="divide-y rounded-xl border">
          {rows.map((r) => (
            <li key={r.id} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span>
                  <span className="block font-medium">{r.person.displayName}</span>
                  <span className="block text-xs text-muted-foreground">
                    {t('origin', { month: r.origin })} ·{' '}
                    {r.changes.map((c) => t(`change.${c}`)).join(', ')}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={TONE[r.status]}>{t(`retroStatus.${r.status}`)}</Badge>
                  {r.status !== 'INCLUDED' && !r.error && (
                    <Button size="sm" onClick={() => void decide(r, true).catch(() => undefined)}>
                      {t('include')}
                    </Button>
                  )}
                  {r.status !== 'EXCLUDED' && (
                    <Button size="sm" variant="ghost" onClick={() => setExcluding(r)}>
                      {t('exclude')}
                    </Button>
                  )}
                </span>
              </div>
              {r.error && (
                <p className="text-xs text-destructive">{t('failed', { code: r.error })}</p>
              )}
              {r.delta && (
                <p className="text-xs tabular-nums">
                  {t('deltaSummary', {
                    gross: amount(r.delta.gross, period.currency),
                    net: amount(r.delta.net, period.currency),
                  })}
                </p>
              )}
              {r.lines && r.lines.length > 0 && (
                <ul className="grid gap-x-4 text-xs text-muted-foreground sm:grid-cols-2">
                  {r.lines.map((l) => (
                    <li key={l.code} className="flex justify-between gap-2">
                      <span className="truncate">{label(l.label)}</span>
                      <span className="tabular-nums">{amount(l.employee)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {r.comment && <p className="text-xs text-muted-foreground">{r.comment}</p>}
            </li>
          ))}
        </ul>
      </CardContent>
      {excluding && (
        <ReasonDialog
          title={t('excludeTitle', { name: excluding.person.displayName })}
          label={t('excludeReason')}
          confirm={t('exclude')}
          onConfirm={(reason) => decide(excluding, false, reason)}
          onClose={() => setExcluding(null)}
        />
      )}
    </Card>
  );
}

// ---- Corrections et réouverture d'une période clôturée ---------------------------------------
function CorrectionRow({ c, currency }: { c: PayrollCorrection; currency?: string }) {
  const t = useTranslations('payroll.corrections');
  const { amount } = usePayrollFormat();
  const { dateTime } = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const [rejecting, setRejecting] = useState(false);
  const decide = (decision: 'APPROVE' | 'REJECT', comment?: string) =>
    post<PayrollCorrection>(`${P}/corrections/${c.id}/decide`, {
      decision,
      comment: comment ?? null,
    })
      .then(() => {
        refresh();
        toast.success(t('saved'));
      })
      .catch((e: unknown) => {
        toast.error(errorMessage(e));
        throw e;
      });
  const download = async () => {
    try {
      const { blob, fileName } = await apiBlob(`${P}/corrections/${c.id}/payslip`);
      saveAs(blob, fileName || `bulletin-rectificatif-${c.origin}.pdf`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <li className="space-y-1 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span>
          <span className="block font-medium">
            {c.person.displayName} · {t(`kind.${c.kind}`)}
          </span>
          <span className="block text-xs text-muted-foreground">
            {t('origin', { month: c.origin })} · {c.requestedBy}, {dateTime(c.requestedAt)}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[c.status]}>{t(`correctionStatus.${c.status}`)}</Badge>
          {c.kind === 'RECTIFY' && (
            <Button size="sm" variant="ghost" onClick={() => void download()}>
              <FileDown aria-hidden />
              {t('payslip')}
            </Button>
          )}
          {c.canDecide && (
            <>
              <Button size="sm" onClick={() => void decide('APPROVE').catch(() => undefined)}>
                {t('approve')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>
                {t('reject')}
              </Button>
            </>
          )}
        </span>
      </div>
      <p className="text-sm">{c.reason}</p>
      {c.netDelta !== null && (
        <p className="text-xs tabular-nums text-muted-foreground">
          {t('netChange', {
            before: amount(c.before?.net ?? '0', currency),
            after: amount(c.after?.net ?? '0', currency),
            delta: amount(c.netDelta, currency),
          })}
          {c.settlementPeriod && ` · ${t('settledIn', { month: c.settlementPeriod })}`}
        </p>
      )}
      {c.decisionComment && <p className="text-xs text-muted-foreground">{c.decisionComment}</p>}
      {rejecting && (
        <ReasonDialog
          title={t('rejectTitle')}
          label={t('rejectReason')}
          confirm={t('reject')}
          onConfirm={(reason) => decide('REJECT', reason)}
          onClose={() => setRejecting(false)}
        />
      )}
    </li>
  );
}

function ReopeningRow({ r }: { r: PayrollReopening }) {
  const t = useTranslations('payroll.corrections');
  const { dateTime } = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh(r.periodId);
  const [rejecting, setRejecting] = useState(false);
  const decide = (decision: 'APPROVE' | 'REJECT', comment?: string) =>
    post<PayrollReopening>(`${P}/reopenings/${r.id}/decide`, { decision, comment: comment ?? null })
      .then(() => {
        refresh();
        toast.success(decision === 'APPROVE' ? t('reopened') : t('saved'));
      })
      .catch((e: unknown) => {
        toast.error(errorMessage(e));
        throw e;
      });
  return (
    <li className="space-y-1 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span>
          <span className="block font-medium">
            {t('reopeningOf', { month: r.period, company: r.companyCode })}
          </span>
          <span className="block text-xs text-muted-foreground">
            {r.requestedBy}, {dateTime(r.requestedAt)}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[r.status]}>{t(`correctionStatus.${r.status}`)}</Badge>
          {r.canDecide && (
            <>
              <Button
                size="sm"
                disabled={r.blockers.length > 0}
                onClick={() => void decide('APPROVE').catch(() => undefined)}
              >
                {t('approveReopening')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>
                {t('reject')}
              </Button>
            </>
          )}
        </span>
      </div>
      <p className="text-sm">{r.reason}</p>
      {r.blockers.length > 0 && (
        <p className="text-xs text-destructive">
          {r.blockers.map((b) => t(`blocker.${b}`)).join(' · ')}
        </p>
      )}
      {r.decisionComment && <p className="text-xs text-muted-foreground">{r.decisionComment}</p>}
      {rejecting && (
        <ReasonDialog
          title={t('rejectTitle')}
          label={t('rejectReason')}
          confirm={t('reject')}
          onConfirm={(reason) => decide('REJECT', reason)}
          onClose={() => setRejecting(false)}
        />
      )}
    </li>
  );
}

function RequestCorrectionDialog({
  period,
  onClose,
}: {
  period: PayrollPeriod;
  onClose: () => void;
}) {
  const t = useTranslations('payroll.corrections');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh(period.id);
  const employees = useQuery({
    queryKey: payrollKeys.periodEmployees(period.id),
    queryFn: () => payrollApi.periodEmployees(period.id),
  });
  const [employmentId, setEmploymentId] = useState('');
  const [kind, setKind] = useState<'RECTIFY' | 'CANCEL'>('RECTIFY');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () =>
      post<PayrollCorrection>(`${P}/periods/${period.id}/corrections`, {
        employmentId,
        kind,
        reason: reason.trim(),
      }),
    onSuccess: () => {
      refresh();
      toast.success(t('requested'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('requestTitle', { month: period.period })}
        description={t('requestIntro')}
        closeLabel={tc('close')}
      >
        <Field id="cr-person" label={t('person')}>
          <Select
            id="cr-person"
            value={employmentId}
            onChange={(e) => setEmploymentId(e.target.value)}
          >
            <option value="">{t('choose')}</option>
            {(employees.data ?? []).map((e) => (
              <option key={e.employmentId} value={e.employmentId}>
                {e.displayName} ({e.employeeNumber})
              </option>
            ))}
          </Select>
        </Field>
        <Field id="cr-kind" label={t('kindLabel')}>
          <Select
            id="cr-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as 'RECTIFY' | 'CANCEL')}
          >
            <option value="RECTIFY">{t('kind.RECTIFY')}</option>
            <option value="CANCEL">{t('kind.CANCEL')}</option>
          </Select>
        </Field>
        <p className="text-xs text-muted-foreground">{t(`kindHint.${kind}`)}</p>
        <Field id="cr-reason" label={t('reason')}>
          <Textarea
            id="cr-reason"
            rows={3}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={save.isPending || !employmentId || reason.trim().length < 5}
            onClick={() => save.mutate()}
          >
            {t('request')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CorrectionsCard({ period }: { period: PayrollPeriod }) {
  const t = useTranslations('payroll.corrections');
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh(period.id);
  const readable = can('payroll.period:manage') || can('payroll.period:close');
  const [requesting, setRequesting] = useState(false);
  const [reopening, setReopening] = useState(false);
  const corrections = useQuery({
    queryKey: keys.corrections({ periodId: period.id }),
    queryFn: () => api<PayrollCorrection[]>(`${P}/corrections${qs({ periodId: period.id })}`),
    enabled: readable,
  });
  const reopenings = useQuery({
    queryKey: keys.reopenings({ periodId: period.id }),
    queryFn: () => api<PayrollReopening[]>(`${P}/reopenings${qs({ periodId: period.id })}`),
    enabled: readable,
  });
  if (!readable || period.status !== 'CLOSED') return null;
  const manage = can('payroll.period:manage');
  return (
    <Card role="region" aria-label={t('correctionsTitle')}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <Undo2 aria-hidden className="size-4 text-link" />
          {t('correctionsTitle')}
        </CardTitle>
        {manage && (
          <span className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setRequesting(true)}>
              {t('requestCorrection')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setReopening(true)}>
              <RotateCcw aria-hidden />
              {t('requestReopening')}
            </Button>
          </span>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">{t('correctionsIntro')}</p>
        {(reopenings.data ?? []).length > 0 && (
          <ul className="divide-y rounded-xl border">
            {(reopenings.data ?? []).map((r) => (
              <ReopeningRow key={r.id} r={r} />
            ))}
          </ul>
        )}
        {corrections.data && corrections.data.length === 0 && (
          <p className="text-muted-foreground">{t('noCorrection')}</p>
        )}
        {(corrections.data ?? []).length > 0 && (
          <ul className="divide-y rounded-xl border">
            {(corrections.data ?? []).map((c) => (
              <CorrectionRow key={c.id} c={c} currency={period.currency} />
            ))}
          </ul>
        )}
      </CardContent>
      {requesting && (
        <RequestCorrectionDialog period={period} onClose={() => setRequesting(false)} />
      )}
      {reopening && (
        <ReasonDialog
          title={t('reopenTitle', { month: period.period })}
          label={t('reopenReason')}
          confirm={t('requestReopening')}
          minLength={5}
          onConfirm={(reason) =>
            post<PayrollReopening>(`${P}/periods/${period.id}/reopenings`, { reason })
              .then(() => {
                refresh();
                toast.success(t('requested'));
              })
              .catch((e: unknown) => {
                toast.error(errorMessage(e));
                throw e;
              })
          }
          onClose={() => setReopening(false)}
        />
      )}
    </Card>
  );
}

// ---- Page de la paie : décisions en attente et profondeur des rappels -------------------------
export function PendingCorrections() {
  const t = useTranslations('payroll.corrections');
  const can = useCan();
  const readable = can('payroll.period:manage') || can('payroll.period:close');
  const corrections = useQuery({
    queryKey: keys.corrections({ status: 'PENDING' }),
    queryFn: () => api<PayrollCorrection[]>(`${P}/corrections${qs({ status: 'PENDING' })}`),
    enabled: readable,
  });
  const reopenings = useQuery({
    queryKey: keys.reopenings({ status: 'PENDING' }),
    queryFn: () => api<PayrollReopening[]>(`${P}/reopenings${qs({ status: 'PENDING' })}`),
    enabled: readable,
  });
  const c = corrections.data ?? [];
  const r = reopenings.data ?? [];
  if (!readable || c.length + r.length === 0) return null;
  return (
    <Card role="region" aria-label={t('pendingTitle')}>
      <CardHeader>
        <CardTitle>{t('pendingTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <ul className="divide-y rounded-xl border">
          {r.map((x) => (
            <ReopeningRow key={x.id} r={x} />
          ))}
          {c.map((x) => (
            <CorrectionRow key={x.id} c={x} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function RetroSettingsCard() {
  const t = useTranslations('payroll.corrections');
  const tc = useTranslations('common');
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: keys.settings,
    queryFn: () => api<PayrollSettings>(`${P}/settings`),
    enabled: can('payroll.rules:read'),
  });
  const [months, setMonths] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () =>
      api<PayrollSettings>(`${P}/settings`, {
        method: 'PUT',
        body: { retroMonths: Number(months) },
      }),
    onSuccess: (s) => {
      queryClient.setQueryData(keys.settings, s);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!settings.data || !can('payroll.rules:manage')) return null;
  const value = months ?? String(settings.data.retroMonths);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('settingsTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-3">
        <Field id="retro-months" label={t('retroMonths')} hint={t('retroMonthsHint')}>
          <Input
            id="retro-months"
            type="number"
            min={1}
            max={36}
            value={value}
            onChange={(e) => setMonths(e.target.value)}
          />
        </Field>
        <Button
          disabled={save.isPending || Number(value) < 1 || Number(value) > 36}
          onClick={() => save.mutate()}
        >
          {tc('save')}
        </Button>
      </CardContent>
    </Card>
  );
}
