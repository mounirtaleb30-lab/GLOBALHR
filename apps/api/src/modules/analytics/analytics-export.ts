import type { AnalyticsIndicatorResult, AnalyticsResult } from '@ghr/contracts';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { pdfSafe } from '../../core/pdf/pdf-safe.js';
import {
  CODE_LABELS,
  DIMENSION_LABELS,
  DOMAIN_LABELS,
  INDICATOR_LABELS,
  type ServerLocale,
  TEXT,
  UNIT_SUFFIX,
} from './analytics-labels.js';

/**
 * Exports du tableau de bord (ADR-077) — fonctions PURES sur un résultat déjà calculé (donc
 * déjà limité aux droits de l'utilisateur) : classeur Excel (indicateurs, évolution,
 * répartition) et PDF de synthèse. Les polices standard du PDF ne couvrent pas l'arabe : le PDF
 * arabe est édité en français ; le classeur Excel existe dans les trois langues.
 */
export interface ExportContext {
  locale: ServerLocale;
  /** Libellé de la période et des filtres actifs (déjà formatés) */
  filters: string[];
  generatedAt: Date;
}

const round = (v: number | null, decimals: number) =>
  v === null ? null : Math.round(v * 10 ** decimals) / 10 ** decimals;

export function formatValue(
  r: Pick<AnalyticsIndicatorResult, 'unit' | 'decimals' | 'currency'>,
  v: number | null,
  locale: ServerLocale,
): string {
  if (v === null) return '—';
  const n = new Intl.NumberFormat(locale === 'ar' ? 'ar-MA' : locale, {
    maximumFractionDigits: r.decimals,
    minimumFractionDigits: r.unit === 'PERCENT' ? Math.min(1, r.decimals) : 0,
  }).format(v);
  if (r.unit === 'AMOUNT') return r.currency ? `${n} ${r.currency}` : n;
  const suffix = UNIT_SUFFIX[r.unit][locale];
  return suffix ? (r.unit === 'PERCENT' ? `${n} %` : `${n} ${suffix}`) : n;
}

const groupLabel = (key: string, label: string, locale: ServerLocale) =>
  label || CODE_LABELS[key]?.[locale] || key;

