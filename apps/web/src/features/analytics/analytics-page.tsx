'use client';

import {
  ANALYTICS_PERIOD_PRESETS,
  ANALYTICS_TABS,
  SENSITIVE_DIMENSIONS,
  type AnalyticsDimension,
  type AnalyticsFilters,
  type AnalyticsIndicatorCode,
  type AnalyticsLayout,
  type AnalyticsOptions,
  type AnalyticsTab,
  type AnalyticsView,
  type AnalyticsViewState,
  orderIndicators,
  tabIndicators,
} from '@ghr/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  FileDown,
  FileSpreadsheet,
  Filter,
  LayoutGrid,
  Save,
  Settings2,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { PageHeader } from '@/features/shared/ui';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { cn } from '@/lib/utils';
import {
  DEFAULT_STATE,
  EMPTY_FILTERS,
  analyticsApi,
  analyticsKeys,
  rangeOf,
  useAnalyticsFormat,
  useLocaleCode,
} from './api';
import { Sparkline } from './charts';
import { CardSkeleton, DeltaPill, filterChoices, useGroupLabel } from './components';
import { ModuleTab, tabDomain } from './module-tab';
import { TargetsPanel } from './targets';
import { DOMAIN_STYLE, inkOn, tint } from './theme';

const FILTER_FIELDS: [keyof AnalyticsFilters, AnalyticsDimension][] = [
  ['companyIds', 'COMPANY'],
  ['countryCodes', 'COUNTRY'],
  ['establishmentIds', 'ESTABLISHMENT'],
  ['orgUnitIds', 'ORG_UNIT'],
  ['jobIds', 'JOB'],
  ['contractTypeIds', 'CONTRACT_TYPE'],
  ['genders', 'GENDER'],
  ['ageBands', 'AGE_BAND'],
  ['seniorityBands', 'SENIORITY_BAND'],
];
const COMPARES = ['PREVIOUS_YEAR', 'PREVIOUS_PERIOD', 'NONE'] as const;
type PageTab = 'overview' | AnalyticsTab | 'targets';
/** Indicateurs repris dans la vue d'ensemble, par onglet */
const OVERVIEW_COUNT = 3;

