'use client';

import {
  REPORT_AGGREGATES,
  REPORT_DATASETS,
  REPORT_PERIOD_PRESETS,
  type Report,
  type ReportAggregate,
  type ReportCatalog,
  type ReportDataset,
  type ReportDefinition,
  type ReportDefinitionInput,
  type ReportFilter,
  type ReportMeasure,
  type ReportOperator,
  datasetDefinition,
  reportDefinitionSchema,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Save, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { tint } from '@/features/analytics/theme';
import { PageHeader } from '@/features/shared/ui';
import { useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { cn } from '@/lib/utils';
import { DATASET_STYLE, reportKeys, reportsApi } from './api';
import { ReportResultView, useReportLabels } from './result';

type Field_ = ReportCatalog['datasets'][number]['fields'][number];
const OPS_BY_TYPE: Record<string, ReportOperator[]> = {
  TEXT: ['CONTAINS', 'EQ', 'NEQ', 'IN', 'EMPTY', 'NOT_EMPTY'],
  ENUM: ['IN', 'NOT_IN', 'EQ', 'NEQ', 'EMPTY', 'NOT_EMPTY'],
  NUMBER: ['EQ', 'NEQ', 'GT', 'GTE', 'LT', 'LTE', 'BETWEEN', 'EMPTY', 'NOT_EMPTY'],
  AMOUNT: ['GT', 'GTE', 'LT', 'LTE', 'BETWEEN', 'EMPTY', 'NOT_EMPTY'],
  DATE: ['NEXT_DAYS', 'LAST_DAYS', 'GTE', 'LTE', 'BETWEEN', 'EMPTY', 'NOT_EMPTY'],
  BOOLEAN: ['EQ'],
};
const NO_VALUE: ReportOperator[] = ['EMPTY', 'NOT_EMPTY'];

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Valeur d'un filtre selon le type du champ et l'opérateur */
function FilterValue({
  field,
  filter,
  onChange,
  valueLabel,
}: {
  field: Field_ | undefined;
  filter: ReportFilter;
  onChange: (f: ReportFilter) => void;
  valueLabel: (code: string, v: string) => string;
}) {
  const t = useTranslations('reports');
  if (!field || NO_VALUE.includes(filter.op)) return null;
  const inputType =
    field.type === 'DATE' && !['NEXT_DAYS', 'LAST_DAYS'].includes(filter.op)
      ? 'date'
      : field.type === 'NUMBER' ||
          field.type === 'AMOUNT' ||
          ['NEXT_DAYS', 'LAST_DAYS'].includes(filter.op)
        ? 'number'
        : 'text';
  const parse = (v: string) => (inputType === 'number' ? (v === '' ? null : Number(v)) : v);
  if (field.type === 'BOOLEAN')
    return (
      <Select
        aria-label={t('filters.value')}
        value={String(filter.value ?? true)}
        onChange={(e) => onChange({ ...filter, value: e.target.value === 'true' })}
      >
        <option value="true">{t('yes')}</option>
        <option value="false">{t('no')}</option>
      </Select>
    );
  if (field.type === 'ENUM' && (filter.op === 'IN' || filter.op === 'NOT_IN'))
    return (
      <div className="flex flex-wrap gap-1">
        {(field.values ?? []).map((v) => {
          const on = filter.values.includes(v);
          return (
            <button
              key={v}
              type="button"
              aria-pressed={on}
              onClick={() =>
                onChange({
                  ...filter,
                  values: on ? filter.values.filter((x) => x !== v) : [...filter.values, v],
                })
              }
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-xs',
                on ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
              )}
            >
              {valueLabel(field.code, v)}
            </button>
          );
        })}
      </div>
    );
  if (field.type === 'ENUM')
    return (
      <Select
        aria-label={t('filters.value')}
        value={String(filter.value ?? '')}
        onChange={(e) => onChange({ ...filter, value: e.target.value })}
      >
        <option value="" />
        {(field.values ?? []).map((v) => (
          <option key={v} value={v}>
            {valueLabel(field.code, v)}
          </option>
        ))}
      </Select>
    );
  if (filter.op === 'BETWEEN')
    return (
      <div className="flex items-center gap-1.5">
        {[0, 1].map((i) => (
          <Input
            key={i}
            type={inputType}
            aria-label={t(i ? 'filters.to' : 'filters.from')}
            value={String(filter.values[i] ?? '')}
            onChange={(e) => {
              const values = [...filter.values];
              values[i] = parse(e.target.value) ?? '';
              onChange({ ...filter, values });
            }}
          />
        ))}
      </div>
    );
  if (filter.op === 'IN')
    return (
      <Input
        aria-label={t('filters.value')}
        placeholder={t('filters.listHint')}
        value={filter.values.join('; ')}
        onChange={(e) =>
          onChange({
            ...filter,
            values: e.target.value
              .split(';')
              .map((x) => x.trim())
              .filter(Boolean),
          })
        }
      />
    );
  return (
    <div className="flex items-center gap-1.5">
      <Input
        type={inputType}
        aria-label={t('filters.value')}
        value={String(filter.value ?? '')}
        onChange={(e) => onChange({ ...filter, value: parse(e.target.value) })}
      />
      {['NEXT_DAYS', 'LAST_DAYS'].includes(filter.op) && (
        <span className="text-xs text-muted-foreground">{t('filters.days')}</span>
      )}
    </div>
  );
}