export async function renderAnalyticsXlsx(
  result: AnalyticsResult,
  ctx: ExportContext,
): Promise<Buffer> {
  const t = TEXT[ctx.locale];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GLOBAL HR PLATFORM';
  wb.created = ctx.generatedAt;
  const rtl = ctx.locale === 'ar';
  const bold = { bold: true };

  // Indicateurs
  const ws = wb.addWorksheet(t.title.slice(0, 31), { views: [{ rightToLeft: rtl }] });
  ws.addRow([t.title]).font = { bold: true, size: 14 };
  ws.addRow([`${t.period} : ${result.range.from} → ${result.range.to}`]);
  ws.addRow([
    `${t.comparison} : ${result.comparison ? `${result.comparison.from} → ${result.comparison.to}` : t.none}`,
  ]);
  for (const f of ctx.filters) ws.addRow([f]);
  ws.addRow([`${t.generated} ${ctx.generatedAt.toISOString().slice(0, 16).replace('T', ' ')}`]);
  ws.addRow([]);
  ws.addRow([
    t.domain,
    t.indicator,
    t.value,
    t.previous,
    t.delta,
    t.deltaPct,
    t.currency,
    t.target,
    t.status,
  ]).font = bold;
  for (const r of result.indicators) {
    ws.addRow([
      DOMAIN_LABELS[r.domain][ctx.locale],
      INDICATOR_LABELS[r.code][ctx.locale],
      round(r.value, r.decimals),
      round(r.previous, r.decimals),
      round(r.delta?.absolute ?? null, r.decimals),
      round(r.delta?.relative ?? null, 1),
      r.multiCurrency
        ? t.multiCurrency
        : r.unit === 'AMOUNT'
          ? r.currency
          : UNIT_SUFFIX[r.unit][ctx.locale],
      r.target
        ? `${r.target.comparator === 'AT_MOST' ? '≤' : '≥'} ${r.target.target}${r.target.basis === 'MONTH' ? ` (${t.perMonth})` : ''}`
        : null,
      r.target?.status ? t.statuses[r.target.status] : null,
    ]);
  }
  ws.columns.forEach((c, i) => (c.width = [16, 38, 14, 14, 12, 10, 18, 18, 16][i] ?? 14));

  // Évolution mensuelle
  const months = result.indicators.find((r) => r.series.length)?.series.map((s) => s.month) ?? [];
  if (months.length) {
    const trend = wb.addWorksheet(t.trend.slice(0, 31), { views: [{ rightToLeft: rtl }] });
    trend.addRow([t.indicator, ...months]).font = bold;
    for (const r of result.indicators)
      if (r.series.length)
        trend.addRow([
          INDICATOR_LABELS[r.code][ctx.locale],
          ...r.series.map((s) => round(s.value, r.decimals)),
        ]);
    trend.getColumn(1).width = 38;
  }

  // Répartition
  if (result.breakdown) {
    const sheet = wb.addWorksheet(t.breakdown.slice(0, 31), { views: [{ rightToLeft: rtl }] });
    sheet.addRow([
      t.indicator,
      DIMENSION_LABELS[result.breakdown][ctx.locale],
      t.value,
      t.previous,
      t.delta,
      t.currency,
      t.status,
    ]).font = bold;
    for (const r of result.indicators)
      for (const g of r.groups ?? [])
        sheet.addRow([
          INDICATOR_LABELS[r.code][ctx.locale],
          groupLabel(g.key, g.label, ctx.locale),
          round(g.value, r.decimals),
          round(g.previous, r.decimals),
          round(g.delta?.absolute ?? null, r.decimals),
          r.unit === 'AMOUNT' ? g.currency : UNIT_SUFFIX[r.unit][ctx.locale],
          g.target?.status ? t.statuses[g.target.status] : null,
        ]);
    sheet.columns.forEach((c, i) => (c.width = [38, 30, 14, 14, 12, 10, 16][i] ?? 14));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const MARGIN = 36;
const STATUS_COLOR = { OK: '#15803d', WARNING: '#b45309', ALERT: '#b91c1c' } as const;

export function renderAnalyticsPdf(result: AnalyticsResult, ctx: ExportContext): Promise<Buffer> {
  const locale: ServerLocale = ctx.locale === 'ar' ? 'fr' : ctx.locale;
  const t = TEXT[locale];
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: MARGIN,
    info: { Title: pdfSafe(t.title), CreationDate: ctx.generatedAt },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const width = doc.page.width - 2 * MARGIN;
  const bottom = doc.page.height - MARGIN;

  doc
    .font('Helvetica-Bold')
    .fontSize(16)
    .fillColor('#0f172a')
    .text(pdfSafe(t.title), MARGIN, MARGIN);
  doc.font('Helvetica').fontSize(9).fillColor('#475569');
  doc.text(
    pdfSafe(
      `${t.period} : ${result.range.from} → ${result.range.to}   ·   ${t.comparison} : ${
        result.comparison ? `${result.comparison.from} → ${result.comparison.to}` : t.none
      }   ·   ${t.generated} ${ctx.generatedAt.toISOString().slice(0, 10)}`,
    ),
  );
  if (ctx.filters.length) doc.text(pdfSafe(`${t.filters} : ${ctx.filters.join(' ; ')}`), { width });
  doc.moveDown(0.8);

  const cols = [230, 95, 95, 80, 60, 110, 90];
  const header = [t.indicator, t.value, t.previous, t.delta, t.deltaPct, t.target, t.trend];
  const row = (cells: string[], y: number, opts: { bold?: boolean; color?: string[] } = {}) => {
    let x = MARGIN;
    doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    cells.forEach((c, i) => {
      doc.fillColor(opts.color?.[i] ?? '#0f172a').text(pdfSafe(c), x + 2, y + 3, {
        width: cols[i]! - 4,
        align: i === 0 ? 'left' : 'right',
        lineBreak: false,
      });
      x += cols[i]!;
    });
  };
  const ensure = (h: number) => {
    if (doc.y + h > bottom) {
      doc.addPage();
      doc.y = MARGIN;
    }
  };
  const sparkline = (values: (number | null)[], x: number, y: number, w: number, h: number) => {
    const points = values.map((v, i) => [i, v] as const).filter(([, v]) => v !== null) as [
      number,
      number,
    ][];
    if (points.length < 2) return;
    const min = Math.min(...points.map(([, v]) => v));
    const max = Math.max(...points.map(([, v]) => v));
    const sx = (i: number) => x + (i / Math.max(1, values.length - 1)) * w;
    const sy = (v: number) => y + h - (max === min ? h / 2 : ((v - min) / (max - min)) * h);
    doc.save().lineWidth(1).strokeColor('#2563eb');
    points.forEach(([i, v], k) => (k ? doc.lineTo(sx(i), sy(v)) : doc.moveTo(sx(i), sy(v))));
    doc.stroke().restore();
  };

  let domain: string | null = null;
  for (const r of result.indicators) {
    if (r.domain !== domain) {
      domain = r.domain;
      ensure(40);
      doc.moveDown(0.4);
      doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor('#1e293b')
        .text(pdfSafe(DOMAIN_LABELS[r.domain][locale]), MARGIN);
      const y = doc.y + 2;
      doc.rect(MARGIN, y, width, 16).fill('#f1f5f9');
      row(header, y, { bold: true });
      doc.y = y + 16;
    }
    ensure(18);
    const y = doc.y;
    const status = r.target?.status ?? null;
    const target = r.target
      ? `${r.target.comparator === 'AT_MOST' ? '<=' : '>='} ${formatValue(r, r.target.target, locale)}${status ? ` · ${t.statuses[status]}` : ''}`
      : '';
    row(
      [
        INDICATOR_LABELS[r.code][locale],
        r.multiCurrency ? t.multiCurrency : formatValue(r, r.value, locale),
        formatValue(r, r.previous, locale),
        r.delta
          ? formatValue(
              { ...r, unit: r.unit === 'PERCENT' ? 'NUMBER' : r.unit },
              r.delta.absolute,
              locale,
            )
          : '—',
        r.delta?.relative !== null && r.delta?.relative !== undefined
          ? `${r.delta.relative.toFixed(1)} %`
          : '—',
        target,
        '',
      ],
      y,
      {
        color: [
          '#0f172a',
          '#0f172a',
          '#64748b',
          '#0f172a',
          '#0f172a',
          status ? STATUS_COLOR[status] : '#0f172a',
        ],
      },
    );
    sparkline(
      r.series.map((s) => s.value),
      MARGIN + cols.slice(0, 6).reduce((a, b) => a + b, 0) + 6,
      y + 3,
      cols[6]! - 12,
      11,
    );
    doc
      .moveTo(MARGIN, y + 17)
      .lineTo(MARGIN + width, y + 17)
      .lineWidth(0.3)
      .strokeColor('#e2e8f0')
      .stroke();
    doc.y = y + 18;
  }

  // Répartition : les 12 premiers groupes de chaque indicateur
  if (result.breakdown) {
    doc.addPage();
    doc.y = MARGIN;
    doc
      .font('Helvetica-Bold')
      .fontSize(13)
      .fillColor('#0f172a')
      .text(pdfSafe(`${t.breakdown} — ${DIMENSION_LABELS[result.breakdown][locale]}`), MARGIN);
    for (const r of result.indicators) {
      const groups = (r.groups ?? []).slice(0, 12);
      if (!groups.length) continue;
      ensure(30 + groups.length * 14);
      doc.moveDown(0.5);
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor('#1e293b')
        .text(pdfSafe(INDICATOR_LABELS[r.code][locale]), MARGIN);
      const max = Math.max(...groups.map((g) => Math.abs(g.value ?? 0)), 0);
      for (const g of groups) {
        const y = doc.y + 1;
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor('#0f172a')
          .text(pdfSafe(groupLabel(g.key, g.label, locale)), MARGIN, y, {
            width: 220,
            lineBreak: false,
          });
        const bar = max ? (Math.abs(g.value ?? 0) / max) * 360 : 0;
        doc.rect(MARGIN + 230, y + 1, Math.max(bar, 0.5), 9).fill('#3b82f6');
        doc
          .fillColor('#0f172a')
          .text(
            pdfSafe(formatValue({ ...r, currency: g.currency }, g.value, locale)),
            MARGIN + 600,
            y,
            { width: 150, align: 'right', lineBreak: false },
          );
        doc.y = y + 13;
      }
    }
  }
  doc.end();
  return done;
}
