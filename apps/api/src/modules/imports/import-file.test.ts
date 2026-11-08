import { IMPORT_COLUMNS } from '@ghr/contracts';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  ImportFileError,
  decodeText,
  normalizeHeader,
  parseCsv,
  parseImportFile,
} from './import-file.js';

describe('lecture CSV', () => {
  it('détecte le séparateur et gère guillemets, guillemets doublés et retours à la ligne', () => {
    expect(parseCsv('a;b\r\n"x;1";"dit ""oui""\nsuite"\r\n')).toEqual([
      ['a', 'b'],
      ['x;1', 'dit "oui"\nsuite'],
    ]);
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a\tb\n1\t2')[1]).toEqual(['1', '2']);
  });

  it('décode l’UTF-8 (BOM retiré) ou, à défaut, le Windows-1252 d’Excel', () => {
    expect(decodeText(Buffer.from('\uFEFFChargé', 'utf8'))).toBe('Chargé');
    expect(decodeText(Buffer.from('Charg\xe9 \x80', 'latin1'))).toBe('Chargé €');
  });

  it('normalise les en-têtes (casse, espaces, accents)', () => {
    expect(normalizeHeader('  Label FR ')).toBe('label_fr');
    expect(normalizeHeader('Employee-Number')).toBe('employee_number');
    expect(normalizeHeader('Prénom')).toBe('prenom');
  });
});

describe('parseImportFile', () => {
  it('lit la première feuille d’un classeur Excel (dates, nombres, lignes vides ignorées)', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Postes');
    sheet.addRow(['Code', 'Label FR']);
    sheet.addRow(['A1', 'Un']);
    sheet.addRow([]);
    sheet.addRow([42, new Date('2024-03-05T00:00:00Z')]);
    book.addWorksheet('Ignorée').addRow(['x']);
    const rows = await parseImportFile(
      Buffer.from(await book.xlsx.writeBuffer()),
      IMPORT_COLUMNS.JOBS,
    );
    expect(rows).toEqual([
      { rowNumber: 2, values: { code: 'A1', label_fr: 'Un' } },
      { rowNumber: 4, values: { code: '42', label_fr: '2024-03-05' } },
    ]);
  });

  it('refuse un classeur illisible ou trop long', async () => {
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64, 1)]);
    await expect(parseImportFile(zip, IMPORT_COLUMNS.JOBS)).rejects.toBeInstanceOf(ImportFileError);
    const big = ['code;label_fr', ...Array.from({ length: 5001 }, (_, i) => `C${i};L`)].join('\n');
    await expect(parseImportFile(Buffer.from(big), IMPORT_COLUMNS.JOBS)).rejects.toMatchObject({
      fieldErrors: [{ code: 'TOO_MANY_ROWS' }],
    });
  });
});
