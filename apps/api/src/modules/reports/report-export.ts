import type { ReportResult, ReportValue } from '@ghr/contracts';
import ExcelJS from 'exceljs';

/**
 * Export Excel d'un rapport (ADR-078) — fonction PURE sur un résultat déjà calculé avec les
 * droits de l'utilisateur. Les libellés (en-têtes, valeurs codées) sont fournis par l'interface
 * dans sa langue : `field:<CODE>`, `measure:<i>`, `value:<CODE>:<VALEUR>`, `total`.
 */
export async function renderReportXlsx(
  result: ReportResult,
  labels: Record<string, string>,
  title: string,
  rtl: boolean,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GLOBAL HR PLATFORM';
  wb.created = new Date(result.computedAt);
  const ws = wb.addWorksheet(title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Rapport', {
    views: [{ rightToLeft: rtl, state: 'frozen', ySplit: 1 }],
  });
  const head = (field: string) => labels[`field:${field}`] ?? field;
  const value = (field: string, v: ReportValue) =>
    typeof v === 'string' ? (labels[`value:${field}:${v}`] ?? v) : v;
  const total = labels['total'] ?? 'Total';
  const bold = (row: ExcelJS.Row) => {
    row.font = { bold: true };
  };

  if (result.mode === 'PIVOT' && result.pivot) {
    const p = result.pivot;
    const rowField = labels['pivot:rows'] ?? '';
    const colField = labels['pivot:columns'] ?? '';
    bold(
      ws.addRow([
        rowField,
        ...p.columnKeys.map((k) => (k === null ? '—' : value(colField, k))),
        total,
      ]),
    );
    p.rowKeys.forEach((k, i) =>
      ws.addRow([k === null ? '—' : value(rowField, k), ...p.cells[i]!, p.rowTotals[i] ?? null]),
    );
    bold(ws.addRow([total, ...p.columnTotals, p.total]));
  } else {
    bold(
      ws.addRow(
        result.columns.map((c, i) =>
          c.fn
            ? (labels[`measure:${i - result.columns.filter((x) => !x.fn).length}`] ?? c.field)
            : head(c.field),
        ),
      ),
    );
    for (const row of result.rows) ws.addRow(row.map((v, i) => value(result.columns[i]!.field, v)));
    if (result.totals) {
      const groups = result.columns.filter((c) => !c.fn).length;
      bold(ws.addRow([total, ...Array(Math.max(0, groups - 1)).fill(null), ...result.totals]));
    }
  }
  ws.columns.forEach((c) => (c.width = 18));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
