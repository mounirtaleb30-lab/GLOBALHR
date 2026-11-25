'use client';

import {
  ANALYTICS_GENDERS,
  AGE_BANDS,
  FILTER_DIMENSIONS,
  SENSITIVE_DIMENSIONS,
  SENIORITY_BANDS,
  UNKNOWN_GROUP,
  type AnalyticsDimension,
  type AnalyticsIndicatorCode,
  type AnalyticsIndicatorResult,
  type AnalyticsOptions,
  type AnalyticsViewState,
} from '@ghr/contracts';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Info,
  Minus,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type CSSProperties, type ReactNode, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/form-controls';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { analyticsApi, analyticsKeys, rangeOf, useAnalyticsFormat, useLocaleCode } from './api';
import { BarList, Sparkline, TargetMeter, TrendChart } from './charts';
import { DOMAIN_STYLE, inkOn, tint } from './theme';

export type Result = AnalyticsIndicatorResult;

/** Dimensions dont les valeurs sont des codes traduits par l'interface */
const CODED: readonly AnalyticsDimension[] = [
  'MOVEMENT_KIND',
  'ANOMALY_TYPE',
  'CANDIDATE_SOURCE',
  'REVIEW_STATUS',
  'FLIGHT_RISK',
  'READINESS',
];

/** Libellé d'un groupe ou d'une valeur de filtre */
export function useGroupLabel(options: AnalyticsOptions | undefined) {
  const t = useTranslations('analytics');
  const locale = useLocale();
  const regions = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: 'region' });
    } catch {
      return null;
    }
  }, [locale]);
  return (dimension: AnalyticsDimension, key: string, label = ''): string => {
    if (key === UNKNOWN_GROUP) return t('codes.unknown');
    if (label && label !== key) return label;
    if (CODED.includes(dimension)) {
      const k = `values.${dimension}.${key}`;
      return t.has(k as 'values.FLIGHT_RISK.LOW') ? t(k as 'values.FLIGHT_RISK.LOW') : key;
    }
    switch (dimension) {
      case 'COUNTRY':
        return regions?.of(key) ?? key;
      case 'GENDER':
      case 'AGE_BAND':
      case 'SENIORITY_BAND':
        return t(`codes.${key}` as 'codes.FEMALE');
      case 'RATING':
        return t('values.rating', { value: key });
      case 'NINE_BOX':
        return t('values.box', { value: key });
      case 'COMPANY':
        return options?.companies.find((c) => c.id === key)?.label ?? key;
      case 'ESTABLISHMENT':
        return options?.establishments.find((c) => c.id === key)?.label ?? key;
      case 'ORG_UNIT':
        return options?.orgUnits.find((c) => c.id === key)?.label ?? key;
      case 'JOB':
        return options?.jobs.find((c) => c.id === key)?.label ?? key;
      case 'CONTRACT_TYPE':
        return options?.contractTypes.find((c) => c.id === key)?.label ?? key;
      default:
        return label || key;
    }
  };
}

/** Valeurs possibles d'un filtre */
export function filterChoices(
  dimension: AnalyticsDimension,
  options: AnalyticsOptions,
  label: (d: AnalyticsDimension, k: string) => string,
): { id: string; label: string; depth?: number }[] {
  switch (dimension) {
    case 'COMPANY':
      return options.companies;
    case 'COUNTRY':
      return options.countries.map((c) => ({ id: c, label: label('COUNTRY', c) }));
    case 'ESTABLISHMENT':
      return options.establishments;
    case 'ORG_UNIT':
      return options.orgUnits;
    case 'JOB':
      return options.jobs;
    case 'CONTRACT_TYPE':
      return options.contractTypes;
    case 'GENDER':
      return ANALYTICS_GENDERS.map((g) => ({ id: g, label: label('GENDER', g) }));
    case 'AGE_BAND':
      return AGE_BANDS.map((g) => ({ id: g, label: label('AGE_BAND', g) }));
    case 'SENIORITY_BAND':
      return SENIORITY_BANDS.map((g) => ({ id: g, label: label('SENIORITY_BAND', g) }));
    default:
      return [];
  }
}

