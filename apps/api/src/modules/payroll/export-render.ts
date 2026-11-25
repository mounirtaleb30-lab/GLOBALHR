import {
  type PayrollContent,
  EXPORT_EMPLOYEE_VARIABLES,
  EXPORT_ENTRY_VARIABLES,
  EXPORT_FILE_VARIABLES,
  type ExportField,
  type ExportIssue,
  type ExportRecord,
  PAYROLL_AGGREGATES,
  type PayrollExportDefinition,
} from '@ghr/contracts';
import {
  type CompiledExpression,
  type ExprValue,
  ExpressionError,
  type VariableSchema,
  compile,
  evaluate,
  toPlain,
} from '@ghr/expression-engine';
import { Decimal } from 'decimal.js';

/**
 * Moteur d'exports de paie (ADR-065) — PUR : aucune base, horloge ni réseau. À partir d'une
 * définition (données) et des résultats déjà déchiffrés, produit le fichier (CSV, largeur
 * fixe, XML), son nom, et la liste des anomalies (bloquantes) et avertissements.
 */

type Plain = string | null;
type Context = Record<string, Plain>;

export interface ExportEmployee {
  ref: { employeeNumber: string; displayName: string };
  /** Variables de la ligne (voir EXPORT_EMPLOYEE_VARIABLES) : nombres en chaîne décimale */
  values: Context;
  lines: { code: string; base: string | null; employeeAmount: string; employerAmount: string }[];
  totals: Record<string, string>;
  inputs: Record<string, string | boolean | null>;
}

export interface ExportVocabulary {
  /** Rubriques des règles appliquées (variables C_<CODE>, C_<CODE>_EMPLOYER, C_<CODE>_BASE) */
  components: readonly string[];
  /** Entrées numériques des règles (variables IN_<CODE>) */
  inputs: readonly string[];
}

/** Rubriques et entrées numériques des règles appliquées (variables C_<CODE>, IN_<CODE>) */
export const vocabularyOf = (content: PayrollContent | null): ExportVocabulary => ({
  components: content?.components.map((c) => c.code) ?? [],
  inputs: content?.inputs.filter((i) => i.type === 'number').map((i) => i.code) ?? [],
});

export interface ExportInput {
  definition: PayrollExportDefinition;
  vocabulary: ExportVocabulary;
  /** Variables du fichier, hors totaux (calculés ici) */
  file: Context;
  employees: readonly ExportEmployee[];
}

export interface ExportOutput {
  content: Buffer;
  fileName: string;
  rowCount: number;
  anomalies: ExportIssue[];
  warnings: ExportIssue[];
}

export interface DefinitionIssue {
  path: string;
  code: string;
  message: string;
}

// ---------------------------------------------------------------------------
// Vocabulaire et compilation
// ---------------------------------------------------------------------------
type Schemas = { file: VariableSchema; row: VariableSchema };

function schemas(definition: PayrollExportDefinition, vocabulary: ExportVocabulary): Schemas {
  const file: Record<string, 'number' | 'string' | 'date'> = {};
  for (const v of EXPORT_FILE_VARIABLES) file[v.name] = v.type;
  for (const p of definition.parameters) file[p.code] = 'string';
  const row: Record<string, 'number' | 'string' | 'date'> = { ...file };
  if (definition.rows === 'EMPLOYEES') {
    for (const v of EXPORT_EMPLOYEE_VARIABLES) row[v.name] = v.type;
    for (const c of vocabulary.components) {
      row[`C_${c}`] = 'number';
      row[`C_${c}_EMPLOYER`] = 'number';
      row[`C_${c}_BASE`] = 'number';
    }
    for (const i of vocabulary.inputs) row[`IN_${i}`] = 'number';
  } else {
    for (const v of EXPORT_ENTRY_VARIABLES) row[v.name] = v.type;
  }
  return { file, row };
}

