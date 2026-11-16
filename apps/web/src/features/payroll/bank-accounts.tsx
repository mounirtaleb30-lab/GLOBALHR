'use client';

import {
  BANK_ACCOUNT_SCHEMES,
  type BankAccount,
  type BankAccountNumber,
  type BankAccountScheme,
  type BankAccountStatus,
  BIC_PATTERN,
  type EmploymentDto,
  ibanValid,
  normalizeAccount,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Eye, Plus, Undo2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useFormatDate } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { payrollApi, payrollKeys } from './api';

const TONE: Record<BankAccountStatus, 'success' | 'warning' | 'destructive' | 'neutral'> = {
  ACTIVE: 'success',
  PENDING: 'warning',
  REJECTED: 'destructive',
  CANCELLED: 'neutral',
  SUPERSEDED: 'neutral',
};

/**
 * Coordonnées bancaires du contrat (ADR-065) : numéro masqué ; un changement est une DEMANDE,
 * utilisée dans les virements seulement après sa validation par une autre personne.
 */
export function BankAccountsSection({ employment }: { employment: EmploymentDto }) {
  const t = useTranslations('payroll.bank');
  const can = useCan();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const { dateTime } = useFormatDate();
  const [adding, setAdding] = useState(false);
  const [rejecting, setRejecting] = useState<BankAccount | null>(null);
  const [revealed, setRevealed] = useState<Record<string, BankAccountNumber>>({});
  const key = payrollKeys.bankAccounts(employment.id);
  const accounts = useQuery({
    queryKey: key,
    queryFn: () => payrollApi.bankAccounts(employment.id),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const act = (fn: () => Promise<unknown>, done: string) =>
    fn()
      .then(async () => {
        toast.success(done);
        await refresh();
      })
      .catch((e: unknown) => toast.error(errorMessage(e)));
  const pending = accounts.data?.some((a) => a.status === 'PENDING');

  return (
    <section aria-labelledby={`bank-${employment.id}`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`bank-${employment.id}`} className="text-sm font-semibold">
          {t('title')}
        </h3>
        {can('payroll.bank:manage') && accounts.data && !pending && (
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {t('add')}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('intro')}</p>
      {accounts.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(accounts.error)}
        </p>
      )}
      {accounts.data && accounts.data.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('empty')}</p>
      )}
      {accounts.data && accounts.data.length > 0 && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('title')}</caption>
            <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('status')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('account')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('requested')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('decided')}
                </th>
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">{t('actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {accounts.data.map((a) => (
                <tr key={a.id} className="border-t align-top">
                  <td className="px-3 py-2">
                    <Badge tone={TONE[a.status]}>{t(`statuses.${a.status}`)}</Badge>
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-medium">{a.holderName}</span>
                    <br />
                    <code className="text-xs">
                      {revealed[a.id]
                        ? `${revealed[a.id]!.identifier}${revealed[a.id]!.bic ? ` · ${revealed[a.id]!.bic}` : ''}`
                        : a.masked}
                    </code>
                    {a.bankName && (
                      <span className="block text-xs text-muted-foreground">{a.bankName}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {a.requestedBy?.displayName ?? '—'}
                    <span className="block text-muted-foreground">{dateTime(a.requestedAt)}</span>
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {a.decidedBy ? (
                      <>
                        {a.decidedBy.displayName}
                        <span className="block text-muted-foreground">{dateTime(a.decidedAt)}</span>
                        {a.decisionComment && (
                          <span className="block italic">{a.decisionComment}</span>
                        )}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-3 py-2 text-end">
                    <span className="inline-flex flex-wrap justify-end gap-1">
                      {!revealed[a.id] && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            payrollApi
                              .bankAccountNumber(employment.id, a.id)
                              .then((n) => setRevealed((r) => ({ ...r, [a.id]: n })))
                              .catch((e: unknown) => toast.error(errorMessage(e)))
                          }
                        >
                          <Eye aria-hidden />
                          {t('reveal')}
                        </Button>
                      )}
                      {a.canDecide && (
                        <>
                          <Button
                            size="sm"
                            onClick={() =>
                              act(
                                () => payrollApi.validateBankAccount(employment.id, a.id),
                                t('validated'),
                              )
                            }
                          >
                            <Check aria-hidden />
                            {t('validate')}
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setRejecting(a)}>
                            <X aria-hidden />
                            {t('reject')}
                          </Button>
                        </>
                      )}
                      {a.canCancel && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            act(
                              () => payrollApi.cancelBankAccount(employment.id, a.id),
                              t('cancelled'),
                            )
                          }
                        >
                          <Undo2 aria-hidden />
                          {t('cancel')}
                        </Button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && (
        <BankAccountDialog
          employment={employment}
          onClose={() => setAdding(false)}
          onSaved={async () => {
            setAdding(false);
            toast.success(t('requestedToast'));
            await refresh();
          }}
        />
      )}
      {rejecting && (
        <RejectDialog
          onClose={() => setRejecting(null)}
          onConfirm={async (comment) => {
            await act(
              () => payrollApi.rejectBankAccount(employment.id, rejecting.id, comment),
              t('rejected'),
            );
            setRejecting(null);
          }}
        />
      )}
    </section>
  );
}