/** Sens d'un écart : favorable, défavorable ou neutre (selon l'indicateur) */
export const direction = (r: Pick<Result, 'better'>, absolute: number) =>
  absolute === 0 || r.better === 'NEUTRAL'
    ? 'neutral'
    : absolute > 0 === (r.better === 'UP')
      ? 'good'
      : 'bad';
export const tone = (r: Pick<Result, 'better'>, absolute: number) =>
  ({ neutral: 'text-muted-foreground', good: 'text-success', bad: 'text-destructive' })[
    direction(r, absolute)
  ];

// ---------------------------------------------------------------------------
// Pastilles : objectif (icône + libellé) et écart (flèche + valeur)
// ---------------------------------------------------------------------------
export function TargetBadge({ target }: { target: Result['target'] }) {
  const t = useTranslations('analytics.status');
  if (!target?.status) return null;
  const Icon =
    target.status === 'OK' ? CheckCircle2 : target.status === 'WARNING' ? Info : AlertTriangle;
  return (
    <Badge
      tone={
        target.status === 'OK' ? 'success' : target.status === 'WARNING' ? 'warning' : 'destructive'
      }
    >
      <Icon className="size-3" aria-hidden />
      {t(target.status)}
    </Badge>
  );
}

export function DeltaPill({ r, compact }: { r: Result; compact?: boolean }) {
  const f = useAnalyticsFormat();
  const d = r.delta;
  if (!d) return null;
  const dir = direction(r, d.absolute);
  const Arrow = d.absolute === 0 ? Minus : d.absolute > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums',
        dir === 'good' && 'bg-success-soft text-success',
        dir === 'bad' && 'bg-destructive-soft text-destructive',
        dir === 'neutral' && 'bg-neutral-soft text-muted-foreground',
      )}
    >
      <Arrow className="size-3.5" aria-hidden />
      {d.relative !== null && r.unit !== 'PERCENT'
        ? f.percent(d.relative)
        : f.change(r, d.absolute)}
      {!compact && d.relative !== null && r.unit !== 'PERCENT' && (
        <span className="ms-1 font-normal opacity-80">({f.change(r, d.absolute)})</span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Carte d'un indicateur
// ---------------------------------------------------------------------------
export function IndicatorCard({
  r,
  compare,
  onOpen,
  customize,
  feature,
}: {
  r: Result;
  compare: AnalyticsViewState['compare'];
  onOpen: () => void;
  customize?: ReactNode;
  feature?: boolean;
}) {
  const t = useTranslations('analytics');
  const f = useAnalyticsFormat();
  const { color } = DOMAIN_STYLE[r.domain];
  const name = t(`indicators.${r.code}`);
  const reference =
    compare === 'PREVIOUS_YEAR' ? t('detail.previousYear') : t('detail.previousPeriod');
  return (
    <article
      className={cn(
        'relative flex flex-col overflow-hidden rounded-2xl border bg-card transition-[border-color,box-shadow] duration-200',
        'hover:border-[var(--c)] hover:shadow-[0_10px_30px_-18px_var(--c)]',
        feature && 'sm:col-span-2',
      )}
      style={{ '--c': color } as CSSProperties}
    >
      <span aria-hidden className="absolute inset-y-0 start-0 w-1" style={{ background: color }} />
      <button
        type="button"
        onClick={onOpen}
        title={t(`hints.${r.code}`)}
        className="flex flex-1 flex-col gap-2.5 p-4 ps-5 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--c)]"
        aria-label={t('card.open', { name })}
      >
        <div className="flex items-start justify-between gap-2">
          <span className="text-sm font-medium text-muted-foreground">{name}</span>
          <TargetBadge target={r.target} />
        </div>
        <div className="flex flex-wrap items-baseline gap-2">
          <span
            className={cn(
              'font-semibold tracking-tight text-foreground',
              feature ? 'text-4xl' : 'text-2xl',
            )}
          >
            {r.multiCurrency ? t('card.multiCurrency') : f.value(r, r.value)}
          </span>
          <DeltaPill r={r} compact />
        </div>
        <p className="text-xs text-muted-foreground">
          {r.aggregation === 'SNAPSHOT'
            ? t('card.snapshot')
            : compare === 'NONE'
              ? t('card.noComparison')
              : r.previous === null
                ? t('card.noReference')
                : t('card.reference', { label: reference, value: f.value(r, r.previous) })}
        </p>
        {r.series.length > 1 && (
          <Sparkline
            values={r.series.map((s) => s.value)}
            color={color}
            height={feature ? 56 : 30}
            label={t('card.trend', { name })}
          />
        )}
        {r.target && (
          <TargetMeter
            compared={r.target.compared}
            target={r.target.target}
            threshold={r.target.alertThreshold}
            status={r.target.status}
            label={`${t(r.target.comparator === 'AT_MOST' ? 'target.atMost' : 'target.atLeast', {
              value: f.value(r, r.target.target),
            })}${r.target.basis === 'MONTH' ? ` (${t('target.perMonth')})` : ''}`}
          />
        )}
      </button>
      {customize && (
        <div className="flex justify-end gap-1 border-t bg-muted/40 px-2 py-1.5">{customize}</div>
      )}
    </article>
  );
}

export function CardSkeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn('h-36 animate-pulse rounded-2xl border bg-muted/50', className)}
      aria-hidden
    />
  );
}

