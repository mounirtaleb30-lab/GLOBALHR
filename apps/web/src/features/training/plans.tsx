'use client';

import type { TrainingPlan } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { trainingApi, trainingKeys } from './api';
import { useCompanies } from './sessions';
import { useMoney } from './shared';

/** Plan de formation et budget par société et par année (consommation calculée) */
export function PlansPanel() {
  const t = useTranslations('training');
  const [year, setYear] = useState(new Date().getFullYear());
  const [editing, setEditing] = useState<TrainingPlan | 'new' | null>(null);
  const plans = useQuery({
    queryKey: trainingKeys.plans(year),
    queryFn: () => trainingApi.plans(year),
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field id="plans-year" label={t('sessions.year')} className="w-28">
          <Input
            id="plans-year"
            type="number"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          />
        </Field>
        <Button onClick={() => setEditing('new')}>
          <Plus aria-hidden />
          {t('plans.new')}
        </Button>
      </div>
      {(plans.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('plans.empty')}</p>
      )}
      {(plans.data ?? []).map((p) => (
        <PlanCard key={p.id} plan={p} onEdit={() => setEditing(p)} />
      ))}
      {editing && (
        <PlanDialog
          plan={editing === 'new' ? null : editing}
          year={year}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function PlanCard({ plan, onEdit }: { plan: TrainingPlan; onEdit: () => void }) {
  const t = useTranslations('training');
  const label = useLabel();
  const money = useMoney();
  const m = (v: number) => money(v, plan.currencyCode);
  const used = plan.totals.planned + plan.totals.committed + plan.totals.actual;
  const ratio = plan.budget > 0 ? Math.min(100, Math.round((used / plan.budget) * 100)) : 0;
  const segments = [
    { key: 'actual', value: plan.totals.actual, className: 'bg-primary' },
    { key: 'committed', value: plan.totals.committed, className: 'bg-warning' },
    { key: 'planned', value: plan.totals.planned, className: 'bg-muted-foreground/50' },
  ] as const;
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>
          {plan.companyName} — {plan.year}
        </CardTitle>
        <Button size="sm" variant="outline" onClick={onEdit}>
          {t('edit')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid gap-3 text-sm sm:grid-cols-5">
          {(
            [
              ['budget', plan.budget],
              ['actual', plan.totals.actual],
              ['committed', plan.totals.committed],
              ['planned', plan.totals.planned],
              ['remaining', plan.totals.remaining],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted-foreground">{t(`plans.${k}`)}</dt>
              <dd
                className={
                  k === 'remaining' && v < 0 ? 'font-semibold text-destructive' : 'font-semibold'
                }
              >
                {m(v)}
              </dd>
            </div>
          ))}
        </dl>
        <div>
          <div
            className="flex h-2.5 overflow-hidden rounded-full bg-muted"
            role="img"
            aria-label={t('plans.usage', { percent: ratio })}
          >
            {segments.map((s) =>
              plan.budget > 0 && s.value > 0 ? (
                <span
                  key={s.key}
                  className={s.className}
                  style={{ width: `${Math.min(100, (s.value / plan.budget) * 100)}%` }}
                />
              ) : null,
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('plans.usage', { percent: ratio })} ·{' '}
            {t('plans.stats', {
              sessions: plan.totals.sessions,
              trainees: plan.totals.trainees,
              hours: plan.totals.hours,
              requests: plan.approvedRequests,
            })}
          </p>
        </div>
        {plan.byDomain.length > 0 && (
          <table className="w-full text-sm">
            <caption className="sr-only">{t('plans.byDomain')}</caption>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1 text-start font-medium">
                  {t('catalog.domain')}
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  {t('plans.actual')}
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  {t('plans.committed')}
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  {t('plans.planned')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {plan.byDomain.map((d) => (
                <tr key={d.domainId ?? 'none'}>
                  <td className="py-1.5">{d.domainId ? label(d.labels) : t('plans.noDomain')}</td>
                  <td className="py-1.5 text-end">{m(d.actual)}</td>
                  <td className="py-1.5 text-end">{m(d.committed)}</td>
                  <td className="py-1.5 text-end">{m(d.planned)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {plan.notes && (
          <p className="whitespace-pre-line text-sm text-muted-foreground">{plan.notes}</p>
        )}
      </CardContent>
    </Card>
  );
}

function PlanDialog({
  plan,
  year,
  onClose,
}: {
  plan: TrainingPlan | null;
  year: number;
  onClose: () => void;
}) {
  const t = useTranslations('training');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const companies = useCompanies();
  const [d, setD] = useState({
    companyId: plan?.companyId ?? '',
    year: String(plan?.year ?? year),
    budget: plan ? String(plan.budget) : '',
    notes: plan?.notes ?? '',
  });
  const save = useMutation({
    mutationFn: () => {
      const budget = Number(d.budget.replace(',', '.'));
      return plan
        ? trainingApi.updatePlan(plan.id, { budget, notes: d.notes || null })
        : trainingApi.createPlan({
            companyId: d.companyId,
            year: Number(d.year),
            budget,
            notes: d.notes || null,
          });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'training', 'plans'] });
      toast.success(t('saved'));
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={plan ? `${plan.companyName} — ${plan.year}` : t('plans.new')}
        closeLabel={tc('close')}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {!plan && (
            <>
              <Field id="plan-company" label={t('sessions.company')}>
                <Select
                  id="plan-company"
                  value={d.companyId}
                  onChange={(e) => setD({ ...d, companyId: e.target.value })}
                >
                  <option value="">{t('picker.choose')}</option>
                  {(companies.data?.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.legalName} ({c.code})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="plan-year" label={t('sessions.year')}>
                <Input
                  id="plan-year"
                  type="number"
                  value={d.year}
                  onChange={(e) => setD({ ...d, year: e.target.value })}
                />
              </Field>
            </>
          )}
          <Field id="plan-budget" label={t('plans.budget')} className="sm:col-span-2">
            <Input
              id="plan-budget"
              inputMode="decimal"
              value={d.budget}
              onChange={(e) => setD({ ...d, budget: e.target.value })}
            />
          </Field>
          <Field id="plan-notes" label={t('sessions.notes')} className="sm:col-span-2">
            <Textarea
              id="plan-notes"
              rows={3}
              maxLength={2000}
              value={d.notes}
              onChange={(e) => setD({ ...d, notes: e.target.value })}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={(!plan && !d.companyId) || !d.budget.trim() || save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
