'use client';

import {
  AGE_BANDS,
  HIGH_POTENTIAL_BOXES,
  type AnalyticsChartResult,
  type AnalyticsDimension,
  type AnalyticsDomain,
  type AnalyticsIndicatorCode,
  type AnalyticsLayout,
  type AnalyticsOptions,
  type AnalyticsTab,
  type AnalyticsViewState,
  orderIndicators,
} from '@ghr/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { analyticsApi, analyticsKeys, useAnalyticsFormat, useLocaleCode } from './api';
import {
  BarList,
  FlowsChart,
  FunnelChart,
  MatrixChart,
  PyramidChart,
  ShareChart,
  TrendChart,
} from './charts';
import {
  CardSkeleton,
  ComparisonTable,
  DetailDialog,
  type DrillGroup,
  IndicatorCard,
  type Result,
  useGroupLabel,
} from './components';
import { DOMAIN_STYLE, inkOn, tint } from './theme';

/** Domaine qui donne sa couleur et son icône à l'onglet */
export const tabDomain = (tab: AnalyticsTab): AnalyticsDomain =>
  tab === 'PEOPLE' ? 'WORKFORCE' : tab;

const WOMEN = 'var(--viz-absence)';
const MEN = 'var(--viz-people)';

// ---------------------------------------------------------------------------
// Une analyse (graphique) d'un module
// ---------------------------------------------------------------------------
function ChartCard({
  chart,
  byCode,
  color,
  options,
  compare,
  onDrill,
}: {
  chart: AnalyticsChartResult;
  byCode: Map<AnalyticsIndicatorCode, Result>;
  color: string;
  options: AnalyticsOptions | undefined;
  compare: AnalyticsViewState['compare'];
  onDrill: (indicator: AnalyticsIndicatorCode, group: DrillGroup) => void;
}) {
  const t = useTranslations('analytics');
  const f = useAnalyticsFormat();
  const label = useGroupLabel(options);
  const r = byCode.get(chart.indicator);
  if (!r) return null;
  const fmt = (v: number | null) => f.value(r, v);
  const dimension = chart.dimension as AnalyticsDimension | null;
  const rows = chart.groups.map((g) => ({
    key: g.key,
    label: dimension ? label(dimension, g.key, g.label) : g.label,
    value: g.value,
  }));
  const drill = (key: string, secondary?: DrillGroup['secondary']) =>
    dimension && onDrill(chart.indicator, { dimension, key, ...(secondary ? { secondary } : {}) });
  const reference =
    compare === 'NONE'
      ? null
      : t(compare === 'PREVIOUS_YEAR' ? 'detail.previousYear' : 'detail.previousPeriod');
  let body: ReactNode = null;
  let caption: string | null = null;
  switch (chart.kind) {
    case 'TREND':
      body =
        r.series.length > 1 ? (
          <TrendChart
            series={r.series}
            format={fmt}
            monthLabel={f.month}
            labels={{ current: t('detail.period'), reference }}
            color={color}
            integer={r.unit === 'COUNT'}
          />
        ) : null;
      break;
    case 'FLOWS': {
      const second = byCode.get(chart.code === 'HIRES_EXITS' ? 'EXITS' : chart.indicator);
      body =
        second && r.series.length > 0 ? (
          <FlowsChart
            months={r.series.map((s) => s.month)}
            a={{
              label: t(`indicators.${r.code}`),
              color: MEN,
              values: r.series.map((s) => s.value),
            }}
            b={{
              label: t(`indicators.${second.code}`),
              color: WOMEN,
              values: second.series.map((s) => s.value),
            }}
            monthLabel={f.month}
          />
        ) : null;
      break;
    }
    case 'BARS':
      body = rows.some((x) => x.value) ? (
        <BarList rows={rows} format={fmt} color={color} onSelect={(k) => drill(k)} />
      ) : null;
      if (chart.code === 'SALARY_BY_GENDER') {
        const women = chart.groups.find((g) => g.key === 'FEMALE')?.value;
        const men = chart.groups.find((g) => g.key === 'MALE')?.value;
        if (women && men)
          caption = t('charts.payGap', { gap: f.percent(((men - women) / men) * 100) });
      }
      break;
    case 'SHARE':
      body = !rows.some((x) => (x.value ?? 0) > 0) ? null : (
        <ShareChart
          rows={rows}
          format={fmt}
          othersLabel={t('charts.others')}
          onSelect={(k) => drill(k)}
        />
      );
      break;
    case 'PYRAMID': {
      const at = (age: string, gender: string) =>
        chart.groups.find((g) => g.key === age && g.secondaryKey === gender)?.value ?? 0;
      const pyramid = AGE_BANDS.map((age) => ({
        key: age,
        label: label('AGE_BAND', age),
        left: at(age, 'FEMALE'),
        right: at(age, 'MALE'),
      }));
      body = pyramid.some((p) => p.left || p.right) ? (
        <PyramidChart
          rows={pyramid}
          left={{ label: t('codes.FEMALE'), color: WOMEN }}
          right={{ label: t('codes.MALE'), color: MEN }}
          onSelect={(age, side) =>
            drill(age, { dimension: 'GENDER', key: side === 'left' ? 'FEMALE' : 'MALE' })
          }
        />
      ) : null;
      break;
    }
    case 'MATRIX': {
      const counts = new Map(chart.groups.map((g) => [g.key, g.value ?? 0]));
      body = [...counts.values()].some(Boolean) ? (
        <MatrixChart
          counts={counts}
          color={color}
          highlight={HIGH_POTENTIAL_BOXES}
          labels={{
            performance: t('charts.performance'),
            potential: t('charts.potential'),
            box: (n) => t('values.box', { value: String(n) }),
          }}
          onSelect={(k) => drill(k)}
        />
      ) : null;
      caption = t('charts.matrixHint');
      break;
    }
    case 'FUNNEL':
      body = (
        <FunnelChart
          rows={rows.filter((x) => x.key !== '_')}
          color={color}
          passLabel={(pct) => t('charts.pass', { pct })}
        />
      );
      break;
  }
  return (
    <section className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
      <div className="space-y-0.5">
        <h3 className="text-base font-semibold text-foreground">{t(`charts.${chart.code}`)}</h3>
        <p className="text-xs text-muted-foreground">{t(`indicators.${chart.indicator}`)}</p>
      </div>
      {body ?? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t('charts.empty')}</p>
      )}
      {caption && body && <p className="text-xs text-muted-foreground">{caption}</p>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Onglet d'un module
// ---------------------------------------------------------------------------
export function ModuleTab({
  tab,
  state,
  options,
  layout,
  customize,
  onBreakdown,
  headerAction,
}: {
  tab: AnalyticsTab;
  state: AnalyticsViewState;
  options: AnalyticsOptions | undefined;
  layout: AnalyticsLayout;
  /** Commandes de personnalisation d'une carte (mode « personnaliser ») */
  customize?: (code: AnalyticsIndicatorCode, visible: AnalyticsIndicatorCode[]) => ReactNode;
  onBreakdown: (d: AnalyticsDimension) => void;
  /** Action à droite de l'en-tête (personnaliser) */
  headerAction?: ReactNode;
}) {
  const t = useTranslations('analytics');
  const locale = useLocaleCode();
  const errorMessage = useApiErrorMessage();
  const domain = tabDomain(tab);
  const { color, icon: Icon } = DOMAIN_STYLE[domain];
  const [detail, setDetail] = useState<{
    code: AnalyticsIndicatorCode;
    group: DrillGroup | null;
  } | null>(null);
  const result = useQuery({
    queryKey: analyticsKeys.module(tab, state, locale),
    queryFn: () => analyticsApi.module(tab, state, locale),
    placeholderData: keepPreviousData,
  });
  const byCode = new Map((result.data?.indicators ?? []).map((r) => [r.code, r]));
  const { visible } = orderIndicators([...byCode.keys()], layout);
  const detailResult = detail ? byCode.get(detail.code) : undefined;
  return (
    <div className="space-y-8">
      <header
        className="flex flex-wrap items-center gap-4 rounded-2xl border p-5"
        style={{ background: `linear-gradient(120deg, ${tint(color, 14)}, var(--color-card) 65%)` }}
      >
        <span
          className="grid size-12 place-items-center rounded-2xl shadow-sm"
          style={{ background: color, color: inkOn(domain) }}
        >
          <Icon className="size-6" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-xl font-semibold text-foreground">{t(`tabs.${tab}`)}</h2>
          <p className="max-w-3xl text-sm text-muted-foreground">{t(`tabIntro.${tab}`)}</p>
        </div>
        {headerAction}
        {result.isFetching && (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden />
            {t('loading')}
          </span>
        )}
      </header>

      {result.error && <p className="text-sm text-destructive">{errorMessage(result.error)}</p>}

      <section className="space-y-3" aria-labelledby={`an-kpi-${tab}`}>
        <h3 id={`an-kpi-${tab}`} className="text-base font-semibold text-foreground">
          {t('sections.indicators')}
        </h3>
        {!result.data ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : visible.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {visible.map((code) => (
              <IndicatorCard
                key={code}
                r={byCode.get(code)!}
                compare={state.compare}
                onOpen={() => setDetail({ code, group: null })}
                customize={customize?.(code, visible)}
              />
            ))}
          </div>
        ) : (
          <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            {t('empty')}
          </p>
        )}
      </section>

      {result.data && result.data.charts.length > 0 && (
        <section className="space-y-3" aria-labelledby={`an-charts-${tab}`}>
          <h3 id={`an-charts-${tab}`} className="text-base font-semibold text-foreground">
            {t('sections.analyses')}
          </h3>
          <div className="grid gap-4 lg:grid-cols-2">
            {result.data.charts.map((chart) => (
              <ChartCard
                key={chart.code}
                chart={chart}
                byCode={byCode}
                color={color}
                options={options}
                compare={state.compare}
                onDrill={(code, group) => setDetail({ code, group })}
              />
            ))}
          </div>
        </section>
      )}

      {result.data && (
        <ComparisonTable
          results={visible.map((c) => byCode.get(c)!).filter(Boolean)}
          state={state}
          options={options}
          onBreakdown={onBreakdown}
        />
      )}

      {result.data &&
        (result.data.unavailable.length > 0 || result.data.unavailableCharts.length > 0) && (
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t('unavailableModule', {
              count: result.data.unavailable.length + result.data.unavailableCharts.length,
            })}
          </p>
        )}

      {detail && detailResult && (
        <DetailDialog
          r={detailResult}
          state={state}
          options={options}
          initialGroup={detail.group}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}
