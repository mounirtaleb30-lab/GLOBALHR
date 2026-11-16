import { type PayrollExportDefinition, payrollExportDefinitionSchema } from '@ghr/contracts';
import {
  MOROCCO_PACK,
  calculatePayroll,
  packDefinition,
  preparePayroll,
} from '@ghr/payroll-engine';
import { describe, expect, it } from 'vitest';
import { EXPORT_LIBRARY } from './export-library.js';
import {
  type ExportEmployee,
  type ExportInput,
  compileDefinition,
  formatField,
  renderExport,
} from './export-render.js';

const prepared = preparePayroll(packDefinition(MOROCCO_PACK));
const vocabulary = {
  components: MOROCCO_PACK.components.map((c) => c.code),
  inputs: MOROCCO_PACK.inputs.filter((i) => i.type === 'number').map((i) => i.code),
};
const library = (code: string) => {
  const item = EXPORT_LIBRARY.find((t) => t.code === code)!;
  return structuredClone(item.definition);
};

/** Collaborateur fictif (cas de référence n° 7 pour le salaire) */
function employee(
  number: string,
  name: [string, string],
  input: Record<string, string | number>,
  extra: Record<string, string | null> = {},
): ExportEmployee {
  const result = calculatePayroll(prepared, {
    BASE_SALARY: '8000',
    SENIORITY_YEARS: 6,
    DEPENDENTS: 2,
    PERIOD_DAYS: 31,
    EMPLOYED_DAYS: 31,
    ...input,
  });
  return {
    ref: { employeeNumber: number, displayName: `${name[0]} ${name[1]}` },
    values: {
      EMPLOYEE_NUMBER: number,
      FIRST_NAME: name[0],
      LAST_NAME: name[1],
      FULL_NAME: `${name[0]} ${name[1]}`,
      HIRE_DATE: '2020-01-01',
      TERMINATION_DATE: null,
      SOCIAL_SECURITY_NUMBER: '123456789',
      IBAN: 'MA64011519000001205000534921',
      BIC: 'BCMAMAMC',
      BANK_ACCOUNT: '011519000001205000534921',
      BANK_NAME: 'Banque exemple',
      ACCOUNT_HOLDER: `${name[0]} ${name[1]}`,
      ...extra,
    },
    lines: result.lines,
    totals: result.totals,
    inputs: result.inputs,
  };
}

const FILE = {
  PERIOD: '2026-10',
  PERIOD_START: '2026-10-01',
  PERIOD_END: '2026-10-31',
  PAYMENT_DATE: '2026-10-31',
  CREATION_DATE: '2026-11-02',
  CREATED_AT: '2026-11-02T09:30:00.000Z',
  EXPORT_ID: '0195f000-0000-7000-8000-000000000001',
  COMPANY_CODE: 'MA01',
  COMPANY_NAME: 'Atlas & Fils SA',
  COMPANY_REGISTRATION: 'RC 1234',
  COMPANY_TAX_ID: 'IF 5678',
  COMPANY_SOCIAL_SECURITY: '1234567',
  CURRENCY: 'MAD',
};

const input = (definition: PayrollExportDefinition, employees: ExportEmployee[]): ExportInput => ({
  definition,
  vocabulary,
  file: FILE,
  employees,
});

const yasmine = () =>
  employee('000001', ['Yasmine', 'Idrissi'], {
    TRANSPORT_ALLOWANCE: '600',
    MEAL_ALLOWANCE: '1000',
  });
const karim = () =>
  employee(
    '000002',
    ['Karim', 'Alaoui'],
    {},
    { IBAN: null, BIC: null, BANK_ACCOUNT: null, ACCOUNT_HOLDER: null, BANK_NAME: null },
  );

describe('bibliothèque de modèles', () => {
  it('chaque modèle pré-rempli est valide et se compile avec les règles marocaines', () => {
    for (const item of EXPORT_LIBRARY) {
      const definition = payrollExportDefinitionSchema.parse(item.definition);
      expect(compileDefinition(definition, vocabulary).issues).toEqual([]);
    }
  });
});

