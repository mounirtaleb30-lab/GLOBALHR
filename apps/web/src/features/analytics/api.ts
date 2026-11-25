'use client';

import {
  type AnalyticsDimension,
  type AnalyticsDrilldown,
  type AnalyticsFiltersInput,
  type AnalyticsIndicatorCode,
  type AnalyticsIndicatorResult,
  type AnalyticsLayout,
  type AnalyticsModuleResult,
  type AnalyticsTab,
  type AnalyticsOptions,
  type AnalyticsResult,
  type AnalyticsTarget,
  type AnalyticsTargetInput,
  type AnalyticsView,
  type AnalyticsViewState,
  FILTER_DIMENSIONS,
  analyticsFiltersSchema,
  presetRange,
} from '@ghr/contracts';
import { useLocale } from 'next-intl';
import { api, apiBlob } from '@/lib/api-client';

export const A = '/api/v1/analytics';
export type Locale = 'fr' | 'en' | 'ar';

export const analyticsKeys = {
  all: ['tenant', 'analytics'] as const,
  options: (locale: string) => ['tenant', 'analytics', 'options', locale] as const,
  query: (state: AnalyticsViewState, locale: string) =>
    ['tenant', 'analytics', 'query', state, locale] as const,
  module: (tab: string, state: AnalyticsViewState, locale: string) =>
    ['tenant', 'analytics', 'module', tab, state, locale] as const,
  drill: (input: object) => ['tenant', 'analytics', 'drill', input] as const,
  views: ['tenant', 'analytics', 'views'] as const,
  layout: ['tenant', 'analytics', 'layout'] as const,
  targets: ['tenant', 'analytics', 'targets'] as const,
};

export const EMPTY_FILTERS = analyticsFiltersSchema.parse({});
const FILTER_DIMENSIONS_SET = new Set<string>(FILTER_DIMENSIONS);
export const DEFAULT_STATE: AnalyticsViewState = {
  preset: 'LAST_12_MONTHS',
  range: null,
  filters: EMPTY_FILTERS,
  compare: 'PREVIOUS_YEAR',
  breakdown: null,
};

const today = () => new Date().toISOString().slice(0, 10);

/** Période effective d'une vue (préréglage relatif résolu aujourd'hui) */
export function rangeOf(state: AnalyticsViewState): { from: string; to: string } {
  if (state.preset === 'CUSTOM' && state.range) return state.range;
  return presetRange(state.preset === 'CUSTOM' ? 'LAST_12_MONTHS' : state.preset, today());
}