function BankAccountDialog({
  employment,
  onClose,
  onSaved,
}: {
  employment: EmploymentDto;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('payroll.bank');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [scheme, setScheme] = useState<BankAccountScheme>('IBAN');
  const [identifier, setIdentifier] = useState('');
  const [bic, setBic] = useState('');
  const [holder, setHolder] = useState('');
  const [bankName, setBankName] = useState('');
  const normalized = normalizeAccount(identifier);
  const identifierError =
    identifier === ''
      ? undefined
      : scheme === 'IBAN'
        ? ibanValid(normalized)
          ? undefined
          : t('ibanInvalid')
        : /^[A-Z0-9]{4,40}$/.test(normalized)
          ? undefined
          : t('accountInvalid');
  const bicError =
    bic === '' || BIC_PATTERN.test(bic.trim().toUpperCase()) ? undefined : t('bicInvalid');
  const valid = identifier !== '' && !identifierError && !bicError && holder.trim() !== '';
  const save = useMutation({
    mutationFn: () =>
      payrollApi.requestBankAccount(employment.id, {
        scheme,
        identifier: normalized,
        bic: bic.trim() || null,
        holderName: holder.trim(),
        bankName: bankName.trim() || null,
      }),
    onSuccess: onSaved,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('add')} description={t('addIntro')} closeLabel={tc('close')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="bank-scheme" label={t('scheme')}>
            <Select
              id="bank-scheme"
              value={scheme}
              onChange={(e) => setScheme(e.target.value as BankAccountScheme)}
            >
              {BANK_ACCOUNT_SCHEMES.map((s) => (
                <option key={s} value={s}>
                  {t(`schemes.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="bank-holder" label={t('holder')}>
            <Input
              id="bank-holder"
              maxLength={140}
              value={holder}
              onChange={(e) => setHolder(e.target.value)}
            />
          </Field>
          <Field
            id="bank-identifier"
            label={scheme === 'IBAN' ? t('iban') : t('accountNumber')}
            error={identifierError}
            className="sm:col-span-2"
          >
            <Input
              id="bank-identifier"
              maxLength={50}
              autoComplete="off"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
            />
          </Field>
          <Field id="bank-bic" label={t('bic')} error={bicError}>
            <Input
              id="bank-bic"
              maxLength={11}
              value={bic}
              onChange={(e) => setBic(e.target.value.toUpperCase())}
            />
          </Field>
          <Field id="bank-name" label={t('bankName')}>
            <Input
              id="bank-name"
              maxLength={140}
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {t('submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void;
  onConfirm: (comment: string) => Promise<void>;
}) {
  const t = useTranslations('payroll.bank');
  const tc = useTranslations('common');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('rejectTitle')}
        description={t('rejectIntro')}
        closeLabel={tc('close')}
      >
        <Field id="bank-reject" label={t('rejectComment')}>
          <Textarea
            id="bank-reject"
            rows={3}
            maxLength={500}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={comment.trim().length < 3 || busy}
            onClick={() => {
              setBusy(true);
              void onConfirm(comment.trim()).finally(() => setBusy(false));
            }}
          >
            {t('reject')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
