'use client';

import type { EmploymentDto, PayItem } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleStop, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';
import { toDecimal, usePayrollFormat } from './format';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Éléments de paie récurrents propres au collaborateur (prime de transport, de panier…),
 * saisis sur sa fiche et repris par chaque calcul de paie. Montants C3 (chiffrés, lecture
 * journalisée) ; la liste des éléments possibles vient des règles de paie du pays.
 */
export function PayItemsSection({ employment }: { employment: EmploymentDto }) {
  const t = useTranslations('payroll.items');
  const can = useCan();
  const label = useLabel();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const { date } = useFormatDate();
  const { amount } = usePayrollFormat();
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<PayItem | null>(null);
  const key = payrollKeys.payItems(employment.id);
  const items = useQuery({ queryKey: key, queryFn: () => payrollApi.payItems(employment.id) });
  const manage = can('payroll.profile:manage');
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  // Dernière valeur de chaque élément : seule modifiable (arrêt, correction)
  const latest = new Set(
    Object.values(
      (items.data?.items ?? []).reduce<Record<string, PayItem>>((acc, item) => {
        const current = acc[item.code];
        if (!current || item.validFrom > current.validFrom) acc[item.code] = item;
        return acc;
      }, {}),
    ).map((i) => i.id),
  );

  return (
    <section className="space-y-3" aria-label={t('title')}>
      <h3 className="text-sm font-semibold">{t('title')}</h3>
      {items.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(items.error)}
        </p>
      )}
      {items.data && items.data.items.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      )}
      {items.data && items.data.items.length > 0 && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('title')}</caption>
            <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('item')}
                </th>
                <th scope="col" className="px-3 py-2 text-end font-medium">
                  {t('amount')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('period')}
                </th>
                {manage && (
                  <th scope="col" className="px-3 py-2">
                    <span className="sr-only">{t('actions')}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {items.data.items.map((item) => (
                <tr key={item.id} className="border-t">
                  <td className="px-3 py-2">{label(item.label, item.code)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{amount(item.amount)}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {t('from', { date: date(item.validFrom) })}
                    {item.validTo ? ` → ${t('until', { date: date(item.validTo) })}` : ''}
                  </td>
                  {manage && (
                    <td className="px-3 py-2 text-end">
                      {latest.has(item.id) && (
                        <span className="inline-flex gap-1">
                          {item.validTo === null && (
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={t('endOf', { item: label(item.label, item.code) })}
                              onClick={() => setEnding(item)}
                            >
                              <CircleStop aria-hidden />
                            </Button>
                          )}
                          <ConfirmDialog
                            trigger={(open) => (
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label={t('deleteOf', { item: label(item.label, item.code) })}
                                onClick={open}
                              >
                                <Trash2 aria-hidden />
                              </Button>
                            )}
                            title={t('deleteTitle')}
                            description={t('deleteIntro')}
                            confirmLabel={t('delete')}
                            destructive
                            onConfirm={async () => {
                              try {
                                await payrollApi.deletePayItem(employment.id, item.id);
                                toast.success(t('deleted'));
                                await refresh();
                              } catch (e) {
                                toast.error(errorMessage(e));
                                throw e;
                              }
                            }}
                          />
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {manage && items.data && items.data.available.length > 0 && (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          {t('add')}
        </Button>
      )}
      {manage && items.data && items.data.available.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('noneAvailable')}</p>
      )}
      {adding && items.data && (
        <AddItemDialog
          employment={employment}
          available={items.data.available}
          onClose={() => setAdding(false)}
          onSaved={async () => {
            setAdding(false);
            toast.success(t('saved'));
            await refresh();
          }}
        />
      )}
      {ending && (
        <EndItemDialog
          employmentId={employment.id}
          item={ending}
          onClose={() => setEnding(null)}
          onSaved={async () => {
            setEnding(null);
            toast.success(t('ended'));
            await refresh();
          }}
        />
      )}
    </section>
  );
}

function AddItemDialog({
  employment,
  available,
  onClose,
  onSaved,
}: {
  employment: EmploymentDto;
  available: { code: string; label: PayItem['label'] }[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('payroll.items');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const [code, setCode] = useState(available[0]?.code ?? '');
  const [value, setValue] = useState('');
  const [validFrom, setValidFrom] = useState(
    employment.hireDate > today() ? employment.hireDate : today(),
  );
  const [reason, setReason] = useState('');
  const amount = toDecimal(value);
  const valid = !!code && /^\d{1,12}(\.\d{1,2})?$/.test(amount) && Number(amount) > 0;
  const save = useMutation({
    mutationFn: () =>
      payrollApi.createPayItem(employment.id, {
        code,
        amount,
        validFrom,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: onSaved,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('add')} description={t('addIntro')} closeLabel={tc('close')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="item-code" label={t('item')}>
            <Select id="item-code" value={code} onChange={(e) => setCode(e.target.value)}>
              {available.map((a) => (
                <option key={a.code} value={a.code}>
                  {label(a.label, a.code)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="item-amount" label={t('monthlyAmount')} hint={t('amountHint')}>
            <Input
              id="item-amount"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <Field id="item-from" label={t('validFrom')}>
            <Input
              id="item-from"
              type="date"
              value={validFrom}
              onChange={(e) => setValidFrom(e.target.value)}
            />
          </Field>
          <Field id="item-reason" label={t('reason')}>
            <Input id="item-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EndItemDialog({
  employmentId,
  item,
  onClose,
  onSaved,
}: {
  employmentId: string;
  item: PayItem;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('payroll.items');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [validTo, setValidTo] = useState(today() > item.validFrom ? today() : '');
  const save = useMutation({
    mutationFn: () => payrollApi.endPayItem(employmentId, item.id, validTo),
    onSuccess: onSaved,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('end')} description={t('endIntro')} closeLabel={tc('close')}>
        <Field id="item-to" label={t('validTo')} hint={t('validToHint')}>
          <Input
            id="item-to"
            type="date"
            value={validTo}
            onChange={(e) => setValidTo(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!validTo || validTo <= item.validFrom || save.isPending}
            onClick={() => save.mutate()}
          >
            {t('end')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