// ---------------------------------------------------------------------------
// Détail d'un indicateur, ou d'un groupe d'une analyse
// ---------------------------------------------------------------------------
export interface DrillGroup {
  dimension: AnalyticsDimension;
  key: string;
  secondary?: { dimension: AnalyticsDimension; key: string };
}

export function DetailDialog({
  r,
  state,
  options,
  onClose,
  initialGroup = null,
}: {
  r: Result;
  state: AnalyticsViewState;
  options: AnalyticsOptions | undefined;
  onClose: () => void;
  /** Ouvert depuis une analyse : le groupe cliqué */
  initialGroup?: DrillGroup | null;
}) {
  const t = useTranslations('analytics');
  const f = useAnalyticsFormat();
  const locale = useLocaleCode();
  const groupLabel = useGroupLabel(options);
  const [picked, setPicked] = useState<string | null>(null);
  const { color, icon: Icon } = DOMAIN_STYLE[r.domain];
  const range = rangeOf(state);
  const group: DrillGroup | null =
    initialGroup ??
    (picked && state.breakdown ? { dimension: state.breakdown, key: picked } : null);
  const drillInput = { indicator: r.code, range, filters: state.filters, group, locale };
  const drill = useQuery({
    queryKey: analyticsKeys.drill(drillInput),
    queryFn: () => analyticsApi.drilldown(drillInput),
  });
  const fmt = (v: number | null) => f.value(r, v);
  const reference =
    state.compare === 'NONE'
      ? null
      : t(state.compare === 'PREVIOUS_YEAR' ? 'detail.previousYear' : 'detail.previousPeriod');
  const groupName = group
    ? [
        groupLabel(group.dimension, group.key),
        group.secondary ? groupLabel(group.secondary.dimension, group.secondary.key) : null,
      ]
        .filter(Boolean)
        .join(', ')
    : null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        closeLabel={t('close')}
        title={t(`indicators.${r.code}`)}
        description={t(`hints.${r.code}`)}
        className="max-w-3xl"
      >
        <div className="max-h-[70vh] space-y-6 overflow-y-auto pe-1">
          <div
            className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl p-4"
            style={{ background: `linear-gradient(120deg, ${tint(color, 16)}, var(--color-card))` }}
          >
            <span
              className="grid size-11 place-items-center rounded-2xl shadow-sm"
              style={{ background: color, color: inkOn(r.domain) }}
            >
              <Icon className="size-5" aria-hidden />
            </span>
            <div className="space-y-1">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-4xl font-semibold tracking-tight text-foreground">
                  {r.multiCurrency ? t('card.multiCurrency') : fmt(r.value)}
                </span>
                <DeltaPill r={r} />
              </div>
              {r.previous !== null && reference && (
                <p className="text-sm text-muted-foreground">
                  {t('card.reference', { label: reference, value: fmt(r.previous) })}
                </p>
              )}
            </div>
            {r.target && (
              <div className="ms-auto min-w-[12rem] space-y-1.5">
                <TargetBadge target={r.target} />
                <TargetMeter
                  compared={r.target.compared}
                  target={r.target.target}
                  threshold={r.target.alertThreshold}
                  status={r.target.status}
                  label={`${t(
                    r.target.comparator === 'AT_MOST' ? 'target.atMost' : 'target.atLeast',
                    { value: fmt(r.target.target) },
                  )}${r.target.basis === 'MONTH' ? ` (${t('target.perMonth')})` : ''}`}
                />
              </div>
            )}
          </div>
          {(r.ignoredFilters.length > 0 || r.multiCurrency) && (
            <p className="flex items-start gap-2 rounded-xl bg-warning-soft px-3 py-2 text-xs text-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {r.multiCurrency
                ? t('detail.multiCurrency')
                : t('detail.ignored', {
                    filters: r.ignoredFilters.map((d) => t(`dimensions.${d}`)).join(', '),
                  })}
            </p>
          )}
          {!initialGroup && r.series.length > 1 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground">{t('detail.trend')}</h3>
              <TrendChart
                series={r.series}
                format={fmt}
                monthLabel={f.month}
                labels={{ current: t('detail.period'), reference }}
                color={color}
                integer={r.unit === 'COUNT'}
              />
            </section>
          )}
          {!initialGroup && r.groups && state.breakdown && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground">
                  {t('detail.breakdown', { dimension: t(`dimensions.${state.breakdown}`) })}
                </h3>
                {picked && (
                  <Button size="sm" variant="ghost" onClick={() => setPicked(null)}>
                    {t('detail.allGroups')}
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{t('detail.breakdownHint')}</p>
              <BarList
                rows={r.groups.map((g) => ({
                  key: g.key,
                  label: groupLabel(state.breakdown!, g.key, g.label),
                  value: g.value,
                  hint: t('detail.count', { count: g.count }),
                }))}
                format={(v) => f.value(r, v)}
                selected={picked}
                onSelect={(k) => setPicked(k === picked ? null : k)}
                color={color}
              />
            </section>
          )}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-foreground">
              {groupName ? t('detail.peopleOf', { group: groupName }) : t('detail.people')}
              {drill.data && (
                <span className="ms-2 font-normal text-muted-foreground">({drill.data.total})</span>
              )}
            </h3>
            {drill.isPending ? (
              <div className="space-y-2" aria-label={t('loading')}>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-8 animate-pulse rounded-lg bg-muted" />
                ))}
              </div>
            ) : !drill.data?.rows.length ? (
              <p className="text-sm text-muted-foreground">{t('detail.empty')}</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-sm">
                  <tbody>
                    {drill.data.rows.map((row) => (
                      <tr key={row.id} className="border-b last:border-0 hover:bg-muted/50">
                        <td className="px-3 py-2">
                          {row.employeeId ? (
                            <Link
                              href={`/app/employees/${row.employeeId}`}
                              className="font-medium text-link hover:underline"
                            >
                              {row.label}
                            </Link>
                          ) : (
                            <span className="font-medium">{row.label}</span>
                          )}
                          {row.detail && (
                            <span className="ms-2 text-xs text-muted-foreground">{row.detail}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-end tabular-nums">
                          {r.unit === 'COUNT' && row.value === 1
                            ? ''
                            : f.value({ ...r, currency: row.currency }, row.value)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {drill.data.truncated && (
                  <p className="px-3 py-1.5 text-xs text-muted-foreground">
                    {t('detail.truncated')}
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Comparatif : carte de chaleur (intensité dans la couleur du domaine, par colonne)
// ---------------------------------------------------------------------------
export function ComparisonTable({
  results,
  state,
  options,
  onBreakdown,
}: {
  results: Result[];
  state: AnalyticsViewState;
  options: AnalyticsOptions | undefined;
  onBreakdown: (d: AnalyticsDimension) => void;
}) {
  const t = useTranslations('analytics');
  const f = useAnalyticsFormat();
  const label = useGroupLabel(options);
  const dims = FILTER_DIMENSIONS.filter(
    (d) => options?.sensitiveFilters || !SENSITIVE_DIMENSIONS.includes(d),
  );
  const withGroups = results.filter((r) => r.groups);
  const [chosen, setChosen] = useState<AnalyticsIndicatorCode[]>([]);
  const columns = chosen.length
    ? withGroups.filter((r) => chosen.includes(r.code))
    : withGroups.slice(0, 6);
  const keys: { key: string; label: string }[] = [];
  for (const r of columns)
    for (const g of r.groups ?? [])
      if (!keys.some((k) => k.key === g.key)) keys.push({ key: g.key, label: g.label });
  const maxOf = (r: Result) => Math.max(0, ...(r.groups ?? []).map((g) => Math.abs(g.value ?? 0)));
  return (
    <section className="space-y-4 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-foreground">{t('comparison.title')}</h3>
          <p className="text-sm text-muted-foreground">{t('comparison.intro')}</p>
        </div>
        <Field id="ac-dim" label={t('breakdown.label')}>
          <Select
            id="ac-dim"
            value={state.breakdown ?? ''}
            onChange={(e) => e.target.value && onBreakdown(e.target.value as AnalyticsDimension)}
          >
            <option value="">{t('comparison.choose')}</option>
            {dims.map((d) => (
              <option key={d} value={d}>
                {t(`dimensions.${d}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {!state.breakdown || !(FILTER_DIMENSIONS as readonly string[]).includes(state.breakdown) ? (
        <div className="flex flex-wrap gap-2">
          {dims.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => onBreakdown(d)}
              className="rounded-full border bg-card px-3 py-1.5 text-sm text-foreground hover:bg-muted"
            >
              {t(`dimensions.${d}`)}
            </button>
          ))}
        </div>
      ) : (
        <>
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label={t('comparison.indicators')}
          >
            {withGroups.map((r) => {
              const on = columns.some((c) => c.code === r.code);
              const { color } = DOMAIN_STYLE[r.domain];
              return (
                <button
                  key={r.code}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setChosen((cur) => {
                      const base = cur.length ? cur : columns.map((c) => c.code);
                      return on ? base.filter((c) => c !== r.code) : [...base, r.code];
                    })
                  }
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors',
                    on ? 'text-foreground' : 'text-muted-foreground hover:bg-muted',
                  )}
                  style={on ? { background: tint(color, 16), borderColor: color } : undefined}
                >
                  <span className="size-2 rounded-full" style={{ background: color }} aria-hidden />
                  {t(`indicators.${r.code}`)}
                </button>
              );
            })}
          </div>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th className="sticky start-0 bg-card px-3 py-2.5 text-start text-xs font-medium text-muted-foreground">
                    {t(`dimensions.${state.breakdown}`)}
                  </th>
                  {columns.map((r) => (
                    <th
                      key={r.code}
                      className="border-b-2 px-3 py-2.5 text-end text-xs font-medium text-foreground"
                      style={{ borderBottomColor: DOMAIN_STYLE[r.domain].color }}
                    >
                      {t(`indicators.${r.code}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="font-semibold">
                  <td className="sticky start-0 border-b bg-muted/60 px-3 py-2">
                    {t('comparison.total')}
                  </td>
                  {columns.map((r) => (
                    <td
                      key={r.code}
                      className="border-b bg-muted/60 px-3 py-2 text-end tabular-nums"
                    >
                      {r.multiCurrency ? '—' : f.value(r, r.value)}
                    </td>
                  ))}
                </tr>
                {keys.map((k) => (
                  <tr key={k.key}>
                    <td className="sticky start-0 border-b bg-card px-3 py-2 font-medium">
                      {label(state.breakdown!, k.key, k.label)}
                    </td>
                    {columns.map((r) => {
                      const g = r.groups?.find((x) => x.key === k.key);
                      const max = maxOf(r);
                      const share = g?.value != null && max ? Math.abs(g.value) / max : 0;
                      return (
                        <td
                          key={r.code}
                          className="border-b px-3 py-2 text-end tabular-nums"
                          style={{
                            background: g
                              ? tint(DOMAIN_STYLE[r.domain].color, Math.round(6 + share * 34))
                              : undefined,
                          }}
                        >
                          {g ? f.value({ ...r, currency: g.currency }, g.value) : '—'}
                          {g?.delta && (
                            <span className={cn('block text-[11px]', tone(r, g.delta.absolute))}>
                              {f.change(r, g.delta.absolute)}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{t('comparison.legend')}</p>
        </>
      )}
    </section>
  );
}