describe('export CSV (virements)', () => {
  it('une ligne par salarié payé ; compte manquant = anomalie bloquante', () => {
    const out = renderExport(input(library('GENERIC_TRANSFER_CSV'), [yasmine(), karim()]));
    expect(out.fileName).toBe('virements-MA01-2026-10.csv');
    expect([...out.content.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = out.content.subarray(3).toString('utf8').split('\r\n');
    expect(lines[0]).toBe('Matricule;Bénéficiaire;Compte;BIC;Montant;Devise;Libellé');
    expect(lines[1]).toBe(
      '000001;Yasmine Idrissi;MA64011519000001205000534921;BCMAMAMC;9587,10;MAD;Salaire 2026-10',
    );
    expect(out.rowCount).toBe(2);
    expect(out.anomalies.map((a) => [a.rule, a.employee?.employeeNumber])).toEqual([
      ['REQUIRED_MISSING', '000002'],
      ['REQUIRED_MISSING', '000002'],
    ]);
  });

  it('filtre et guillemets', () => {
    const definition = library('GENERIC_TRANSFER_CSV');
    definition.filter = 'EMPLOYEE_NUMBER != "000002"';
    definition.csv!.quoteAll = true;
    const out = renderExport(
      input(definition, [
        employee('000001', ['Yas"mine', 'Idrissi'], {}, { ACCOUNT_HOLDER: 'Idrissi; Yasmine' }),
        karim(),
      ]),
    );
    expect(out.anomalies).toEqual([]);
    expect(out.warnings.map((w) => w.rule)).toEqual(['ROWS_FILTERED']);
    const line = out.content.subarray(3).toString('utf8').split('\r\n')[1]!;
    expect(line.startsWith('"000001";"Idrissi; Yasmine";')).toBe(true);
  });
});

describe('export XML (SEPA)', () => {
  it('lot SEPA avec totaux de contrôle ; paramètres vides = anomalie', () => {
    const definition = library('SEPA_PAIN_001');
    const empty = renderExport(input(definition, [yasmine()]));
    expect(empty.anomalies.map((a) => a.rule)).toEqual(['REQUIRED_MISSING', 'REQUIRED_MISSING']);

    definition.parameters = [
      { code: 'DEBTOR_IBAN', label: 'IBAN', value: 'FR7630006000011234567890189' },
      { code: 'DEBTOR_BIC', label: 'BIC', value: 'AGRIFRPP' },
    ];
    const out = renderExport(input(definition, [yasmine(), yasmine()]));
    expect(out.anomalies).toEqual([]);
    const xml = out.content.toString('utf8');
    expect(xml).toContain('<MsgId>0195f000000070008000000000000001</MsgId>');
    expect(xml).toContain('<CreDtTm>2026-11-02T09:30:00</CreDtTm>');
    expect(xml.match(/<NbOfTxs>2<\/NbOfTxs>/g)).toHaveLength(2);
    expect(xml).toContain('<CtrlSum>19174.20</CtrlSum>');
    expect(xml).toContain('<InstdAmt Ccy="MAD">9587.10</InstdAmt>');
    expect(xml).toContain('<Nm>Atlas &amp; Fils SA</Nm>');
    expect(xml.match(/<CdtTrfTxInf>/g)).toHaveLength(2);
    expect(out.fileName).toBe('sepa-MA01-2026-10.xml');
  });

  it('IBAN manquant dans une transaction : anomalie', () => {
    const definition = library('SEPA_PAIN_001');
    definition.parameters.forEach((p) => (p.value = 'X'));
    const out = renderExport(input(definition, [karim()]));
    expect(out.anomalies.map((a) => [a.rule, a.employee?.employeeNumber])).toEqual([
      ['REQUIRED_MISSING', '000002'],
      ['REQUIRED_MISSING', '000002'],
    ]);
  });
});

describe('export à largeur fixe (CNSS, indicatif)', () => {
  it('enregistrements de 260 caractères, Latin-1, contrôles', () => {
    const out = renderExport(
      input(library('CNSS_MA_BDS'), [
        yasmine(),
        employee('000003', ['Ḥasna', 'Bennani'], {}, { SOCIAL_SECURITY_NUMBER: null }),
      ]),
    );
    expect(out.fileName).toBe('DS_1234567_202610.txt');
    const lines = out.content.toString('latin1').split('\r\n').filter(Boolean);
    expect(lines.map((l) => l.slice(0, 3))).toEqual(['B00', 'B01', 'B02', 'B02', 'B03']);
    for (const l of lines) expect(l).toHaveLength(260);
    expect(lines[2]!.slice(0, 25)).toBe('B021234567202610123456789');
    expect(lines[2]!.slice(25, 41)).toBe('IDRISSI YASMINE ');
    // Jours plafonnés à 26, salaire plafonné à 6 000
    expect(lines[2]!.slice(87, 89)).toBe('26');
    expect(lines[2]!.slice(102, 115)).toBe('0000000600000');
    // Lettre hors ASCII : accent retiré (option « ascii »)
    expect(lines[3]!.slice(25, 41)).toBe('BENNANI HASNA   ');
    expect(out.anomalies.map((a) => [a.rule, a.employee?.employeeNumber])).toEqual([
      ['REQUIRED_MISSING', '000003'],
    ]);
  });

  it('identifiant trop long : jamais tronqué', () => {
    const definition = library('CNSS_MA_BDS');
    const out = renderExport({
      ...input(definition, [yasmine()]),
      file: { ...FILE, COMPANY_SOCIAL_SECURITY: '123456789' },
    });
    expect(new Set(out.anomalies.map((a) => a.rule))).toEqual(new Set(['VALUE_TOO_LONG']));
  });
});

describe('écritures comptables', () => {
  it('journal équilibré, cumulé par compte', () => {
    const out = renderExport(input(library('ACCOUNTING_MA_JOURNAL'), [yasmine(), karim()]));
    expect(out.anomalies).toEqual([]);
    const lines = out.content.subarray(3).toString('utf8').split('\r\n').filter(Boolean);
    expect(lines[0]).toBe('Journal;Date;Compte;Libellé;Débit;Crédit');
    const debit = lines
      .slice(1)
      .reduce((t, l) => t + Number(l.split(';')[4]!.replace(',', '.')), 0);
    const credit = lines
      .slice(1)
      .reduce((t, l) => t + Number(l.split(';')[5]!.replace(',', '.')), 0);
    expect(debit.toFixed(2)).toBe(credit.toFixed(2));
    expect(lines.some((l) => l.startsWith('PAIE;31/10/2026;6171;Rémunérations du personnel'))).toBe(
      true,
    );
  });

  it('rubrique non imputée : écritures déséquilibrées signalées', () => {
    const definition = library('ACCOUNTING_MA_JOURNAL');
    definition.accounting!.lines = definition.accounting!.lines.filter(
      (l) => l.source !== 'INCOME_TAX',
    );
    const out = renderExport(input(definition, [yasmine()]));
    expect(out.anomalies.map((a) => a.rule)).toEqual(['UNBALANCED']);
  });
});

describe('contrôle des définitions', () => {
  it('variable inconnue, nom réservé, bloc XML mal fermé, source comptable inconnue', () => {
    const csv = library('GENERIC_TRANSFER_CSV');
    csv.rowRecords[0]!.fields[0]!.value = 'UNKNOWN_VAR';
    csv.parameters = [{ code: 'NET_PAY', label: 'x', value: '1' }];
    expect(compileDefinition(csv, vocabulary).issues.map((i) => i.code)).toEqual([
      'RESERVED_NAME',
      'EXPRESSION_INVALID',
    ]);
    const xml = library('SEPA_PAIN_001');
    xml.xml = '<a>{{#rows}}<b>{{ NET_PAY }}</b>';
    expect(compileDefinition(xml, vocabulary).issues.map((i) => i.code)).toEqual([
      'XML_ROWS_BLOCK',
    ]);
    const accounting = library('ACCOUNTING_MA_JOURNAL');
    accounting.accounting!.lines[0]!.source = 'NOT_A_COMPONENT';
    expect(compileDefinition(accounting, vocabulary).issues.map((i) => i.code)).toEqual([
      'UNKNOWN_SOURCE',
    ]);
    // Variable d'une ligne dans un en-tête : refusée
    const header = library('CNSS_MA_BDS');
    header.headers[0]!.fields[0]!.value = 'NET_PAY';
    expect(compileDefinition(header, vocabulary).issues.map((i) => i.code)).toEqual([
      'EXPRESSION_INVALID',
    ]);
  });
});

describe('mise en forme', () => {
  it('montants, dates, cadrage, troncature', () => {
    const amount = { label: 'm', value: 'x', type: 'AMOUNT' as const };
    expect(formatField({ ...amount, impliedDecimals: true }, '12.345').text).toBe('1235');
    expect(formatField({ ...amount, decimals: 0 }, '12.5').text).toBe('13');
    expect(formatField({ ...amount, width: 8, pad: '0' }, '-3.5').text).toBe('-0003.50');
    expect(formatField({ ...amount, width: 3 }, '1000').issue?.rule).toBe('VALUE_TOO_LONG');
    expect(formatField({ ...amount }, 'abc').issue?.rule).toBe('EVALUATION_FAILED');
    const date = { label: 'd', value: 'x', type: 'DATE' as const };
    expect(formatField({ ...date, dateFormat: 'DDMMYY' }, '2026-10-31').text).toBe('311026');
    expect(formatField({ ...date, dateFormat: 'MMYYYY' }, '2026-10-31').text).toBe('102026');
    const label = { label: 't', value: 'x', type: 'TEXT' as const };
    expect(formatField({ ...label, width: 5 }, 'Bennani').text).toBe('Benna');
    expect(formatField({ ...label, width: 5, align: 'RIGHT' }, 'ab').text).toBe('   ab');
    expect(formatField({ ...label, ascii: true, uppercase: true }, 'Élève ñ').text).toBe('ELEVE N');
    expect(formatField({ ...label, required: true }, '').issue?.rule).toBe('REQUIRED_MISSING');
  });
});
