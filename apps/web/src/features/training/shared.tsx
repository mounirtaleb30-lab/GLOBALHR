'use client';

import type { EmployeeSummary } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { employeeApi, employeeKeys } from '@/features/employee/api';

export type Tone = 'neutral' | 'success' | 'warning' | 'destructive';

export const SESSION_TONE: Record<string, Tone> = {
  PLANNED: 'neutral',
  CONFIRMED: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'destructive',
};
export const REQUEST_TONE: Record<string, Tone> = {
  PENDING_APPROVAL: 'warning',
  APPROVED: 'success',
  REJECTED: 'destructive',
  CANCELLED: 'neutral',
  ENROLLED: 'success',
  COMPLETED: 'success',
};

export function StatusBadge({
  kind,
  value,
}: {
  kind: 'session' | 'request' | 'participant';
  value: string;
}) {
  const t = useTranslations('training');
  const tone =
    kind === 'session'
      ? SESSION_TONE[value]
      : kind === 'request'
        ? REQUEST_TONE[value]
        : value === 'ATTENDED'
          ? 'success'
          : value === 'ABSENT'
            ? 'destructive'
            : 'neutral';
  return <Badge tone={tone ?? 'neutral'}>{t(`${kind}Status.${value}`)}</Badge>;
}

export function useMoney() {
  const locale = useLocale();
  return (value: number | null | undefined, currency: string | null | undefined) =>
    value === null || value === undefined
      ? '—'
      : `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)} ${currency ?? ''}`.trim();
}

/** Libellés : français obligatoire, anglais et arabe facultatifs (repli sur le français) */
export interface LabelsValue {
  fr: string;
  en: string;
  ar: string;
}
export const emptyLabels = (l?: Record<string, string>): LabelsValue => ({
  fr: l?.['fr'] ?? '',
  en: l?.['en'] ?? '',
  ar: l?.['ar'] ?? '',
});
export const labelsBody = (l: LabelsValue) => ({
  fr: l.fr.trim(),
  ...(l.en.trim() && { en: l.en.trim() }),
  ...(l.ar.trim() && { ar: l.ar.trim() }),
});

export function LabelsFields({
  id,
  value,
  onChange,
}: {
  id: string;
  value: LabelsValue;
  onChange: (v: LabelsValue) => void;
}) {
  const t = useTranslations('training');
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {(['fr', 'en', 'ar'] as const).map((l) => (
        <Field key={l} id={`${id}-${l}`} label={t(`labels.${l}`)}>
          <Input
            id={`${id}-${l}`}
            dir={l === 'ar' ? 'rtl' : 'ltr'}
            value={value[l]}
            maxLength={200}
            required={l === 'fr'}
            onChange={(e) => onChange({ ...value, [l]: e.target.value })}
          />
        </Field>
      ))}
    </div>
  );
}

/**
 * Choix d'un collaborateur (contrat principal) parmi ceux que l'on peut voir : le salarié ne
 * voit que lui-même, le manager son équipe, les RH leur périmètre.
 */
export function EmploymentPicker({
  id,
  value,
  onChange,
  companyId,
}: {
  id: string;
  value: string;
  onChange: (employmentId: string, employee: EmployeeSummary | null) => void;
  companyId?: string;
}) {
  const t = useTranslations('training');
  const [q, setQ] = useState('');
  const list = useQuery({
    queryKey: employeeKeys.list({ q, companyId, picker: true }),
    queryFn: () => employeeApi.list({ q: q || undefined, companyId, status: 'ACTIVE' }),
  });
  const options = (list.data?.data ?? []).filter((e) => e.employment);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Field id={`${id}-q`} label={t('picker.search')}>
        <Input id={`${id}-q`} value={q} onChange={(e) => setQ(e.target.value)} />
      </Field>
      <Field id={id} label={t('picker.employee')}>
        <Select
          id={id}
          value={value}
          onChange={(e) =>
            onChange(
              e.target.value,
              options.find((o) => o.employment!.id === e.target.value) ?? null,
            )
          }
        >
          <option value="">{t('picker.choose')}</option>
          {options.map((o) => (
            <option key={o.employment!.id} value={o.employment!.id}>
              {o.displayName} — {o.employment!.employeeNumber} ({o.employment!.companyCode})
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}
