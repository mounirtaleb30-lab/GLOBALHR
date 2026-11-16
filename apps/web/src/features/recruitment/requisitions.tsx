'use client';

import { REQUISITION_REASONS, type Requisition } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { employeeApi, employeeKeys } from '@/features/employee/api';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useCompanies } from '@/features/training/sessions';
import { useRouter } from '@/i18n/navigation';
import { useMoney } from '@/features/training/shared';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { recruitmentApi, recruitmentKeys } from './api';
import { OpeningDialog } from './openings';
import { ContractTypeSelect, StatusBadge } from './shared';

function RequisitionDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('recruitment');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const companies = useCompanies();
  const jobs = useQuery({ queryKey: employeeKeys.jobs, queryFn: employeeApi.jobs });
  const [v, setV] = useState({
    title: '',
    companyId: '',
    jobId: '',
    reason: 'CREATION' as (typeof REQUISITION_REASONS)[number],
    headcount: 1,
    contractTypeId: '',
    salaryMin: '',
    salaryMax: '',
    targetDate: '',
    justification: '',
  });
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch });
  const save = useMutation({
    mutationFn: () =>
      recruitmentApi.createRequisition({
        title: v.title,
        companyId: v.companyId,
        jobId: v.jobId || null,
        reason: v.reason,
        headcount: v.headcount,
        contractTypeId: v.contractTypeId || null,
        salaryMin: v.salaryMin === '' ? null : Number(v.salaryMin),
        salaryMax: v.salaryMax === '' ? null : Number(v.salaryMax),
        targetDate: v.targetDate || null,
        justification: v.justification,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: recruitmentKeys.all });
      toast.success(t('requisitions.submitted'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid =
    v.title.trim().length >= 2 &&
    v.companyId &&
    v.justification.trim().length >= 3 &&
    v.headcount >= 1;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('requisitions.new')}
        description={t('requisitions.intro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="max-h-[65vh] space-y-3 overflow-y-auto pe-1">
          <Field id="rq-title" label={t('fields.title')}>
            <Input
              id="rq-title"
              maxLength={150}
              value={v.title}
              onChange={(e) => set({ title: e.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="rq-company" label={t('fields.company')}>
              <Select
                id="rq-company"
                value={v.companyId}
                onChange={(e) => set({ companyId: e.target.value })}
              >
                <option value="">{t('picker.choose')}</option>
                {(companies.data?.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.legalName}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="rq-job" label={t('fields.job')}>
              <Select id="rq-job" value={v.jobId} onChange={(e) => set({ jobId: e.target.value })}>
                <option value="">{t('none')}</option>
                {(jobs.data ?? []).map((j) => (
                  <option key={j.id} value={j.id}>
                    {label(j.labels, j.code)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="rq-reason" label={t('fields.reason')}>
              <Select
                id="rq-reason"
                value={v.reason}
                onChange={(e) => set({ reason: e.target.value as typeof v.reason })}
              >
                {REQUISITION_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {t(`reason.${r}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="rq-headcount" label={t('fields.headcount')}>
              <Input
                id="rq-headcount"
                type="number"
                min={1}
                max={50}
                value={v.headcount}
                onChange={(e) => set({ headcount: Number(e.target.value) })}
              />
            </Field>
            <ContractTypeSelect
              id="rq-contract"
              value={v.contractTypeId}
              onChange={(contractTypeId) => set({ contractTypeId })}
            />
            <Field id="rq-target" label={t('fields.targetDate')}>
              <Input
                id="rq-target"
                type="date"
                value={v.targetDate}
                onChange={(e) => set({ targetDate: e.target.value })}
              />
            </Field>
            <Field id="rq-min" label={t('fields.salaryMin')} hint={t('fields.salaryHint')}>
              <Input
                id="rq-min"
                type="number"
                min={0}
                value={v.salaryMin}
                onChange={(e) => set({ salaryMin: e.target.value })}
              />
            </Field>
            <Field id="rq-max" label={t('fields.salaryMax')}>
              <Input
                id="rq-max"
                type="number"
                min={0}
                value={v.salaryMax}
                onChange={(e) => set({ salaryMax: e.target.value })}
              />
            </Field>
          </div>
          <Field id="rq-justification" label={t('fields.justification')}>
            <Textarea
              id="rq-justification"
              maxLength={2000}
              value={v.justification}
              onChange={(e) => set({ justification: e.target.value })}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {t('requisitions.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Demandes d'ouverture : les miennes, ou toutes (RH) */
export function RequisitionsPanel() {
  const t = useTranslations('recruitment');
  const can = useCan();
  const format = useFormatDate();
  const money = useMoney();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const router = useRouter();
  const seesAll = can('recruitment.requisition:read') || can('recruitment.process:manage');
  const [scope, setScope] = useState<'mine' | 'all'>(seesAll ? 'all' : 'mine');
  const [creating, setCreating] = useState(false);
  const [opening, setOpening] = useState<Requisition | null>(null);
  const list = useQuery({
    queryKey: recruitmentKeys.requisitions(scope),
    queryFn: () => recruitmentApi.requisitions(scope),
  });
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: recruitmentKeys.all }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rows = list.data ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {seesAll ? (
          <Field id="rq-scope" label={t('requisitions.scope')}>
            <Select
              id="rq-scope"
              value={scope}
              onChange={(e) => setScope(e.target.value as 'mine' | 'all')}
            >
              <option value="all">{t('requisitions.all')}</option>
              <option value="mine">{t('requisitions.mine')}</option>
            </Select>
          </Field>
        ) : (
          <p className="text-sm text-muted-foreground">{t('requisitions.mineIntro')}</p>
        )}
        {can('recruitment.requisition:create') && (
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden />
            {t('requisitions.new')}
          </Button>
        )}
      </div>
      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">{t('loading')}</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('requisitions.empty')}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id}>
              <Card>
                <CardContent className="flex flex-wrap items-start justify-between gap-3 pt-4">
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium">
                      {r.title}{' '}
                      <span className="text-sm text-muted-foreground">· {r.reference}</span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {r.company.name}
                      {r.job && ` · ${label(r.job.labels, r.job.code)}`} · {t(`reason.${r.reason}`)}{' '}
                      · {t('requisitions.headcount', { hired: r.hired, headcount: r.headcount })}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t('requisitions.requestedBy', { name: r.requestedBy.displayName })} ·{' '}
                      {format.date(r.createdAt)}
                      {r.salaryMax !== null &&
                        ` · ${money(r.salaryMin, null)} – ${money(r.salaryMax, r.company.currencyCode)}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge kind="requisition" value={r.status} />
                    {r.canOpen && (
                      <Button size="sm" onClick={() => setOpening(r)}>
                        {t('openings.new')}
                      </Button>
                    )}
                    {r.canCancel && (
                      <ConfirmDialog
                        title={t('requisitions.cancelTitle')}
                        description={t('requisitions.cancelText')}
                        confirmLabel={t('requisitions.cancel')}
                        destructive
                        onConfirm={() =>
                          act.mutateAsync(() => recruitmentApi.cancelRequisition(r.id))
                        }
                        trigger={(open) => (
                          <Button size="sm" variant="outline" onClick={open}>
                            {t('requisitions.cancel')}
                          </Button>
                        )}
                      />
                    )}
                    {r.status === 'APPROVED' && can('recruitment.process:manage') && (
                      <ConfirmDialog
                        title={t('requisitions.closeTitle')}
                        description={t('requisitions.closeText')}
                        confirmLabel={t('requisitions.close')}
                        onConfirm={() =>
                          act.mutateAsync(() => recruitmentApi.closeRequisition(r.id))
                        }
                        trigger={(open) => (
                          <Button size="sm" variant="outline" onClick={open}>
                            {t('requisitions.close')}
                          </Button>
                        )}
                      />
                    )}
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {creating && <RequisitionDialog onClose={() => setCreating(false)} />}
      {opening && (
        <OpeningDialog
          requisition={opening}
          opening={null}
          onClose={(id) => {
            setOpening(null);
            if (id) router.push(`/app/recruitment/openings/${id}`);
          }}
        />
      )}
    </div>
  );
}
