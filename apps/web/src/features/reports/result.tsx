'use client';

import type {
  ReportCatalog,
  ReportDefinition,
  ReportMeasure,
  ReportResult,
  ReportValue,
} from '@ghr/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { BarList, ShareChart, TrendChart } from '@/features/analytics/charts';
import { tint } from '@/features/analytics/theme';
import { DATASET_STYLE } from './api';

type CatalogField = ReportCatalog['datasets'][number]['fields'][number];

/** Libellés des champs, valeurs, mesures — et dictionnaire de l'export Excel */
export function useReportLabels(catalog: ReportCatalog | undefined) {
  const t = useTranslations('reports');
  const locale = useLocale();
  const fieldsOf = (d: ReportDefinition['dataset']) =>
    catalog?.datasets.find((x) => x.code === d)?.fields ?? [];
  const field = (code: string, catalogField?: CatalogField) => {
    if (code === '*') return t('measures.rows');
    if (catalogField?.labels)
      return catalogField.labels[locale] ?? catalogField.labels['fr'] ?? code;
    const k = `fields.${code}`;
    return t.has(k as 'fields.FULL_NAME') ? t(k as 'fields.FULL_NAME') : code;
  };
  const value = (code: string, v: string) => {
    const k = `values.${code}.${v}`;
    return t.has(k as 'values.GENDER.FEMALE') ? t(k as 'values.GENDER.FEMALE') : v;
  };
  const measure = (m: ReportMeasure, fieldLabel: (c: string) => string) =>
    m.field === '*' ? t('measures.rows') : t(`aggregates.${m.fn}`, { field: fieldLabel(m.field) });
  return { fieldsOf, field, value, measure, t };
}

/** Mise en forme d'une valeur selon le type du champ */
export function useValueFormat() {
  const locale = useLocale();
  const t = useTranslations('reports');
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  return (v: ReportValue, type: string | undefined, enumLabel?: (v: string) => string): string => {
    if (v === null || v === '') return '—';
    if (typeof v === 'boolean') return v ? t('yes') : t('no');
    if (typeof v === 'number') return number.format(v);
    if (type === 'DATE' && /^\d{4}-\d{2}-\d{2}$/.test(v))
      return date.format(new Date(`${v}T00:00:00Z`));
    if (type === 'ENUM' && enumLabel) return enumLabel(v);
    return v;
  };
}

/**
 * Résultat d'un rapport : liste, synthèse (avec totaux et graphique) ou tableau croisé.
 * `exportLabels` : dictionnaire transmis à l'export Excel (en-têtes, valeurs, mesures).
 */
export function buildExportLabels(
  d: ReportDefinition,
  catalog: ReportCatalog | undefined,
  labels: ReturnType<typeof useReportLabels>,
): Record<string, string> {
  const fields = labels.fieldsOf(d.dataset);
  const fieldLabel = (c: string) =>
    labels.field(
      c,
      fields.find((f) => f.code === c),
    );
  const out: Record<string, string> = { total: labels.t('total') };
  for (const f of fields) {
    out[`field:${f.code}`] = fieldLabel(f.code);
    for (const v of f.values ?? []) out[`value:${f.code}:${v}`] = labels.value(f.code, v);
  }
  d.measures.forEach((m, i) => (out[`measure:${i}`] = labels.measure(m, fieldLabel)));
  if (d.pivot) {
    out['pivot:rows'] = d.pivot.rows;
    out['pivot:columns'] = d.pivot.columns;
  }
  void catalog;
  return out;
}

