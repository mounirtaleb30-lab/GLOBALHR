'use client';

import { type CompanyDetail, createCompanySchema, updateCompanySchema } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { orgApi, orgKeys } from './api';
import { TimezoneOptions, todayIso } from './org-ui';

type Draft = {
  code: string;
  legalName: string;
  tradeName: string;
  countryCode: string;
  currencyCode: string;
  timezone: string;
  registrationNumber: string;
  taxId: string;
  socialSecurityNumber: string;
  validFrom: string;
};

const fromCompany = (c?: CompanyDetail): Draft => ({
  code: c?.code ?? '',
  legalName: c?.legalName ?? '',
  tradeName: c?.tradeName ?? '',
  countryCode: c?.countryCode ?? '',
  currencyCode: c?.currencyCode ?? '',
  timezone: c?.timezone ?? '',
  registrationNumber: c?.registrationNumber ?? '',
  taxId: c?.taxId ?? '',
  socialSecurityNumber: c?.socialSecurityNumber ?? '',
  validFrom: c?.validFrom ?? todayIso(),
});
const orNull = (v: string) => (v.trim() ? v.trim() : null);

/** Création (company absente) ou modification d'une société */
export function CompanyDialog({
  company,
  open,
  onClose,
  onSaved,
}: {
  company?: CompanyDetail;
  open: boolean;
  onClose: () => void;
  onSaved?: (c: CompanyDetail) => void;
}) {
  const t = useTranslations('organization.company');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => fromCompany(company));
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const countries = useQuery({
    queryKey: tenantKeys.countries,
    queryFn: iamApi.countries,
    staleTime: 3_600_000,
  });
  const currencies = useQuery({
    queryKey: orgKeys.currencies,
    queryFn: orgApi.currencies,
    staleTime: 3_600_000,
  });

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      company
        ? orgApi.updateCompany(company.id, body)
        : orgApi.createCompany(body as Parameters<typeof orgApi.createCompany>[0]),
    onSuccess: (c) => {
      toast.success(company ? t('updated') : t('created'));
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'companies'] });
      void queryClient.invalidateQueries({ queryKey: orgKeys.all });
      onSaved?.(c);
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const submit = () => {
    const common = {
      legalName: draft.legalName.trim(),
      tradeName: orNull(draft.tradeName),
      currencyCode: draft.currencyCode,
      timezone: draft.timezone.trim(),
      registrationNumber: orNull(draft.registrationNumber),
      taxId: orNull(draft.taxId),
      socialSecurityNumber: orNull(draft.socialSecurityNumber),
    };
    const body = company
      ? common
      : {
          ...common,
          code: draft.code.trim(),
          countryCode: draft.countryCode,
          validFrom: draft.validFrom,
        };
    const parsed = (company ? updateCompanySchema : createCompanySchema).safeParse(body);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), true])));
      return;
    }
    setErrors({});
    save.mutate(body);
  };
  const err = (k: keyof Draft) => (errors[k] ? tc('invalidValue') : undefined);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={company ? t('editTitle') : t('createTitle')}
        description={company ? undefined : t('createIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              id="co-code"
              label={t('code')}
              hint={company ? t('codeImmutable') : t('codeHint')}
              error={err('code')}
            >
              <Input
                id="co-code"
                dir="ltr"
                className="font-mono"
                disabled={Boolean(company)}
                maxLength={30}
                value={draft.code}
                onChange={(e) => set({ code: e.target.value.toUpperCase() })}
              />
            </Field>
            <Field id="co-from" label={t('validFrom')} error={err('validFrom')}>
              <Input
                id="co-from"
                type="date"
                disabled={Boolean(company)}
                value={draft.validFrom}
                onChange={(e) => set({ validFrom: e.target.value })}
              />
            </Field>
            <Field id="co-legal" label={t('legalName')} error={err('legalName')}>
              <Input
                id="co-legal"
                maxLength={200}
                value={draft.legalName}
                onChange={(e) => set({ legalName: e.target.value })}
              />
            </Field>
            <Field id="co-trade" label={t('tradeName')}>
              <Input
                id="co-trade"
                maxLength={200}
                value={draft.tradeName}
                onChange={(e) => set({ tradeName: e.target.value })}
              />
            </Field>
            <Field
              id="co-country"
              label={t('country')}
              hint={company ? t('countryImmutable') : undefined}
              error={err('countryCode')}
            >
              <Select
                id="co-country"
                disabled={Boolean(company)}
                value={draft.countryCode}
                onChange={(e) => set({ countryCode: e.target.value })}
              >
                <option value="">{t('choose')}</option>
                {countries.data?.map((c) => (
                  <option key={c.code} value={c.code}>
                    {label(c.labels, c.code)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="co-currency" label={t('currency')} error={err('currencyCode')}>
              <Select
                id="co-currency"
                value={draft.currencyCode}
                onChange={(e) => set({ currencyCode: e.target.value })}
              >
                <option value="">{t('choose')}</option>
                {currencies.data?.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {label(c.labels, c.code)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              id="co-tz"
              label={t('timezone')}
              hint={t('timezoneHint')}
              error={err('timezone')}
            >
              <Input
                id="co-tz"
                dir="ltr"
                list="co-tz-list"
                value={draft.timezone}
                onChange={(e) => set({ timezone: e.target.value })}
              />
            </Field>
            <TimezoneOptions id="co-tz-list" />
            <Field id="co-rc" label={t('registrationNumber')}>
              <Input
                id="co-rc"
                dir="ltr"
                maxLength={50}
                value={draft.registrationNumber}
                onChange={(e) => set({ registrationNumber: e.target.value })}
              />
            </Field>
            <Field id="co-tax" label={t('taxId')}>
              <Input
                id="co-tax"
                dir="ltr"
                maxLength={50}
                value={draft.taxId}
                onChange={(e) => set({ taxId: e.target.value })}
              />
            </Field>
            <Field id="co-ss" label={t('socialSecurityNumber')}>
              <Input
                id="co-ss"
                dir="ltr"
                maxLength={50}
                value={draft.socialSecurityNumber}
                onChange={(e) => set({ socialSecurityNumber: e.target.value })}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {company ? tc('save') : tc('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
