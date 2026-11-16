'use client';

import { HIGH_POTENTIAL_BOXES, type RiskLevel, type TalentPlacement } from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { delegationApi, delegationKeys } from '@/features/workflow/api';
import { cn } from '@/lib/utils';

export type Tone = 'neutral' | 'success' | 'warning' | 'destructive';

export const RISK_TONE: Record<RiskLevel, Tone> = {
  LOW: 'success',
  MEDIUM: 'warning',
  HIGH: 'destructive',
};
const boxTone = (box: number): Tone =>
  HIGH_POTENTIAL_BOXES.includes(box) ? 'success' : box === 1 ? 'destructive' : 'neutral';

export function BoxBadge({ box }: { box: number | null | undefined }) {
  const t = useTranslations('talent');
  if (!box) return <span className="text-muted-foreground">—</span>;
  return (
    <Badge tone={boxTone(box)}>
      {box} · {t(`box.${box}`)}
    </Badge>
  );
}

export function RiskBadge({
  risk,
  kind = 'risk',
}: {
  risk: RiskLevel | null;
  kind?: 'risk' | 'flight' | 'impact';
}) {
  const t = useTranslations('talent');
  if (!risk) return <span className="text-muted-foreground">—</span>;
  return (
    <Badge tone={RISK_TONE[risk]}>
      {t(`${kind}Label`)} : {t(`risk.${risk}`)}
    </Badge>
  );
}

export function PlacementSummary({ placement }: { placement: TalentPlacement | null }) {
  const t = useTranslations('talent');
  if (!placement) return <span className="text-sm text-muted-foreground">{t('noPlacement')}</span>;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <BoxBadge box={placement.box} />
      <RiskBadge risk={placement.flightRisk} kind="flight" />
    </span>
  );
}

/**
 * Matrice 9 cases : potentiel en lignes (élevé en haut), performance en colonnes (élevée à
 * droite). Chaque case affiche son effectif et filtre la liste quand on la choisit.
 */
export function NineBoxGrid({
  counts,
  selected,
  onSelect,
}: {
  counts: Record<number, number>;
  selected: number | null;
  onSelect: (box: number | null) => void;
}) {
  const t = useTranslations('talent');
  return (
    <figure className="space-y-2">
      <div className="grid grid-cols-[auto_1fr] gap-2">
        <div className="flex items-center">
          <span className="text-xs font-medium text-muted-foreground [writing-mode:vertical-rl] rotate-180">
            {t('axis.potential')}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={t('nineBox')}>
          {[3, 2, 1].flatMap((potential) =>
            [1, 2, 3].map((performance) => {
              const box = (potential - 1) * 3 + performance;
              const count = counts[box] ?? 0;
              const tone = boxTone(box);
              return (
                <button
                  key={box}
                  type="button"
                  aria-pressed={selected === box}
                  aria-label={t('boxCell', { box, name: t(`box.${box}`), count })}
                  onClick={() => onSelect(selected === box ? null : box)}
                  className={cn(
                    'flex min-h-20 flex-col justify-between rounded-lg border p-2 text-start text-xs transition-colors',
                    tone === 'success' && 'bg-success-soft',
                    tone === 'destructive' && 'bg-destructive-soft',
                    tone === 'neutral' && 'bg-muted/40',
                    selected === box && 'ring-2 ring-primary',
                  )}
                >
                  <span className="font-medium">
                    {box} · {t(`box.${box}`)}
                  </span>
                  <span className="text-lg font-semibold tabular-nums">{count}</span>
                </button>
              );
            }),
          )}
        </div>
      </div>
      <figcaption className="ps-6 text-center text-xs font-medium text-muted-foreground">
        {t('axis.performance')}
      </figcaption>
    </figure>
  );
}

/** Recherche d'un compte par son nom (nom seulement, comptes actifs, jamais soi-même) */
export function UserSearch({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (id: string, name: string) => void;
}) {
  const t = useTranslations('talent');
  const [q, setQ] = useState('');
  const term = q.trim();
  const candidates = useQuery({
    queryKey: delegationKeys.candidates(term),
    queryFn: () => delegationApi.candidates(term),
    enabled: term.length >= 2,
  });
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Field id={`${id}-q`} label={t('userSearch.search', { field: label })}>
        <Input
          id={`${id}-q`}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            onChange('', '');
          }}
        />
      </Field>
      <Field id={id} label={label}>
        <Select
          id={id}
          value={value}
          onChange={(e) =>
            onChange(
              e.target.value,
              candidates.data?.find((u) => u.id === e.target.value)?.displayName ?? '',
            )
          }
        >
          <option value="">
            {term.length < 2 ? t('userSearch.typeToSearch') : t('userSearch.choose')}
          </option>
          {candidates.data?.map((u) => (
            <option key={u.id} value={u.id}>
              {u.displayName}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

/** Choix d'un niveau (1 bas, 2 moyen, 3 élevé) */
export function LevelSelect({
  id,
  label,
  value,
  onChange,
  allowEmpty,
}: {
  id: string;
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  allowEmpty?: string;
}) {
  const t = useTranslations('talent');
  return (
    <Field id={id} label={label}>
      <Select
        id={id}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      >
        {allowEmpty !== undefined && <option value="">{allowEmpty}</option>}
        {[1, 2, 3].map((n) => (
          <option key={n} value={n}>
            {t(`level.${n}`)}
          </option>
        ))}
      </Select>
    </Field>
  );
}
