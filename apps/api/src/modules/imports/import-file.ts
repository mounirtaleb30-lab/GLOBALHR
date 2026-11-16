import { ErrorCode, type FieldError, IMPORT_MAX_ROWS, type ImportColumn } from '@ghr/contracts';
import ExcelJS from 'exceljs';
import { DomainError } from '../../core/errors/domain-error.js';

export interface ParsedRow {
  /** Numéro de ligne dans le fichier (en-tête = 1) */
  rowNumber: number;
  values: Record<string, string>;
}

export class ImportFileError extends DomainError {
  constructor(errors: FieldError[]) {
    super(ErrorCode.IMPORT_FILE_INVALID, 422, 'The import file cannot be used.', errors);
  }
}

const fileError = (path: string, code: string, message: string) =>
  new ImportFileError([{ path, code, message }]);

/** En-tête normalisé : minuscules, espaces et tirets → « _ », sans accents */
export const normalizeHeader = (raw: string) =>
  raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

/** Texte d'un fichier CSV : UTF-8 (BOM retiré), sinon Windows-1252 (export Excel français) */
export function decodeText(bytes: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  return text.replace(/^\uFEFF/, '');
}

/** Lecture RFC 4180 : guillemets, guillemets doublés, retours à la ligne dans un champ */
export function parseCsv(text: string): string[][] {
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const delimiter = [';', ',', '\t'].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best,
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
    if (rows.length > IMPORT_MAX_ROWS + 1) break;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Valeur d'une cellule Excel en texte (dates au format AAAA-MM-JJ) */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'number')
    return Number.isInteger(value) ? String(value) : String(+value.toFixed(10));
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value;
  if ('richText' in value) return value.richText.map((r) => r.text).join('');
  if ('result' in value) return cellText((value.result ?? null) as ExcelJS.CellValue);
  if ('text' in value) return String(value.text);
  if ('error' in value) return '';
  return '';
}

/**
 * Première feuille d'un classeur. Chargement complet (le lecteur en flux d'exceljs dépend de
 * l'ordre des entrées de l'archive) : la taille du fichier est bornée (5 Mo) en amont.
 */
async function readXlsx(bytes: Buffer): Promise<string[][]> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  } catch {
    throw fileError('file', 'UNREADABLE', 'The Excel file could not be read.');
  }
  const sheet = book.worksheets[0];
  if (!sheet) return [];
  if (sheet.rowCount > IMPORT_MAX_ROWS + 1) {
    throw fileError('file', 'TOO_MANY_ROWS', `At most ${IMPORT_MAX_ROWS} rows per import.`);
  }
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = row.values as ExcelJS.CellValue[];
    const cells: string[] = [];
    for (let c = 1; c < values.length; c++) cells[c - 1] = cellText(values[c] ?? null);
    // Les lignes vides intermédiaires gardent leur numéro (repérage dans le fichier)
    rows[row.number - 1] = Array.from(cells, (v) => v ?? '');
  });
  return Array.from(rows, (r) => r ?? []);
}

/** Tableau brut d'un fichier CSV ou XLSX (première feuille), sans contrôle de colonnes */
export async function readTable(bytes: Buffer): Promise<string[][]> {
  const isXlsx = bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  return isXlsx ? readXlsx(bytes) : parseCsv(decodeText(bytes));
}

/**
 * Fichier d'import (CSV ou XLSX) → lignes nommées selon les colonnes attendues. Refus global
 * si une colonne obligatoire manque, si une colonne est inconnue ou en double, si le
 * fichier est vide ou dépasse 5 000 lignes : rien n'est créé.
 */
export async function parseImportFile(
  bytes: Buffer,
  columns: ImportColumn[],
): Promise<ParsedRow[]> {
  const isXlsx = bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const table = isXlsx ? await readXlsx(bytes) : parseCsv(decodeText(bytes));
  const [header, ...body] = table;
  if (!header || header.every((h) => !h.trim())) {
    throw fileError('file', 'EMPTY', 'The file has no header row.');
  }
  const known = new Map(columns.map((c) => [c.key, c]));
  const keys = header.map((h) => normalizeHeader(h));
  const errors: FieldError[] = [];
  keys.forEach((k, i) => {
    if (!k) return;
    if (!known.has(k))
      errors.push({ path: header[i]!, code: 'UNKNOWN_COLUMN', message: 'Unknown column.' });
    else if (keys.indexOf(k) !== i)
      errors.push({ path: k, code: 'DUPLICATE_COLUMN', message: 'Duplicated column.' });
  });
  for (const c of columns) {
    if (c.required && !keys.includes(c.key)) {
      errors.push({ path: c.key, code: 'MISSING_COLUMN', message: 'Required column is missing.' });
    }
  }
  if (errors.length) throw new ImportFileError(errors);

  const rows: ParsedRow[] = [];
  body.forEach((cells, index) => {
    if (cells.every((v) => !v.trim())) return;
    const values: Record<string, string> = {};
    keys.forEach((k, i) => {
      if (k) values[k] = (cells[i] ?? '').trim();
    });
    rows.push({ rowNumber: index + 2, values });
  });
  if (rows.length === 0) throw fileError('file', 'NO_ROWS', 'The file contains no data row.');
  if (rows.length > IMPORT_MAX_ROWS) {
    throw fileError('file', 'TOO_MANY_ROWS', `At most ${IMPORT_MAX_ROWS} rows per import.`);
  }
  return rows;
}
