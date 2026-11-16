'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { recruitmentApi, recruitmentKeys } from './api';

type Tone = 'neutral' | 'success' | 'warning' | 'destructive';

const TONES: Record<string, Record<string, Tone>> = {
  requisition: {
    PENDING_APPROVAL: 'warning',
    APPROVED: 'success',
    REJECTED: 'destructive',
    CANCELLED: 'neutral',
    FILLED: 'neutral',
  },
  opening: { DRAFT: 'neutral', PUBLISHED: 'success', CLOSED: 'neutral' },
  application: {
    ACTIVE: 'warning',
    REJECTED: 'destructive',
    WITHDRAWN: 'neutral',
    HIRED: 'success',
  },
  offer: {
    DRAFT: 'neutral',
    PENDING_APPROVAL: 'warning',
    APPROVED: 'success',
    REJECTED: 'destructive',
    ACCEPTED: 'success',
    DECLINED: 'destructive',
    CANCELLED: 'neutral',
  },
  interview: { PLANNED: 'warning', DONE: 'success', CANCELLED: 'neutral' },
};

/** Statut traduit (demande, offre, candidature, proposition, entretien) */
export function StatusBadge({
  kind,
  value,
}: {
  kind: 'requisition' | 'opening' | 'application' | 'offer' | 'interview';
  value: string;
}) {
  const t = useTranslations('recruitment');
  return <Badge tone={TONES[kind]?.[value] ?? 'neutral'}>{t(`status.${kind}.${value}`)}</Badge>;
}

export function useContractTypes() {
  return useQuery({
    queryKey: recruitmentKeys.contractTypes,
    queryFn: recruitmentApi.contractTypes,
  });
}

export function ContractTypeSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const t = useTranslations('recruitment');
  const label = useLabel();
  const types = useContractTypes();
  return (
    <Field id={id} label={t('fields.contractType')}>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('none')}</option>
        {(types.data ?? []).map((c) => (
          <option key={c.id} value={c.id}>
            {label(c.labels, c.code)}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Choix d'utilisateurs actifs (intervenants, coopteur) — réservé aux recruteurs */
export function UserPicker({
  id,
  label,
  selected,
  onChange,
  multiple,
}: {
  id: string;
  label: string;
  selected: { id: string; displayName: string }[];
  onChange: (users: { id: string; displayName: string }[]) => void;
  multiple?: boolean;
}) {
  const t = useTranslations('recruitment');
  const [q, setQ] = useState('');
  const users = useQuery({
    queryKey: recruitmentKeys.users(q),
    queryFn: () => recruitmentApi.users(q),
  });
  const options = (users.data ?? []).filter((u) => !selected.some((s) => s.id === u.id));
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <Field id={`${id}-q`} label={t('picker.search')}>
          <Input id={`${id}-q`} value={q} onChange={(e) => setQ(e.target.value)} />
        </Field>
        <Field id={id} label={label}>
          <Select
            id={id}
            value=""
            onChange={(e) => {
              const user = users.data?.find((u) => u.id === e.target.value);
              if (user) onChange(multiple ? [...selected, user] : [user]);
            }}
          >
            <option value="">{t('picker.choose')}</option>
            {options.map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={label}>
          {selected.map((u) => (
            <li key={u.id}>
              <Badge>
                {u.displayName}
                <button
                  type="button"
                  className="ms-1 text-muted-foreground hover:text-foreground"
                  aria-label={t('picker.remove', { name: u.displayName })}
                  onClick={() => onChange(selected.filter((s) => s.id !== u.id))}
                >
                  ×
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Note moyenne sur 5 */
export const formatScore = (score: number | null) =>
  score === null ? '—' : `${score.toFixed(1)} / 5`;