// ---------------------------------------------------------------------------
// Filtres (dialogue) et vues enregistrées
// ---------------------------------------------------------------------------
function FiltersDialog({
  options,
  filters,
  onApply,
  onClose,
}: {
  options: AnalyticsOptions;
  filters: AnalyticsFilters;
  onApply: (f: AnalyticsFilters) => void;
  onClose: () => void;
}) {
  const t = useTranslations('analytics');
  const label = useGroupLabel(options);
  const [draft, setDraft] = useState<AnalyticsFilters>(filters);
  const fields = FILTER_FIELDS.filter(
    ([, d]) => options.sensitiveFilters || !SENSITIVE_DIMENSIONS.includes(d),
  );
  const toggle = (key: keyof AnalyticsFilters, id: string) =>
    setDraft((cur) => {
      const list = cur[key] as string[];
      return { ...cur, [key]: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] };
    });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        closeLabel={t('close')}
        title={t('filters.title')}
        description={t('filters.intro')}
        className="max-w-3xl"
      >
        <div className="grid max-h-[60vh] gap-5 overflow-y-auto pe-1 sm:grid-cols-2">
          {fields.map(([key, dimension]) => {
            const choices = filterChoices(dimension, options, label);
            if (!choices.length) return null;
            const scoped =
              (key === 'establishmentIds' || key === 'orgUnitIds') && draft.companyIds.length
                ? choices.filter((c) =>
                    draft.companyIds.includes(
                      (c as { companyId?: string }).companyId ?? draft.companyIds[0]!,
                    ),
                  )
                : choices;
            const short = scoped.length <= 8 && !scoped.some((c) => c.depth);
            return (
              <fieldset key={key} className="space-y-2">
                <legend className="text-sm font-semibold text-foreground">
                  {t(`dimensions.${dimension}`)}
                </legend>
                {short ? (
                  <div className="flex flex-wrap gap-1.5">
                    {scoped.map((c) => {
                      const on = (draft[key] as string[]).includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggle(key, c.id)}
                          className={cn(
                            'rounded-full border px-3 py-1 text-xs transition-colors',
                            on
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'bg-card text-foreground hover:bg-muted',
                          )}
                        >
                          {c.label}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border p-2">
                    {scoped.map((c) => (
                      <label
                        key={c.id}
                        className="flex items-center gap-2 rounded-md px-1 py-0.5 text-sm hover:bg-muted"
                        style={
                          c.depth ? { paddingInlineStart: `${c.depth * 12 + 4}px` } : undefined
                        }
                      >
                        <input
                          type="checkbox"
                          checked={(draft[key] as string[]).includes(c.id)}
                          onChange={() => toggle(key, c.id)}
                        />
                        <span className="truncate">{c.label}</span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setDraft(EMPTY_FILTERS)}>
            {t('filters.clear')}
          </Button>
          <Button
            onClick={() => {
              onApply(draft);
              onClose();
            }}
          >
            {t('filters.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SaveViewDialog({
  state,
  current,
  onClose,
}: {
  state: AnalyticsViewState;
  current: AnalyticsView | null;
  onClose: (saved?: AnalyticsView) => void;
}) {
  const t = useTranslations('analytics.views');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [name, setName] = useState(current?.name ?? '');
  const [isDefault, setIsDefault] = useState(current?.isDefault ?? false);
  const [replace, setReplace] = useState(!!current);
  const save = useMutation({
    mutationFn: () =>
      analyticsApi.saveView(replace && current ? current.id : null, { name, state, isDefault }),
    onSuccess: (view) => {
      void queryClient.invalidateQueries({ queryKey: analyticsKeys.views });
      toast.success(t('saved'));
      onClose(view);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent closeLabel={t('close')} title={t('saveTitle')} description={t('saveIntro')}>
        <div className="space-y-3">
          {current && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => setReplace(e.target.checked)}
              />
              {t('replace', { name: current.name })}
            </label>
          )}
          <Field id="av-name" label={t('name')}>
            <Input
              id="av-name"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            {t('isDefault')}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            {t('cancel')}
          </Button>
          <Button disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Barre de contrôle : pastilles de période et de comparaison
// ---------------------------------------------------------------------------
function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-wrap gap-1 rounded-xl bg-muted p-1"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
            value === o.value
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vue d'ensemble : une tuile par module, ses indicateurs clés ; clic = onglet du module
// ---------------------------------------------------------------------------
function Overview({
  tabs,
  state,
  allowed,
  onOpen,
}: {
  tabs: AnalyticsTab[];
  state: AnalyticsViewState;
  allowed: ReadonlySet<AnalyticsIndicatorCode>;
  onOpen: (tab: AnalyticsTab) => void;
}) {
  const t = useTranslations('analytics');
  const f = useAnalyticsFormat();
  const locale = useLocaleCode();
  const leads = Object.fromEntries(
    tabs.map((tab) => [
      tab,
      tabIndicators(tab)
        .filter((c) => allowed.has(c))
        .slice(0, OVERVIEW_COUNT),
    ]),
  ) as Record<AnalyticsTab, AnalyticsIndicatorCode[]>;
  const codes = Object.values(leads).flat();
  const result = useQuery({
    queryKey: [...analyticsKeys.query(state, locale), 'overview', codes],
    queryFn: () => analyticsApi.pick(codes, state, locale),
    enabled: codes.length > 0,
    placeholderData: keepPreviousData,
  });
  const byCode = new Map((result.data?.indicators ?? []).map((r) => [r.code, r]));
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {tabs.map((tab) => {
        const domain = tabDomain(tab);
        const { color, icon: Icon } = DOMAIN_STYLE[domain];
        const results = leads[tab].flatMap((c) => {
          const r = byCode.get(c);
          return r ? [r] : [];
        });
        const lead = results[0];
        const alerts = results.filter((r) => r.target?.status === 'ALERT').length;
        const count = tabIndicators(tab).filter((c) => allowed.has(c)).length;
        return (
          <button
            key={tab}
            type="button"
            onClick={() => onOpen(tab)}
            className="group flex flex-col gap-4 overflow-hidden rounded-2xl border p-5 text-start transition-shadow hover:shadow-[0_10px_32px_-14px_var(--c)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--c)]"
            style={
              {
                '--c': color,
                background: `linear-gradient(160deg, ${tint(color, 13)}, var(--color-card) 70%)`,
              } as CSSProperties
            }
          >
            <div className="flex items-center gap-3">
              <span
                className="grid size-10 shrink-0 place-items-center rounded-xl shadow-sm"
                style={{ background: color, color: inkOn(domain) }}
              >
                <Icon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold leading-snug text-foreground">
                  {t(`tabs.${tab}`)}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {t('overview.count', { count })}
                </span>
              </span>
              {alerts > 0 && (
                <Badge tone="destructive">{t('overview.alerts', { count: alerts })}</Badge>
              )}
              <ArrowRight
                className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180"
                aria-hidden
              />
            </div>
            {!result.data ? (
              <div className="h-24 animate-pulse rounded-xl bg-muted/50" aria-hidden />
            ) : (
              <>
                <dl className="divide-y divide-border/70">
                  {results.map((r) => (
                    <div key={r.code} className="flex items-center gap-3 py-1.5">
                      <dt className="min-w-0 flex-1 text-sm text-muted-foreground">
                        {t(`indicators.${r.code}`)}
                      </dt>
                      <dd className="min-w-16 text-end text-base font-semibold tabular-nums tracking-tight text-foreground">
                        {r.multiCurrency ? '—' : f.value(r, r.value)}
                      </dd>
                      <dd className="w-20 text-end">
                        <DeltaPill r={r} compact />
                      </dd>
                    </div>
                  ))}
                </dl>
                {lead && lead.series.length > 1 && (
                  <Sparkline
                    values={lead.series.map((s) => s.value)}
                    color={color}
                    height={36}
                    label={t('card.trend', { name: t(`indicators.${lead.code}`) })}
                  />
                )}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export function AnalyticsPage() {
  const t = useTranslations('analytics');
  const locale = useLocaleCode();
  const f = useAnalyticsFormat();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [state, setState] = useState<AnalyticsViewState>(DEFAULT_STATE);
  const [viewId, setViewId] = useState<string | null>(null);
  const [initialised, setInitialised] = useState(false);
  const [tab, setTab] = useState<PageTab>('overview');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [customize, setCustomize] = useState(false);
  const [draftLayout, setDraftLayout] = useState<AnalyticsLayout | null>(null);
  const [exporting, setExporting] = useState(false);

  const options = useQuery({
    queryKey: analyticsKeys.options(locale),
    queryFn: () => analyticsApi.options(locale),
  });
  const views = useQuery({ queryKey: analyticsKeys.views, queryFn: analyticsApi.views });
  const layout = useQuery({ queryKey: analyticsKeys.layout, queryFn: analyticsApi.layout });
  // Vue par défaut de l'utilisateur, appliquée une fois à l'ouverture
  useEffect(() => {
    if (initialised || !views.data) return;
    const preferred = views.data.find((v) => v.isDefault);
    if (preferred) {
      setState(preferred.state);
      setViewId(preferred.id);
    }
    setInitialised(true);
  }, [views.data, initialised]);

  const update = (patch: Partial<AnalyticsViewState>) => {
    setState((cur) => ({ ...cur, ...patch }));
    setViewId(null);
  };
  const allowed = new Set(options.data?.indicators ?? []);
  const tabs = ANALYTICS_TABS.filter((x) => tabIndicators(x).some((c) => allowed.has(c)));
  const currentLayout = draftLayout ?? layout.data ?? { order: [], hidden: [] };
  const saveLayout = useMutation({
    mutationFn: (l: AnalyticsLayout) => analyticsApi.saveLayout(l),
    onSuccess: (l) => {
      queryClient.setQueryData(analyticsKeys.layout, l);
      setDraftLayout(null);
      setCustomize(false);
      toast.success(t('customize.saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const deleteView = useMutation({
    mutationFn: (id: string) => analyticsApi.deleteView(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: analyticsKeys.views });
      setViewId(null);
      toast.success(t('views.deleted'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const fullOrder = () => orderIndicators([...allowed], { ...currentLayout, hidden: [] }).visible;
  const move = (code: AnalyticsIndicatorCode, visible: AnalyticsIndicatorCode[], step: -1 | 1) => {
    const i = visible.indexOf(code);
    const other = visible[i + step];
    if (!other) return;
    const order = fullOrder();
    const a = order.indexOf(code);
    const b = order.indexOf(other);
    [order[a], order[b]] = [order[b]!, order[a]!];
    setDraftLayout({ order, hidden: currentLayout.hidden });
  };
  const toggleHidden = (code: AnalyticsIndicatorCode) => {
    const hiddenNow = currentLayout.hidden.includes(code)
      ? currentLayout.hidden.filter((c) => c !== code)
      : [...currentLayout.hidden, code];
    setDraftLayout({ order: fullOrder(), hidden: hiddenNow });
  };
  const doExport = async (format: 'XLSX' | 'PDF') => {
    setExporting(true);
    try {
      const { blob, fileName } = await analyticsApi.export(format, state, locale);
      saveAs(blob, fileName);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(false);
    }
  };
  const groupLabel = useGroupLabel(options.data);
  const activeFilters = FILTER_FIELDS.flatMap(([key, dimension]) =>
    (state.filters[key] as string[]).map((id) => ({ key, dimension, id })),
  );
  const range = rangeOf(state);
  const moduleTab = tab !== 'overview' && tab !== 'targets' ? tab : null;
  const hiddenHere = moduleTab
    ? currentLayout.hidden.filter((c) => tabIndicators(moduleTab).includes(c))
    : [];

  const tabButton = (value: PageTab, label: string, icon: ReactNode, color?: string) => (
    <button
      key={value}
      type="button"
      role="tab"
      aria-selected={tab === value}
      onClick={() => setTab(value)}
      className={cn(
        'inline-flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors',
        tab === value
          ? 'text-foreground shadow-sm'
          : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
      style={
        tab === value
          ? {
              background: color ? tint(color, 16) : 'var(--color-card)',
              ...(color ? { borderColor: color } : {}),
            }
          : undefined
      }
    >
      {icon}
      {label}
    </button>
  );

  let content: ReactNode;
  if (!initialised || !options.data)
    content = (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <CardSkeleton key={i} className="h-48" />
        ))}
      </div>
    );
  else if (tab === 'overview')
    content = tabs.length ? (
      <Overview tabs={tabs} state={state} allowed={allowed} onOpen={setTab} />
    ) : (
      <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
        {t('empty')}
      </p>
    );
  else if (tab === 'targets') content = <TargetsPanel options={options.data} />;
  else
    content = (
      <>
        <ModuleTab
          key={tab}
          tab={tab}
          state={state}
          options={options.data}
          layout={currentLayout}
          onBreakdown={(d) => update({ breakdown: d })}
          headerAction={
            customize ? (
              <div className="flex shrink-0 flex-wrap gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDraftLayout({ order: [], hidden: [] })}
                >
                  {t('customize.reset')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDraftLayout(null);
                    setCustomize(false);
                  }}
                >
                  {t('customize.cancel')}
                </Button>
                <Button
                  size="sm"
                  disabled={saveLayout.isPending}
                  onClick={() => saveLayout.mutate(currentLayout)}
                >
                  {t('customize.save')}
                </Button>
              </div>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setCustomize(true)}>
                <Settings2 className="size-4" aria-hidden />
                {t('customize.button')}
              </Button>
            )
          }
          {...(customize
            ? {
                customize: (code: AnalyticsIndicatorCode, visible: AnalyticsIndicatorCode[]) => (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('customize.up')}
                      onClick={() => move(code, visible, -1)}
                    >
                      <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('customize.down')}
                      onClick={() => move(code, visible, 1)}
                    >
                      <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('customize.hide')}
                      onClick={() => toggleHidden(code)}
                    >
                      <EyeOff className="size-4" aria-hidden />
                    </Button>
                  </>
                ),
              }
            : {})}
        />
        {customize && hiddenHere.length > 0 && (
          <section className="space-y-3 rounded-2xl border border-dashed p-4">
            <h2 className="text-sm font-semibold text-foreground">{t('customize.hidden')}</h2>
            <div className="flex flex-wrap gap-2">
              {hiddenHere.map((code) => (
                <Button key={code} size="sm" variant="outline" onClick={() => toggleHidden(code)}>
                  <Eye className="size-4" aria-hidden />
                  {t(`indicators.${code}`)}
                </Button>
              ))}
            </div>
          </section>
        )}
      </>
    );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <>
            <Button variant="outline" disabled={exporting} onClick={() => void doExport('XLSX')}>
              <FileSpreadsheet className="size-4" aria-hidden />
              {t('export.xlsx')}
            </Button>
            <Button variant="outline" disabled={exporting} onClick={() => void doExport('PDF')}>
              <FileDown className="size-4" aria-hidden />
              {t('export.pdf')}
            </Button>
          </>
        }
      />

      {/* Barre de contrôle : reste visible sous l'en-tête pendant le défilement */}
      <div className="sticky top-14 z-10 space-y-3 rounded-2xl border bg-card p-3 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label={t('period.label')}
            value={state.preset}
            options={ANALYTICS_PERIOD_PRESETS.map((p) => ({
              value: p,
              label: t(`period.short.${p}`),
            }))}
            onChange={(preset) =>
              update({ preset, range: preset === 'CUSTOM' ? rangeOf(state) : null })
            }
          />
          {state.preset === 'CUSTOM' && (
            <div className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor="an-from">
                {t('period.from')}
              </label>
              <Input
                id="an-from"
                type="month"
                className="h-8 w-36"
                value={range.from}
                onChange={(e) =>
                  e.target.value && update({ range: { ...range, from: e.target.value } })
                }
              />
              <span className="text-muted-foreground" aria-hidden>
                →
              </span>
              <label className="sr-only" htmlFor="an-to">
                {t('period.to')}
              </label>
              <Input
                id="an-to"
                type="month"
                className="h-8 w-36"
                value={range.to}
                onChange={(e) =>
                  e.target.value && update({ range: { ...range, to: e.target.value } })
                }
              />
            </div>
          )}
          <Segmented
            label={t('compare.label')}
            value={state.compare}
            options={COMPARES.map((c) => ({ value: c, label: t(`compare.short.${c}`) }))}
            onChange={(compare) => update({ compare })}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={!options.data}
            onClick={() => setFiltersOpen(true)}
          >
            <Filter className="size-4" aria-hidden />
            {t('filters.button')}
            {activeFilters.length > 0 && <Badge tone="brand">{activeFilters.length}</Badge>}
          </Button>
          <div className="ms-auto flex items-center gap-1.5">
            <Select
              id="an-view"
              className="h-8 w-auto max-w-[12rem]"
              aria-label={t('views.label')}
              value={viewId ?? ''}
              onChange={(e) => {
                const v = views.data?.find((x) => x.id === e.target.value);
                if (v) {
                  setState(v.state);
                  setViewId(v.id);
                } else setViewId(null);
              }}
            >
              <option value="">{t('views.none')}</option>
              {views.data?.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {v.isDefault ? ` (${t('views.default')})` : ''}
                </option>
              ))}
            </Select>
            <Button variant="outline" size="sm" onClick={() => setSaveOpen(true)}>
              <Save className="size-4" aria-hidden />
              {t('views.save')}
            </Button>
            {viewId && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('views.delete')}
                onClick={() => deleteView.mutate(viewId)}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
          <span>{t('period.summary', { from: f.month(range.from), to: f.month(range.to) })}</span>
          {activeFilters.map((a) => (
            <span
              key={`${a.key}-${a.id}`}
              className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-0.5 text-foreground"
            >
              {t(`dimensions.${a.dimension}`)} : {groupLabel(a.dimension, a.id)}
              <button
                type="button"
                aria-label={t('filters.remove')}
                className="rounded-full hover:bg-card"
                onClick={() =>
                  update({
                    filters: {
                      ...state.filters,
                      [a.key]: (state.filters[a.key] as string[]).filter((x) => x !== a.id),
                    },
                  })
                }
              >
                <X className="size-3" aria-hidden />
              </button>
            </span>
          ))}
          {activeFilters.length > 0 && (
            <button
              type="button"
              className="text-link hover:underline"
              onClick={() => update({ filters: EMPTY_FILTERS })}
            >
              {t('filters.clear')}
            </button>
          )}
        </div>
      </div>

      {/* Onglets : vue d'ensemble, un par module, objectifs */}
      <div className="flex items-center gap-2">
        <div
          role="tablist"
          aria-label={t('title')}
          className="flex flex-1 gap-1.5 overflow-x-auto pb-1"
        >
          {tabButton('overview', t('tabs.overview'), <LayoutGrid className="size-4" aria-hidden />)}
          {tabs.map((x) => {
            const { color, icon: Icon } = DOMAIN_STYLE[tabDomain(x)];
            return tabButton(
              x,
              t(`tabs.${x}`),
              <Icon className="size-4" style={{ color }} aria-hidden />,
              color,
            );
          })}
          {tabButton('targets', t('tabs.targets'), <Target className="size-4" aria-hidden />)}
        </div>
      </div>

      {content}

      {filtersOpen && options.data && (
        <FiltersDialog
          options={options.data}
          filters={state.filters}
          onApply={(filters) => update({ filters })}
          onClose={() => setFiltersOpen(false)}
        />
      )}
      {saveOpen && (
        <SaveViewDialog
          state={state}
          current={views.data?.find((v) => v.id === viewId) ?? null}
          onClose={(saved) => {
            setSaveOpen(false);
            if (saved) setViewId(saved.id);
          }}
        />
      )}
    </div>
  );
}