export const analyticsApi = {
  options: (locale: Locale) => api<AnalyticsOptions>(`${A}/options?locale=${locale}`),
  query: (state: AnalyticsViewState, locale: Locale) =>
    api<AnalyticsResult>(`${A}/query`, {
      method: 'POST',
      body: {
        range: rangeOf(state),
        filters: state.filters,
        compare: state.compare,
        breakdown: state.breakdown,
        locale,
      },
    }),
  module: (tab: AnalyticsTab, state: AnalyticsViewState, locale: Locale) =>
    api<AnalyticsModuleResult>(`${A}/module`, {
      method: 'POST',
      body: {
        tab,
        range: rangeOf(state),
        filters: state.filters,
        compare: state.compare,
        breakdown:
          state.breakdown && FILTER_DIMENSIONS_SET.has(state.breakdown) ? state.breakdown : null,
        locale,
      },
    }),
  /** Indicateurs choisis (vue d'ensemble) */
  pick: (codes: AnalyticsIndicatorCode[], state: AnalyticsViewState, locale: Locale) =>
    api<AnalyticsResult>(`${A}/query`, {
      method: 'POST',
      body: {
        range: rangeOf(state),
        filters: state.filters,
        compare: state.compare,
        indicators: codes,
        locale,
      },
    }),
  drilldown: (input: {
    indicator: AnalyticsIndicatorCode;
    range: { from: string; to: string };
    filters: AnalyticsFiltersInput;
    group: {
      dimension: AnalyticsDimension;
      key: string;
      secondary?: { dimension: AnalyticsDimension; key: string };
    } | null;
    locale: Locale;
  }) => api<AnalyticsDrilldown>(`${A}/drilldown`, { method: 'POST', body: input }),
  export: (format: 'XLSX' | 'PDF', state: AnalyticsViewState, locale: Locale) =>
    apiBlob(`${A}/export`, {
      method: 'POST',
      body: {
        format,
        query: {
          range: rangeOf(state),
          filters: state.filters,
          compare: state.compare,
          breakdown: state.breakdown,
          locale,
        },
      },
    }),
  views: () => api<AnalyticsView[]>(`${A}/views`),
  saveView: (
    id: string | null,
    body: { name: string; state: AnalyticsViewState; isDefault: boolean },
  ) =>
    api<AnalyticsView>(id ? `${A}/views/${id}` : `${A}/views`, {
      method: id ? 'PUT' : 'POST',
      body,
    }),
  deleteView: (id: string) => api<void>(`${A}/views/${id}`, { method: 'DELETE' }),
  layout: () => api<AnalyticsLayout>(`${A}/layout`),
  saveLayout: (layout: AnalyticsLayout) =>
    api<AnalyticsLayout>(`${A}/layout`, { method: 'PUT', body: layout }),
  targets: () => api<AnalyticsTarget[]>(`${A}/targets`),
  saveTarget: (id: string | null, body: AnalyticsTargetInput) =>
    api<AnalyticsTarget>(id ? `${A}/targets/${id}` : `${A}/targets`, {
      method: id ? 'PUT' : 'POST',
      body,
    }),
  deleteTarget: (id: string) => api<void>(`${A}/targets/${id}`, { method: 'DELETE' }),
};

export function useLocaleCode(): Locale {
  const locale = useLocale();
  return locale === 'en' || locale === 'ar' ? locale : 'fr';
}

/** Formatage d'une valeur selon l'unité de l'indicateur */
export function useAnalyticsFormat() {
  const locale = useLocale();
  const number = (decimals: number, min = 0) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: decimals, minimumFractionDigits: min });
  const suffix: Record<string, Record<string, string>> = {
    fr: { DAYS: ' j', HOURS: ' h', YEARS: ' ans' },
    en: { DAYS: ' d', HOURS: ' h', YEARS: ' yrs' },
    ar: { DAYS: ' ي', HOURS: ' س', YEARS: ' سنة' },
  };
  const value = (
    r: Pick<AnalyticsIndicatorResult, 'unit' | 'decimals'> & { currency?: string | null },
    v: number | null | undefined,
  ): string => {
    if (v === null || v === undefined) return '—';
    const n = number(r.decimals, r.unit === 'PERCENT' ? Math.min(1, r.decimals) : 0).format(v);
    if (r.unit === 'PERCENT') return `${n} %`;
    if (r.unit === 'AMOUNT') return r.currency ? `${n} ${r.currency}` : n;
    return `${n}${suffix[locale]?.[r.unit] ?? suffix['fr']![r.unit] ?? ''}`;
  };
  /** Écart signé (points pour un pourcentage) */
  const change = (r: Pick<AnalyticsIndicatorResult, 'unit' | 'decimals'>, v: number) => {
    const sign = v > 0 ? '+' : v < 0 ? '−' : '';
    const n = number(r.decimals).format(Math.abs(v));
    return r.unit === 'PERCENT' ? `${sign}${n} pt` : `${sign}${n}`;
  };
  const percent = (v: number) =>
    `${v > 0 ? '+' : v < 0 ? '−' : ''}${number(1).format(Math.abs(v))} %`;
  const month = (m: string) =>
    new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(
      new Date(`${m}-01T00:00:00Z`),
    );
  return { value, change, percent, month };
}