const emptyDefinition = (dataset: ReportDataset): ReportDefinitionInput => ({
  dataset,
  mode: 'LIST',
  columns:
    dataset === 'APPLICATIONS' ? ['REQUISITION', 'OPENING'] : ['EMPLOYEE_NUMBER', 'FULL_NAME'],
});

export function ReportBuilder({ id }: { id: string | null }) {
  const t = useTranslations('reports');
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const catalog = useQuery({ queryKey: reportKeys.catalog, queryFn: reportsApi.catalog });
  const existing = useQuery({
    queryKey: reportKeys.one(id ?? 'new'),
    queryFn: () => reportsApi.get(id!),
    enabled: !!id,
  });
  const labels = useReportLabels(catalog.data);
  const [draft, setDraft] = useState<ReportDefinitionInput | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [roles, setRoles] = useState<string[]>([]);
  useEffect(() => {
    if (draft) return;
    if (id && existing.data) {
      const r: Report = existing.data;
      setDraft(r.definition);
      setName(r.name);
      setDescription(r.description ?? '');
      setRoles(r.sharedRoles.map((x) => x.id));
    } else if (!id && catalog.data?.datasets[0])
      setDraft(emptyDefinition(catalog.data.datasets[0].code));
  }, [id, existing.data, catalog.data, draft]);

  const parsed = useMemo(() => (draft ? reportDefinitionSchema.safeParse(draft) : null), [draft]);
  const valid = parsed?.success ? parsed.data : null;
  const debounced = useDebounced(valid, 450);
  const preview = useQuery({
    queryKey: reportKeys.preview(debounced),
    queryFn: () => reportsApi.preview(debounced!),
    enabled: !!debounced,
    retry: false,
  });
  const save = useMutation({
    mutationFn: () =>
      reportsApi.save(id, {
        name,
        description: description.trim() || null,
        definition: valid!,
        sharedRoleIds: roles,
      }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: reportKeys.all });
      toast.success(t('saved'));
      router.push(`/app/reports/${r.id}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (!draft || !catalog.data)
    return <div className="h-64 animate-pulse rounded-2xl bg-muted/50" />;
  const d = draft;
  const set = (patch: Partial<ReportDefinitionInput>) => setDraft({ ...d, ...patch });
  const fields = labels.fieldsOf(d.dataset);
  const fieldOf = (c: string) => fields.find((f) => f.code === c);
  const fieldLabel = (c: string) => labels.field(c, fieldOf(c));
  const fieldOptions = (filter?: (f: Field_) => boolean) =>
    fields
      .filter((f) => !filter || filter(f))
      .map((f) => (
        <option key={f.code} value={f.code}>
          {fieldLabel(f.code)}
        </option>
      ));
  const columns = d.columns ?? [];
  const filters = (d.filters ?? []) as ReportFilter[];
  const measures = (d.measures ?? []) as ReportMeasure[];
  const groupBy = d.groupBy ?? [];
  const def = datasetDefinition(d.dataset);
  const numeric = (f: Field_) => f.type === 'NUMBER' || f.type === 'AMOUNT';
  const measureEditor = (m: ReportMeasure, onChange: (m: ReportMeasure) => void) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <Select
        aria-label={t('measures.fn')}
        value={m.fn}
        className="w-auto"
        onChange={(e) => {
          const fn = e.target.value as ReportAggregate;
          onChange({
            fn,
            field:
              fn === 'COUNT'
                ? m.field
                : m.field === '*'
                  ? (fields.find(numeric)?.code ?? '*')
                  : m.field,
          });
        }}
      >
        {REPORT_AGGREGATES.map((a) => (
          <option key={a} value={a}>
            {t(`aggregateNames.${a}`)}
          </option>
        ))}
      </Select>
      <Select
        aria-label={t('measures.field')}
        value={m.field}
        className="w-auto"
        onChange={(e) => onChange({ ...m, field: e.target.value })}
      >
        {m.fn === 'COUNT' && <option value="*">{t('measures.rows')}</option>}
        {fieldOptions((f) => (m.fn === 'SUM' || m.fn === 'AVG' ? numeric(f) : true))}
      </Select>
    </div>
  );
  const section = (title: string, children: React.ReactNode, hint?: string) => (
    <section className="space-y-3 rounded-2xl border bg-card p-4">
      <div>
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={id ? t('builder.editTitle') : t('builder.newTitle')}
        subtitle={t('builder.subtitle')}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => router.push(id ? `/app/reports/${id}` : '/app/reports')}
            >
              {t('cancel')}
            </Button>
            <Button
              disabled={!valid || !name.trim() || save.isPending}
              onClick={() => save.mutate()}
            >
              <Save className="size-4" aria-hidden />
              {t('save')}
            </Button>
          </>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="space-y-4">
          {section(
            t('builder.source'),
            <div className="grid grid-cols-2 gap-2">
              {REPORT_DATASETS.filter((x) => catalog.data.datasets.some((c) => c.code === x)).map(
                (x) => {
                  const { color, icon: Icon } = DATASET_STYLE[x];
                  const on = d.dataset === x;
                  return (
                    <button
                      key={x}
                      type="button"
                      aria-pressed={on}
                      onClick={() => !on && setDraft(emptyDefinition(x))}
                      className={cn(
                        'flex items-center gap-2 rounded-xl border px-2.5 py-2 text-start text-sm transition-colors',
                        on ? 'text-foreground' : 'text-muted-foreground hover:bg-muted',
                      )}
                      style={on ? { background: tint(color, 16), borderColor: color } : undefined}
                    >
                      <Icon className="size-4 shrink-0" style={{ color }} aria-hidden />
                      {t(`datasets.${x}`)}
                    </button>
                  );
                },
              )}
            </div>,
            t('builder.sourceHint'),
          )}

          {section(
            t('builder.type'),
            <div
              role="radiogroup"
              aria-label={t('builder.type')}
              className="flex gap-1 rounded-xl bg-muted p-1"
            >
              {(['LIST', 'SUMMARY', 'PIVOT'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={d.mode === m}
                  onClick={() =>
                    set({
                      mode: m,
                      ...(m === 'SUMMARY' && !groupBy.length
                        ? {
                            groupBy: [
                              fields.find((f) => f.type !== 'DATE')?.code ?? fields[0]!.code,
                            ],
                            measures: [{ field: '*', fn: 'COUNT' }],
                          }
                        : {}),
                      ...(m === 'PIVOT' && !d.pivot
                        ? {
                            pivot: {
                              rows: fields[0]!.code,
                              columns: fields[1]?.code ?? fields[0]!.code,
                              measure: { field: '*', fn: 'COUNT' },
                            },
                          }
                        : {}),
                    })
                  }
                  className={cn(
                    'flex-1 rounded-lg px-2 py-1.5 text-xs font-medium',
                    d.mode === m
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t(`modes.${m}`)}
                </button>
              ))}
            </div>,
          )}

          {(d.mode ?? 'LIST') === 'LIST' &&
            section(
              t('builder.columns'),
              <div className="space-y-2">
                <ol className="space-y-1">
                  {columns.map((c, i) => (
                    <li
                      key={c}
                      className="flex items-center gap-1 rounded-lg border px-2 py-1 text-sm"
                    >
                      <span className="min-w-0 flex-1 truncate">{fieldLabel(c)}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('builder.up')}
                        disabled={!i}
                        onClick={() => {
                          const n = [...columns];
                          [n[i - 1], n[i]] = [n[i]!, n[i - 1]!];
                          set({ columns: n });
                        }}
                      >
                        <ArrowUp className="size-3.5" aria-hidden />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('builder.down')}
                        disabled={i === columns.length - 1}
                        onClick={() => {
                          const n = [...columns];
                          [n[i + 1], n[i]] = [n[i]!, n[i + 1]!];
                          set({ columns: n });
                        }}
                      >
                        <ArrowDown className="size-3.5" aria-hidden />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('builder.remove')}
                        onClick={() => set({ columns: columns.filter((x) => x !== c) })}
                      >
                        <X className="size-3.5" aria-hidden />
                      </Button>
                    </li>
                  ))}
                </ol>
                <Select
                  aria-label={t('builder.addColumn')}
                  value=""
                  onChange={(e) => e.target.value && set({ columns: [...columns, e.target.value] })}
                >
                  <option value="">+ {t('builder.addColumn')}</option>
                  {fieldOptions((f) => !columns.includes(f.code))}
                </Select>
              </div>,
            )}

          {d.mode === 'SUMMARY' &&
            section(
              t('builder.summary'),
              <div className="space-y-3">
                {[0, 1].map((i) => (
                  <Field
                    key={i}
                    id={`rb-group-${i}`}
                    label={t(i ? 'builder.thenBy' : 'builder.groupBy')}
                  >
                    <Select
                      id={`rb-group-${i}`}
                      value={groupBy[i] ?? ''}
                      onChange={(e) => {
                        const n = [...groupBy];
                        if (e.target.value) n[i] = e.target.value;
                        else n.splice(i, 1);
                        set({ groupBy: n.filter(Boolean) });
                      }}
                    >
                      {i === 1 && <option value="">{t('builder.none')}</option>}
                      {fieldOptions()}
                    </Select>
                  </Field>
                ))}
                <p className="text-xs font-medium text-foreground">{t('builder.measures')}</p>
                {measures.map((m, i) => (
                  <div key={i} className="flex items-center gap-1">
                    {measureEditor(m, (nm) =>
                      set({ measures: measures.map((x, j) => (j === i ? nm : x)) }),
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('builder.remove')}
                      disabled={measures.length < 2}
                      onClick={() => set({ measures: measures.filter((_, j) => j !== i) })}
                    >
                      <X className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                ))}
                {measures.length < 6 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => set({ measures: [...measures, { field: '*', fn: 'COUNT' }] })}
                  >
                    <Plus className="size-3.5" aria-hidden />
                    {t('builder.addMeasure')}
                  </Button>
                )}
                <Field id="rb-chart" label={t('builder.chart')}>
                  <Select
                    id="rb-chart"
                    value={d.chart?.type ?? ''}
                    onChange={(e) =>
                      set({
                        chart: e.target.value
                          ? { type: e.target.value as 'BAR', measure: d.chart?.measure ?? 0 }
                          : null,
                      })
                    }
                  >
                    <option value="">{t('builder.noChart')}</option>
                    {(['BAR', 'LINE', 'PIE'] as const).map((c) => (
                      <option key={c} value={c}>
                        {t(`charts.${c}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>,
            )}

          {d.mode === 'PIVOT' &&
            d.pivot &&
            section(
              t('builder.pivot'),
              <div className="space-y-3">
                <Field id="rb-rows" label={t('builder.rows')}>
                  <Select
                    id="rb-rows"
                    value={d.pivot.rows}
                    onChange={(e) => set({ pivot: { ...d.pivot!, rows: e.target.value } })}
                  >
                    {fieldOptions()}
                  </Select>
                </Field>
                <Field id="rb-cols" label={t('builder.columnsOf')}>
                  <Select
                    id="rb-cols"
                    value={d.pivot.columns}
                    onChange={(e) => set({ pivot: { ...d.pivot!, columns: e.target.value } })}
                  >
                    {fieldOptions()}
                  </Select>
                </Field>
                <p className="text-xs font-medium text-foreground">{t('builder.measure')}</p>
                {measureEditor(d.pivot.measure as ReportMeasure, (m) =>
                  set({ pivot: { ...d.pivot!, measure: m } }),
                )}
              </div>,
            )}

          {section(
            t('builder.filters'),
            <div className="space-y-2">
              {filters.map((flt, i) => {
                const field = fieldOf(flt.field);
                const ops = OPS_BY_TYPE[field?.type ?? 'TEXT']!;
                const update = (nf: ReportFilter) =>
                  set({ filters: filters.map((x, j) => (j === i ? nf : x)) });
                return (
                  <div key={i} className="space-y-1.5 rounded-xl border p-2">
                    <div className="flex items-center gap-1">
                      <Select
                        aria-label={t('filters.field')}
                        value={flt.field}
                        onChange={(e) => {
                          const nf = fieldOf(e.target.value);
                          update({
                            field: e.target.value,
                            op: OPS_BY_TYPE[nf?.type ?? 'TEXT']![0]!,
                            value: null,
                            values: [],
                          });
                        }}
                      >
                        {fieldOptions()}
                      </Select>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('builder.remove')}
                        onClick={() => set({ filters: filters.filter((_, j) => j !== i) })}
                      >
                        <X className="size-3.5" aria-hidden />
                      </Button>
                    </div>
                    <Select
                      aria-label={t('filters.op')}
                      value={flt.op}
                      onChange={(e) =>
                        update({
                          ...flt,
                          op: e.target.value as ReportOperator,
                          value: null,
                          values: [],
                        })
                      }
                    >
                      {ops.map((o) => (
                        <option key={o} value={o}>
                          {t(`operators.${o}`)}
                        </option>
                      ))}
                    </Select>
                    <FilterValue
                      field={field}
                      filter={flt}
                      onChange={update}
                      valueLabel={labels.value}
                    />
                  </div>
                );
              })}
              {filters.length < 20 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const f0 = fields[0]!;
                    set({
                      filters: [
                        ...filters,
                        { field: f0.code, op: OPS_BY_TYPE[f0.type]![0]!, value: null, values: [] },
                      ],
                    });
                  }}
                >
                  <Plus className="size-3.5" aria-hidden />
                  {t('builder.addFilter')}
                </Button>
              )}
            </div>,
          )}

          {(d.mode ?? 'LIST') === 'LIST' &&
            section(
              t('builder.sort'),
              <div className="space-y-2">
                {(d.sort ?? []).map((s, i) => (
                  <div key={i} className="flex items-center gap-1">
                    <Select
                      aria-label={t('builder.sortField')}
                      value={s.field}
                      onChange={(e) =>
                        set({
                          sort: (d.sort ?? []).map((x, j) =>
                            j === i ? { ...x, field: e.target.value } : x,
                          ),
                        })
                      }
                    >
                      {fieldOptions()}
                    </Select>
                    <Select
                      aria-label={t('builder.sortDir')}
                      value={s.dir ?? 'ASC'}
                      className="w-auto"
                      onChange={(e) =>
                        set({
                          sort: (d.sort ?? []).map((x, j) =>
                            j === i ? { ...x, dir: e.target.value as 'ASC' } : x,
                          ),
                        })
                      }
                    >
                      <option value="ASC">{t('builder.asc')}</option>
                      <option value="DESC">{t('builder.desc')}</option>
                    </Select>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('builder.remove')}
                      onClick={() => set({ sort: (d.sort ?? []).filter((_, j) => j !== i) })}
                    >
                      <X className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                ))}
                {(d.sort ?? []).length < 3 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      set({
                        sort: [
                          ...(d.sort ?? []),
                          { field: columns[0] ?? fields[0]!.code, dir: 'ASC' },
                        ],
                      })
                    }
                  >
                    <Plus className="size-3.5" aria-hidden />
                    {t('builder.addSort')}
                  </Button>
                )}
              </div>,
            )}

          {section(
            t('builder.scope'),
            <div className="space-y-3">
              {def.periodField && (
                <Field
                  id="rb-period"
                  label={t('builder.period', { field: fieldLabel(def.periodField) })}
                >
                  <Select
                    id="rb-period"
                    value={d.period?.preset ?? 'LAST_12_MONTHS'}
                    onChange={(e) =>
                      set({
                        period: {
                          preset: e.target.value as 'ALL',
                          from: d.period?.from ?? null,
                          to: d.period?.to ?? null,
                        },
                      })
                    }
                  >
                    {REPORT_PERIOD_PRESETS.map((p) => (
                      <option key={p} value={p}>
                        {t(`periods.${p}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              {def.periodField && d.period?.preset === 'CUSTOM' && (
                <div className="grid grid-cols-2 gap-2">
                  <Field id="rb-from" label={t('filters.from')}>
                    <Input
                      id="rb-from"
                      type="date"
                      value={d.period.from ?? ''}
                      onChange={(e) =>
                        set({
                          period: { ...d.period!, preset: 'CUSTOM', from: e.target.value || null },
                        })
                      }
                    />
                  </Field>
                  <Field id="rb-to" label={t('filters.to')}>
                    <Input
                      id="rb-to"
                      type="date"
                      value={d.period.to ?? ''}
                      onChange={(e) =>
                        set({
                          period: { ...d.period!, preset: 'CUSTOM', to: e.target.value || null },
                        })
                      }
                    />
                  </Field>
                </div>
              )}
              {def.employee && (
                <Field id="rb-population" label={t('builder.population')}>
                  <Select
                    id="rb-population"
                    value={d.population ?? 'ACTIVE'}
                    onChange={(e) => set({ population: e.target.value as 'ACTIVE' })}
                  >
                    <option value="ACTIVE">{t('builder.activeOnly')}</option>
                    <option value="ALL">{t('builder.allEmployees')}</option>
                  </Select>
                </Field>
              )}
            </div>,
          )}

          {section(
            t('builder.identity'),
            <div className="space-y-3">
              <Field id="rb-name" label={t('builder.name')}>
                <Input
                  id="rb-name"
                  value={name}
                  maxLength={120}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Field id="rb-description" label={t('builder.description')}>
                <Textarea
                  id="rb-description"
                  rows={2}
                  maxLength={500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Field>
              {catalog.data.roles.length > 0 && (
                <fieldset className="space-y-1.5">
                  <legend className="text-sm font-medium text-foreground">
                    {t('builder.share')}
                  </legend>
                  <p className="text-xs text-muted-foreground">{t('builder.shareHint')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {catalog.data.roles.map((r) => {
                      const on = roles.includes(r.id);
                      return (
                        <button
                          key={r.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            setRoles(on ? roles.filter((x) => x !== r.id) : [...roles, r.id])
                          }
                          className={cn(
                            'rounded-full border px-2.5 py-1 text-xs',
                            on
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'bg-card hover:bg-muted',
                          )}
                        >
                          {r.label}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}
            </div>,
          )}
        </div>

        <section
          className="space-y-3 xl:sticky xl:top-20 xl:self-start"
          aria-labelledby="rb-preview"
        >
          <div className="flex items-center justify-between">
            <h2 id="rb-preview" className="text-base font-semibold text-foreground">
              {t('builder.preview')}
            </h2>
            {preview.isFetching && (
              <span className="text-xs text-muted-foreground">{t('loading')}</span>
            )}
          </div>
          {!valid ? (
            <p className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">
              {t('builder.incomplete')}
            </p>
          ) : preview.error ? (
            <p className="text-sm text-destructive">{errorMessage(preview.error)}</p>
          ) : preview.data ? (
            <ReportResultView
              definition={valid as ReportDefinition}
              result={preview.data}
              catalog={catalog.data}
            />
          ) : (
            <div className="h-64 animate-pulse rounded-2xl bg-muted/50" />
          )}
        </section>
      </div>
    </div>
  );
}