interface CompiledField {
  field: ExportField;
  expr: CompiledExpression;
}
interface CompiledRecord {
  name: string;
  fields: CompiledField[];
}
type XmlPart = { text: string } | { expr: CompiledExpression; source: string };
interface Compiled {
  schemas: Schemas;
  fileName: CompiledExpression;
  filter: CompiledExpression | null;
  headers: CompiledRecord[];
  rowRecords: CompiledRecord[];
  footers: CompiledRecord[];
  xml: { before: XmlPart[]; rows: XmlPart[]; after: XmlPart[] } | null;
}

const XML_TOKEN = /\{\{\s*([^}]*?)\s*\}\}/g;

/**
 * Compile une définition ; renvoie les anomalies de FOND (expressions, variables inconnues,
 * collision de paramètres, document XML mal balisé) ou la forme compilée.
 */
export function compileDefinition(
  definition: PayrollExportDefinition,
  vocabulary: ExportVocabulary,
): { compiled: Compiled; issues: [] } | { compiled: null; issues: DefinitionIssue[] } {
  const issues: DefinitionIssue[] = [];
  const known = new Set([
    ...EXPORT_FILE_VARIABLES.map((v) => v.name),
    ...EXPORT_EMPLOYEE_VARIABLES.map((v) => v.name),
    ...EXPORT_ENTRY_VARIABLES.map((v) => v.name),
  ]);
  definition.parameters.forEach((p, i) => {
    if (known.has(p.code) || p.code.startsWith('C_') || p.code.startsWith('IN_')) {
      issues.push({
        path: `parameters.${i}.code`,
        code: 'RESERVED_NAME',
        message: `${p.code} is a reserved variable name.`,
      });
    }
  });
  const s = schemas(definition, vocabulary);
  const tryCompile = (
    source: string,
    schema: VariableSchema,
    path: string,
    expect?: 'boolean' | 'string',
  ): CompiledExpression | null => {
    try {
      return compile(source, schema, expect ? { expect } : {});
    } catch (error) {
      issues.push({
        path,
        code: 'EXPRESSION_INVALID',
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  };
  const records = (list: ExportRecord[], schema: VariableSchema, group: string) =>
    list.map((r, i) => ({
      name: r.name,
      fields: r.fields.map((field, j) => ({
        field,
        expr: tryCompile(field.value, schema, `${group}.${i}.fields.${j}.value`)!,
      })),
    }));

  const fileName = tryCompile(definition.fileName, s.file, 'fileName', 'string');
  const filter = definition.filter?.trim()
    ? tryCompile(definition.filter, s.row, 'filter', 'boolean')
    : null;
  const headers = records(definition.headers, s.file, 'headers');
  const rowRecords = records(definition.rowRecords, s.row, 'rowRecords');
  const footers = records(definition.footers, s.file, 'footers');

  let xml: Compiled['xml'] = null;
  if (definition.format === 'XML') {
    const doc = definition.xml ?? '';
    const parts: { before: XmlPart[]; rows: XmlPart[]; after: XmlPart[] } = {
      before: [],
      rows: [],
      after: [],
    };
    let zone: 'before' | 'rows' | 'after' = 'before';
    let last = 0;
    for (const m of doc.matchAll(XML_TOKEN)) {
      const token = m[1]!;
      if (m.index > last) parts[zone].push({ text: doc.slice(last, m.index) });
      last = m.index + m[0].length;
      if (token === '#rows') {
        if (zone !== 'before') {
          issues.push({
            path: 'xml',
            code: 'XML_ROWS_BLOCK',
            message: 'Only one {{#rows}} block.',
          });
        }
        zone = 'rows';
        continue;
      }
      if (token === '/rows') {
        if (zone !== 'rows') {
          issues.push({ path: 'xml', code: 'XML_ROWS_BLOCK', message: 'Unexpected {{/rows}}.' });
        }
        zone = 'after';
        continue;
      }
      const expr = tryCompile(token, zone === 'rows' ? s.row : s.file, 'xml');
      if (expr) parts[zone].push({ expr, source: token });
    }
    if (last < doc.length) parts[zone].push({ text: doc.slice(last) });
    if (zone === 'rows') {
      issues.push({ path: 'xml', code: 'XML_ROWS_BLOCK', message: 'Missing {{/rows}}.' });
    }
    xml = parts;
  }

  if (definition.rows === 'ACCOUNTING_ENTRIES') {
    const aggregates = new Set<string>(PAYROLL_AGGREGATES);
    const components = new Set(vocabulary.components);
    definition.accounting?.lines.forEach((line, i) => {
      if (!aggregates.has(line.source) && !components.has(line.source)) {
        issues.push({
          path: `accounting.lines.${i}.source`,
          code: 'UNKNOWN_SOURCE',
          message: `${line.source} is neither a payroll component nor a total.`,
        });
      }
    });
  }
  if (issues.length || !fileName) return { compiled: null, issues };
  return {
    compiled: { schemas: s, fileName, filter, headers, rowRecords, footers, xml },
    issues: [],
  };
}

// ---------------------------------------------------------------------------
// Mise en forme des valeurs
// ---------------------------------------------------------------------------
const stripAccents = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^\x20-\x7e]/g, '?');

function formatDateValue(iso: string, pattern: NonNullable<ExportField['dateFormat']>): string {
  const [y, m, d] = iso.slice(0, 10).split('-') as [string, string, string];
  switch (pattern) {
    case 'YYYY-MM-DD':
      return `${y}-${m}-${d}`;
    case 'DD/MM/YYYY':
      return `${d}/${m}/${y}`;
    case 'YYYYMMDD':
      return `${y}${m}${d}`;
    case 'DDMMYYYY':
      return `${d}${m}${y}`;
    case 'DDMMYY':
      return `${d}${m}${y.slice(2)}`;
    case 'YYYYMM':
      return `${y}${m}`;
    case 'MMYYYY':
      return `${m}${y}`;
  }
}

type Formatted = { text: string; issue?: { rule: string; message: string } };

/** Valeur d'un champ, mise en forme (type, décimales, date, casse, largeur, cadrage) */
export function formatField(field: ExportField, value: Plain): Formatted {
  if (value === null || value === '') {
    const empty = field.width ? pad(field, '') : '';
    return field.required
      ? { text: empty, issue: { rule: 'REQUIRED_MISSING', message: `${field.label} is empty.` } }
      : { text: empty };
  }
  let text: string;
  try {
    switch (field.type) {
      case 'TEXT':
        text = value;
        break;
      case 'AMOUNT': {
        const decimals = field.decimals ?? 2;
        const fixed = new Decimal(value).toFixed(decimals);
        text = field.impliedDecimals
          ? fixed.replace('.', '')
          : fixed.replace('.', field.decimalSeparator ?? '.');
        break;
      }
      case 'INTEGER':
        text = new Decimal(value).toFixed(0);
        break;
      case 'DATE':
        if (!/^\d{4}-\d{2}-\d{2}/.test(value)) throw new Error('not a date');
        text = formatDateValue(value, field.dateFormat ?? 'YYYY-MM-DD');
        break;
    }
  } catch {
    return {
      text: '',
      issue: { rule: 'EVALUATION_FAILED', message: `${field.label}: invalid ${field.type} value.` },
    };
  }
  text = text.replace(/[\r\n\t]+/g, ' ');
  if (field.ascii) text = stripAccents(text);
  if (field.uppercase) text = text.toUpperCase();
  if (field.width !== undefined && [...text].length > field.width) {
    // Nombres, dates et identifiants complétés de zéros : jamais tronqués
    if (field.type !== 'TEXT' || field.pad === '0') {
      return {
        text,
        issue: {
          rule: 'VALUE_TOO_LONG',
          message: `${field.label}: ${[...text].length} characters for a width of ${field.width}.`,
        },
      };
    }
    text = [...text].slice(0, field.width).join('');
  }
  return { text: field.width ? pad(field, text) : text };
}

function pad(field: ExportField, text: string): string {
  const width = field.width!;
  const length = [...text].length;
  if (length >= width) return text;
  const char = field.pad ?? ' ';
  const align = field.align ?? (field.type === 'TEXT' ? 'LEFT' : 'RIGHT');
  const filler = char.repeat(width - length);
  if (align === 'LEFT') return text + filler;
  // Zéros à gauche d'un nombre négatif : le signe reste en tête
  if (char === '0' && text.startsWith('-')) return `-${filler}${text.slice(1)}`;
  return filler + text;
}

const xmlEscape = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/** Valeur dans un document XML : montants à 2 décimales au moins, entiers sans décimale */
function xmlValue(value: ExprValue | null, type: string): string {
  const plain = value === null ? null : toPlain(value);
  if (plain === null) return '';
  if (type === 'number' && typeof plain === 'string') {
    const d = new Decimal(plain);
    return d.isInteger() ? d.toFixed(0) : d.toFixed(Math.max(2, d.decimalPlaces()));
  }
  return xmlEscape(String(plain));
}

// ---------------------------------------------------------------------------
// Production
// ---------------------------------------------------------------------------
const SEPARATORS: Record<string, string> = { ';': ';', ',': ',', TAB: '\t', '|': '|' };

/** Somme exacte de chaînes décimales */
const sum = (values: Iterable<string>) => {
  let total = new Decimal(0);
  for (const v of values) total = total.plus(v);
  return total;
};

interface Row {
  ref: ExportEmployee['ref'] | null;
  context: Context;
}

/** Écritures comptables (cumulées par compte ou détaillées par collaborateur) */
function accountingRows(
  definition: PayrollExportDefinition,
  employees: readonly ExportEmployee[],
): { rows: Row[]; debit: Decimal; credit: Decimal } {
  const accounting = definition.accounting!;
  const aggregates = new Set<string>(PAYROLL_AGGREGATES);
  const groups = new Map<
    string,
    {
      ref: ExportEmployee['ref'] | null;
      account: string;
      side: 'D' | 'C';
      label: string;
      amount: Decimal;
    }
  >();
  for (const e of employees) {
    const lines = new Map(e.lines.map((l) => [l.code, l]));
    for (const line of accounting.lines) {
      const raw = aggregates.has(line.source)
        ? (e.totals[line.source] ?? '0')
        : line.amount === 'EMPLOYER'
          ? (lines.get(line.source)?.employerAmount ?? '0')
          : (lines.get(line.source)?.employeeAmount ?? '0');
      let amount = new Decimal(raw);
      if (amount.isZero()) continue;
      let side: 'D' | 'C' = line.side === 'DEBIT' ? 'D' : 'C';
      // Montant négatif : écriture au sens opposé, en valeur absolue
      if (amount.isNegative()) {
        amount = amount.abs();
        side = side === 'D' ? 'C' : 'D';
      }
      const byEmployee = accounting.groupBy === 'EMPLOYEE';
      const key = [byEmployee ? e.ref.employeeNumber : '', line.account, side, line.label].join(
        '\u0000',
      );
      const group = groups.get(key);
      if (group) group.amount = group.amount.plus(amount);
      else {
        groups.set(key, {
          ref: byEmployee ? e.ref : null,
          account: line.account,
          side,
          label: line.label,
          amount,
        });
      }
    }
  }
  let debit = new Decimal(0);
  let credit = new Decimal(0);
  const rows: Row[] = [];
  for (const g of groups.values()) {
    if (g.side === 'D') debit = debit.plus(g.amount);
    else credit = credit.plus(g.amount);
    rows.push({
      ref: g.ref,
      context: {
        ACCOUNT: g.account,
        SIDE: g.side,
        DEBIT: g.side === 'D' ? g.amount.toFixed(2) : '0',
        CREDIT: g.side === 'C' ? g.amount.toFixed(2) : '0',
        AMOUNT: g.amount.toFixed(2),
        LABEL: g.label,
        EMPLOYEE_NUMBER: g.ref?.employeeNumber ?? '',
        FULL_NAME: g.ref?.displayName ?? '',
      },
    });
  }
  return { rows, debit, credit };
}

/** Variables d'un collaborateur : rubriques (C_), entrées numériques (IN_), totaux */
function employeeContext(e: ExportEmployee, vocabulary: ExportVocabulary): Context {
  const ctx: Context = { ...e.values };
  for (const a of PAYROLL_AGGREGATES) ctx[a] = e.totals[a] ?? '0';
  const lines = new Map(e.lines.map((l) => [l.code, l]));
  for (const c of vocabulary.components) {
    const l = lines.get(c);
    ctx[`C_${c}`] = l?.employeeAmount ?? '0';
    ctx[`C_${c}_EMPLOYER`] = l?.employerAmount ?? '0';
    ctx[`C_${c}_BASE`] = l?.base ?? '0';
  }
  for (const i of vocabulary.inputs) {
    const value = e.inputs[i];
    ctx[`IN_${i}`] = typeof value === 'string' ? value : null;
  }
  return ctx;
}

export function renderExport(input: ExportInput): ExportOutput {
  const { definition } = input;
  const result = compileDefinition(definition, input.vocabulary);
  if (!result.compiled) {
    return {
      content: Buffer.alloc(0),
      fileName: 'export',
      rowCount: 0,
      anomalies: result.issues.map((i) => ({
        rule: i.code === 'UNKNOWN_SOURCE' ? 'UNKNOWN_SOURCE' : 'EVALUATION_FAILED',
        employee: null,
        field: i.path,
        message: i.message,
      })),
      warnings: [],
    };
  }
  const c = result.compiled;
  const anomalies: ExportIssue[] = [];
  const warnings: ExportIssue[] = [];
  const params: Context = Object.fromEntries(definition.parameters.map((p) => [p.code, p.value]));

  const run = (expr: CompiledExpression, schema: VariableSchema, ctx: Context, row: Row | null) => {
    try {
      return evaluate(expr, schema, ctx).value;
    } catch (error) {
      anomalies.push({
        rule: 'EVALUATION_FAILED',
        employee: row?.ref ?? null,
        field: expr.source.slice(0, 60),
        message: error instanceof ExpressionError ? error.message : String(error),
      });
      return null;
    }
  };

  for (const p of definition.parameters) {
    if (!p.value.trim()) {
      anomalies.push({
        rule: 'REQUIRED_MISSING',
        employee: null,
        field: p.label,
        message: `Parameter ${p.code} is empty.`,
      });
    }
  }

  // Lignes
  let rows: Row[] = [];
  let debit = new Decimal(0);
  let credit = new Decimal(0);
  let included: readonly ExportEmployee[] = input.employees;
  const base: Context = { ...input.file, ...params };
  if (definition.rows === 'EMPLOYEES') {
    const kept: ExportEmployee[] = [];
    for (const e of input.employees) {
      const ctx = { ...base, ...employeeContext(e, input.vocabulary) };
      if (c.filter && run(c.filter, c.schemas.row, ctx, { ref: e.ref, context: ctx }) !== true) {
        continue;
      }
      kept.push(e);
      rows.push({ ref: e.ref, context: ctx });
    }
    if (kept.length < input.employees.length) {
      warnings.push({
        rule: 'ROWS_FILTERED',
        employee: null,
        field: null,
        message: `${input.employees.length - kept.length} employee(s) excluded by the filter.`,
      });
    }
    included = kept;
  } else {
    const entries = accountingRows(definition, input.employees);
    rows = entries.rows.map((r) => ({ ref: r.ref, context: { ...base, ...r.context } }));
    debit = entries.debit;
    credit = entries.credit;
    if (!debit.equals(credit)) {
      anomalies.push({
        rule: 'UNBALANCED',
        employee: null,
        field: null,
        message: `Debit ${debit.toFixed(2)} ≠ credit ${credit.toFixed(2)}.`,
      });
    }
  }
  if (!rows.length) {
    anomalies.push({ rule: 'NO_ROWS', employee: null, field: null, message: 'No line to export.' });
  }

  // Variables du fichier : totaux des collaborateurs retenus
  const totals: Context = { ROW_COUNT: String(rows.length) };
  for (const a of PAYROLL_AGGREGATES) {
    totals[`TOTAL_${a}`] = sum(included.map((e) => e.totals[a] ?? '0')).toFixed(2);
  }
  totals['TOTAL_DEBIT'] = debit.toFixed(2);
  totals['TOTAL_CREDIT'] = credit.toFixed(2);
  const file: Context = { ...base, ...totals };
  rows.forEach((r, i) => {
    Object.assign(r.context, totals, { ROW_NUMBER: String(i + 1) });
  });

  // Rendu
  const lines: string[] = [];
  const renderRecord = (
    record: CompiledRecord,
    schema: VariableSchema,
    row: Row | null,
    ctx: Context,
  ) => {
    const cells = record.fields.map(({ field, expr }) => {
      const raw = run(expr, schema, ctx, row);
      const value = raw === null ? null : String(toPlain(raw));
      const out = formatField(field, value);
      if (out.issue) {
        anomalies.push({
          rule: out.issue.rule,
          employee: row?.ref ?? null,
          field: `${record.name} / ${field.label}`,
          message: out.issue.message,
        });
      }
      return out.text;
    });
    if (definition.format === 'CSV') {
      const sep = SEPARATORS[definition.csv!.separator]!;
      return cells
        .map((cell) =>
          definition.csv!.quoteAll || cell.includes(sep) || /["\n\r]/.test(cell)
            ? `"${cell.replace(/"/g, '""')}"`
            : cell,
        )
        .join(sep);
    }
    return cells.join('');
  };

  if (definition.format === 'XML') {
    const xml = c.xml!;
    const part = (p: XmlPart, schema: VariableSchema, ctx: Context, row: Row | null) => {
      if ('text' in p) return p.text;
      const value = run(p.expr, schema, ctx, row);
      if ((value === null || value === undefined) && row) {
        anomalies.push({
          rule: 'REQUIRED_MISSING',
          employee: row.ref,
          field: p.source.slice(0, 60),
          message: `${p.source} is empty.`,
        });
      }
      return xmlValue(value, p.expr.type);
    };
    let text = xml.before.map((p) => part(p, c.schemas.file, file, null)).join('');
    for (const r of rows)
      text += xml.rows.map((p) => part(p, c.schemas.row, r.context, r)).join('');
    text += xml.after.map((p) => part(p, c.schemas.file, file, null)).join('');
    lines.push(text.replace(/\r?\n/g, definition.lineEnding === 'CRLF' ? '\r\n' : '\n'));
  } else {
    if (definition.format === 'CSV' && definition.csv!.headerRow) {
      const sep = SEPARATORS[definition.csv!.separator]!;
      lines.push(definition.rowRecords[0]!.fields.map((f) => f.label).join(sep));
    }
    for (const h of c.headers) lines.push(renderRecord(h, c.schemas.file, null, file));
    for (const r of rows) {
      for (const record of c.rowRecords)
        lines.push(renderRecord(record, c.schemas.row, r, r.context));
    }
    for (const f of c.footers) lines.push(renderRecord(f, c.schemas.file, null, file));
  }

  const eol = definition.lineEnding === 'CRLF' ? '\r\n' : '\n';
  let text = definition.format === 'XML' ? lines.join('') : lines.join(eol) + eol;

  // Nom du fichier (caractères sûrs uniquement)
  const name = run(c.fileName, c.schemas.file, file, null);
  const fileName =
    (typeof name === 'string' ? name : '')
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/^[._]+/, '')
      .slice(0, 120) || 'export';

  // Encodage
  let content: Buffer;
  if (definition.encoding === 'LATIN1') {
    let replaced = 0;
    text = [...text]
      .map((ch) => {
        if (ch.codePointAt(0)! <= 0xff) return ch;
        replaced += 1;
        return '?';
      })
      .join('');
    if (replaced) {
      warnings.push({
        rule: 'NOT_ENCODABLE',
        employee: null,
        field: null,
        message: `${replaced} character(s) replaced by "?" (Latin-1).`,
      });
    }
    content = Buffer.from(text, 'latin1');
  } else {
    content = Buffer.from(text, 'utf8');
    if (definition.encoding === 'UTF8_BOM') {
      content = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), content]);
    }
  }
  return { content, fileName, rowCount: rows.length, anomalies, warnings };
}
