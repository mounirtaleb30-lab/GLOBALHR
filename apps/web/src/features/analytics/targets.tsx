'use client';

import {
  ANALYTICS_INDICATORS,
  type AnalyticsIndicatorCode,
  type AnalyticsOptions,
  type AnalyticsTarget,
  targetBasis,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { ConfirmDialog } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { analyticsApi, analyticsKeys, useAnalyticsFormat } from './api';
import { DOMAIN_STYLE } from './theme';

const toNumber = (v: string) => Number(v.replace(/\s/g, '').replace(',', '.'));

function TargetDialog({
  options,
  target,
  onClose,
}: {
  options: AnalyticsOptions;
  target: AnalyticsTarget | null;
  onClose: () => void;
}) {
  const t = useTranslations('analytics');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [indicator, setIndicator] = useState<AnalyticsIndicatorCode>(
    target?.indicator ?? options.indicators[0]!,
  );
  const [companyId, setCompanyId] = useState(target?.companyId ?? '');
  const [comparator, setComparator] = useState(target?.comparator ?? 'AT_MOST');
  const [value, setValue] = useState(target ? String(target.target) : '');
  const [threshold, setThreshold] = useState(
    target?.alertThreshold === null || target?.alertThreshold === undefined
      ? ''
      : String(target.alertThreshold),
  );
  const [alertEnabled, setAlertEnabled] = useState(target?.alertEnabled ?? false);
  const save = useMutation({
    mutationFn: () =>
      analyticsApi.saveTarget(target?.id ?? null, {
        indicator,
        companyId: companyId || null,
        comparator,
        target: toNumber(value),
        alertThreshold: threshold.trim() ? toNumber(threshold) : null,
        alertEnabled,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: analyticsKeys.all });
      toast.success(t('targets.saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const unit = ANALYTICS_INDICATORS[indicator].unit;
  const valid =
    value.trim() !== '' &&
    Number.isFinite(toNumber(value)) &&
    (!threshold.trim() || Number.isFinite(toNumber(threshold)));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        closeLabel={t('close')}
        title={target ? t('targets.edit') : t('targets.add')}
        description={t('targets.dialogIntro')}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="at-indicator" label={t('targets.indicator')} className="sm:col-span-2">
            <Select
              id="at-indicator"
              value={indicator}
              disabled={!!target}
              onChange={(e) => setIndicator(e.target.value as AnalyticsIndicatorCode)}
            >
              {options.indicators.map((c) => (
                <option key={c} value={c}>
                  {t(`indicators.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="at-company" label={t('targets.company')} className="sm:col-span-2">
            <Select
              id="at-company"
              value={companyId}
              disabled={!!target}
              onChange={(e) => setCompanyId(e.target.value)}
            >
              <option value="">{t('targets.allCompanies')}</option>
              {options.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="at-comparator" label={t('targets.comparator')}>
            <Select
              id="at-comparator"
              value={comparator}
              onChange={(e) => setComparator(e.target.value as 'AT_MOST' | 'AT_LEAST')}
            >
              <option value="AT_MOST">{t('targets.AT_MOST')}</option>
              <option value="AT_LEAST">{t('targets.AT_LEAST')}</option>
            </Select>
          </Field>
          <Field
            id="at-value"
            label={`${t('targets.value')}${unit === 'PERCENT' ? ' (%)' : ''}`}
            hint={targetBasis(indicator) === 'MONTH' ? t('targets.monthly') : undefined}
          >
            <Input
              id="at-value"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <Field
            id="at-threshold"
            label={t('targets.threshold')}
            hint={t('targets.thresholdHint')}
            className="sm:col-span-2"
          >
            <Input
              id="at-threshold"
              inputMode="decimal"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={alertEnabled}
              onChange={(e) => setAlertEnabled(e.target.checked)}
            />
            {t('targets.alertEnabled')}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {t('targets.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Objectifs et seuils d'alerte : lecture pour tous, gestion avec la permission dédiée */
export function TargetsPanel({ options }: { options: AnalyticsOptions | undefined }) {
  const t = useTranslations('analytics');
  const f = useAnalyticsFormat();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const targets = useQuery({ queryKey: analyticsKeys.targets, queryFn: analyticsApi.targets });
  const [editing, setEditing] = useState<AnalyticsTarget | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => analyticsApi.deleteTarget(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: analyticsKeys.all });
      toast.success(t('targets.deleted'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const visible = (targets.data ?? []).filter((x) => options?.indicators.includes(x.indicator));
  const canManage = !!options?.canManageTargets && !!options.indicators.length;
  const fmt = (x: AnalyticsTarget, v: number | null) =>
    f.value(
      {
        unit: ANALYTICS_INDICATORS[x.indicator].unit,
        decimals: ANALYTICS_INDICATORS[x.indicator].decimals,
      },
      v,
    );
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <CardTitle>{t('targets.title')}</CardTitle>
          <p className="text-sm text-muted-foreground">{t('targets.intro')}</p>
        </div>
        {canManage && (
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-4" aria-hidden />
            {t('targets.add')}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {!visible.length ? (
          <p className="text-sm text-muted-foreground">{t('targets.empty')}</p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">{t('targets.indicator')}</th>
                  <th className="px-3 py-2 text-start font-medium">{t('targets.company')}</th>
                  <th className="px-3 py-2 text-end font-medium">{t('targets.value')}</th>
                  <th className="px-3 py-2 text-end font-medium">{t('targets.threshold')}</th>
                  <th className="px-3 py-2 text-start font-medium">{t('targets.last')}</th>
                  {canManage && <th className="px-3 py-2" />}
                </tr>
              </thead>
              <tbody>
                {visible.map((x) => (
                  <tr key={x.id} className="border-b last:border-0">
                    <td className="px-3 py-2">
                      <span
                        className="me-2 inline-block size-2.5 rounded-full align-middle"
                        style={{
                          background: DOMAIN_STYLE[ANALYTICS_INDICATORS[x.indicator].domain].color,
                        }}
                        aria-hidden
                      />
                      {t(`indicators.${x.indicator}`)}
                      {x.alertEnabled && (
                        <BellRing
                          className="ms-1.5 inline size-3.5 text-muted-foreground"
                          aria-label={t('targets.alertOn')}
                        />
                      )}
                    </td>
                    <td className="px-3 py-2">{x.companyName ?? t('targets.allCompanies')}</td>
                    <td className="px-3 py-2 text-end tabular-nums">
                      {x.comparator === 'AT_MOST' ? '≤ ' : '≥ '}
                      {fmt(x, x.target)}
                      {x.basis === 'MONTH' && (
                        <span className="block text-[11px] text-muted-foreground">
                          {t('target.perMonth')}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-end tabular-nums">
                      {x.alertThreshold === null ? '—' : fmt(x, x.alertThreshold)}
                    </td>
                    <td className="px-3 py-2">
                      {x.lastStatus ? (
                        <span className="flex flex-wrap items-center gap-2">
                          <Badge
                            tone={
                              x.lastStatus === 'OK'
                                ? 'success'
                                : x.lastStatus === 'WARNING'
                                  ? 'warning'
                                  : 'destructive'
                            }
                          >
                            {t(`status.${x.lastStatus}`)}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {f.month(x.lastEvaluatedMonth!)} · {fmt(x, x.lastValue)}
                          </span>
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t('targets.never')}</span>
                      )}
                    </td>
                    {canManage && (
                      <td className="px-3 py-2 text-end">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('targets.edit')}
                            onClick={() => setEditing(x)}
                          >
                            <Pencil className="size-4" aria-hidden />
                          </Button>
                          <ConfirmDialog
                            trigger={(open) => (
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={t('targets.delete')}
                                onClick={open}
                              >
                                <Trash2 className="size-4" aria-hidden />
                              </Button>
                            )}
                            title={t('targets.delete')}
                            description={t('targets.confirmDelete')}
                            confirmLabel={t('targets.delete')}
                            destructive
                            onConfirm={() => remove.mutateAsync(x.id)}
                          />
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
      {editing && options && (
        <TargetDialog
          options={options}
          target={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}