export function ReportResultView({
  definition,
  result,
  catalog,
}: {
  definition: ReportDefinition;
  result: ReportResult;
  catalog: ReportCatalog | undefined;
}) {
  const labels = useReportLabels(catalog);
  const t = labels.t;
  const format = useValueFormat();
  const fields = labels.fieldsOf(definition.dataset);
  const typeOf = (c: string) => fields.find((f) => f.code === c)?.type;
  const fieldLabel = (c: string) =>
    labels.field(
      c,
      fields.find((f) => f.code === c),
    );
  const cell = (field: string, v: ReportValue) =>
    format(v, typeOf(field), (x) => labels.value(field, x));
  const { color } = DATASET_STYLE[definition.dataset];

  if (result.mode === 'PIVOT' && result.pivot && definition.pivot) {
    const p = result.pivot;
    const max = Math.max(1, ...p.cells.flat().map((v) => Math.abs(v ?? 0)));
    return (
      <div className="overflow-auto rounded-xl border">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className="sticky start-0 top-0 z-10 bg-muted px-3 py-2 text-start text-xs font-medium text-muted-foreground">
                {fieldLabel(definition.pivot.rows)} \ {fieldLabel(definition.pivot.columns)}
              </th>
              {p.columnKeys.map((k, i) => (
                <th
                  key={i}
                  className="sticky top-0 bg-muted px-3 py-2 text-end text-xs font-medium text-foreground"
                >
                  {cell(definition.pivot!.columns, k)}
                </th>
              ))}
              <th className="sticky top-0 bg-muted px-3 py-2 text-end text-xs font-semibold text-foreground">
                {t('total')}
              </th>
            </tr>
          </thead>
          <tbody>
            {p.rowKeys.map((k, i) => (
              <tr key={i}>
                <td className="sticky start-0 border-b bg-card px-3 py-2 font-medium">
                  {cell(definition.pivot!.rows, k)}
                </td>
                {p.cells[i]!.map((v, j) => (
                  <td
                    key={j}
                    className="border-b px-3 py-2 text-end tabular-nums"
                    style={{
                      background: v
                        ? tint(color, Math.round(6 + (Math.abs(v) / max) * 34))
                        : undefined,
                    }}
                  >
                    {v === null ? '' : format(v, 'NUMBER')}
                  </td>
                ))}
                <td className="border-b bg-muted/50 px-3 py-2 text-end font-semibold tabular-nums">
                  {format(p.rowTotals[i] ?? null, 'NUMBER')}
                </td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className="sticky start-0 bg-muted px-3 py-2">{t('total')}</td>
              {p.columnTotals.map((v, j) => (
                <td key={j} className="bg-muted px-3 py-2 text-end tabular-nums">
                  {format(v, 'NUMBER')}
                </td>
              ))}
              <td className="bg-muted px-3 py-2 text-end tabular-nums">
                {format(p.total, 'NUMBER')}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  }

  const groupCount = result.columns.filter((c) => !c.fn).length;
  const header = (c: ReportResult['columns'][number], i: number) =>
    c.fn ? labels.measure(definition.measures[i - groupCount]!, fieldLabel) : fieldLabel(c.field);
  const chart =
    result.mode === 'SUMMARY' && definition.chart && result.rows.length > 0
      ? (() => {
          const m = Math.min(definition.chart.measure, definition.measures.length - 1);
          const rows = result.rows.map((r, i) => ({
            key: String(i),
            label: cell(result.columns[0]!.field, r[0] ?? null),
            value: (r[groupCount + m] as number | null) ?? null,
          }));
          const fmt = (v: number | null) => format(v, 'NUMBER');
          if (definition.chart.type === 'PIE')
            return <ShareChart rows={rows} format={fmt} othersLabel={t('others')} />;
          if (definition.chart.type === 'LINE')
            return (
              <TrendChart
                series={rows.map((r) => ({ month: r.label, value: r.value, previous: null }))}
                format={fmt}
                monthLabel={(m2) => m2}
                labels={{
                  current: header(result.columns[groupCount + m]!, groupCount + m),
                  reference: null,
                }}
                color={color}
              />
            );
          return <BarList rows={rows} format={fmt} color={color} />;
        })()
      : null;
  return (
    <div className="space-y-4">
      {chart && <div className="rounded-xl border bg-card p-4">{chart}</div>}
      <div className="max-h-[32rem] overflow-auto rounded-xl border">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              {result.columns.map((c, i) => (
                <th
                  key={i}
                  className={`sticky top-0 z-10 border-b bg-muted px-3 py-2 text-xs font-medium text-muted-foreground ${c.fn || typeOf(c.field) === 'NUMBER' || typeOf(c.field) === 'AMOUNT' ? 'text-end' : 'text-start'}`}
                >
                  {header(c, i)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, r) => (
              <tr key={r} className="hover:bg-muted/40">
                {row.map((v, i) => {
                  const c = result.columns[i]!;
                  const numeric = c.fn || typeof v === 'number';
                  return (
                    <td
                      key={i}
                      className={`border-b px-3 py-1.5 ${numeric ? 'text-end tabular-nums' : ''}`}
                    >
                      {c.fn ? format(v, 'NUMBER') : cell(c.field, v)}
                    </td>
                  );
                })}
              </tr>
            ))}
            {result.totals && (
              <tr className="font-semibold">
                <td
                  className="sticky bottom-0 bg-muted px-3 py-2"
                  colSpan={Math.max(1, groupCount)}
                >
                  {t('total')}
                </td>
                {result.totals.map((v, i) => (
                  <td key={i} className="sticky bottom-0 bg-muted px-3 py-2 text-end tabular-nums">
                    {format(v, 'NUMBER')}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
        {!result.rows.length && (
          <p className="p-6 text-center text-sm text-muted-foreground">{t('emptyResult')}</p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {t('rowCount', { count: result.sourceRows })}
        {result.truncated && ` ${t('truncated')}`}
      </p>
    </div>
  );
}
