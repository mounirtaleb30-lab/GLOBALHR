import { describe, expect, it } from 'vitest';
import {
  REPORT_TEMPLATES,
  REPORT_TEMPLATE_CODES,
  type ReportRow,
  definitionIssues,
  matchesFilter,
  pivotRows,
  reportDefinitionSchema,
  reportPeriodRange,
  reportScheduleInputSchema,
  reportSensitivity,
  sortRows,
  summarize,
} from './index.js';

const rows: ReportRow[] = [
  {
    FULL_NAME: 'Amina Alaoui',
    COMPANY: 'MA01',
    CONTRACT_TYPE: 'CDI',
    FTE: 1,
    AGE: 34,
    HIRE_DATE: '2020-03-01',
  },
  {
    FULL_NAME: 'Bilal Benani',
    COMPANY: 'MA01',
    CONTRACT_TYPE: 'CDD',
    FTE: 0.5,
    AGE: 27,
    HIRE_DATE: '2024-09-15',
  },
  {
    FULL_NAME: 'Chloé Martin',
    COMPANY: 'FR01',
    CONTRACT_TYPE: 'CDI',
    FTE: 1,
    AGE: null,
    HIRE_DATE: '2019-01-07',
  },
];
const filter = (field: string, op: string, value: unknown = null, values: unknown[] = []) =>
  ({ field, op, value, values }) as Parameters<typeof matchesFilter>[1];

describe('rapports — filtres et tri', () => {
  it('égalité sans accents ni casse, contient, listes, comparaisons, vide', () => {
    const t = '2026-11-20';
    expect(
      rows.filter((r) => matchesFilter(r, filter('FULL_NAME', 'CONTAINS', 'chloe'), t)),
    ).toHaveLength(1);
    expect(rows.filter((r) => matchesFilter(r, filter('COMPANY', 'EQ', 'ma01'), t))).toHaveLength(
      2,
    );
    expect(
      rows.filter((r) => matchesFilter(r, filter('CONTRACT_TYPE', 'IN', null, ['CDD']), t)),
    ).toHaveLength(1);
    expect(rows.filter((r) => matchesFilter(r, filter('FTE', 'LT', 1), t))).toHaveLength(1);
    expect(rows.filter((r) => matchesFilter(r, filter('AGE', 'EMPTY'), t))).toHaveLength(1);
    expect(
      rows.filter((r) => matchesFilter(r, filter('AGE', 'BETWEEN', null, [25, 30]), t)),
    ).toHaveLength(1);
    expect(
      rows.filter((r) => matchesFilter(r, filter('HIRE_DATE', 'GTE', '2020-01-01'), t)),
    ).toHaveLength(2);
  });

  it('dates dans les prochains / derniers jours', () => {
    const row = { D: '2026-12-01' };
    expect(matchesFilter(row, filter('D', 'NEXT_DAYS', 15), '2026-11-20')).toBe(true);
    expect(matchesFilter(row, filter('D', 'NEXT_DAYS', 5), '2026-11-20')).toBe(false);
    expect(matchesFilter({ D: '2026-11-10' }, filter('D', 'LAST_DAYS', 30), '2026-11-20')).toBe(
      true,
    );
  });

  it('tri multi-critères, valeurs vides en dernier', () => {
    const sorted = sortRows(rows, [
      { field: 'COMPANY', dir: 'DESC' },
      { field: 'AGE', dir: 'ASC' },
    ]);
    expect(sorted.map((r) => r['FULL_NAME'])).toEqual([
      'Bilal Benani',
      'Amina Alaoui',
      'Chloé Martin',
    ]);
  });
});

describe('rapports — synthèse et tableau croisé', () => {
  it('regroupe, mesure (nombre, somme, moyenne, distincts) et totalise', () => {
    const s = summarize(
      rows,
      ['COMPANY'],
      [
        { field: '*', fn: 'COUNT' },
        { field: 'FTE', fn: 'SUM' },
        { field: 'AGE', fn: 'AVG' },
        { field: 'CONTRACT_TYPE', fn: 'COUNT_DISTINCT' },
      ],
    );
    expect(s.groups).toEqual([
      { keys: ['FR01'], values: [1, 1, null, 1], count: 1 },
      { keys: ['MA01'], values: [2, 1.5, 30.5, 2], count: 2 },
    ]);
    expect(s.totals).toEqual([3, 2.5, 30.5, 2]);
  });

  it('croise lignes et colonnes avec totaux en marge', () => {
    const p = pivotRows(rows, {
      rows: 'COMPANY',
      columns: 'CONTRACT_TYPE',
      measure: { field: '*', fn: 'COUNT' },
    });
    expect(p.rowKeys).toEqual(['FR01', 'MA01']);
    expect(p.columnKeys).toEqual(['CDD', 'CDI']);
    expect(p.cells).toEqual([
      [null, 1],
      [1, 1],
    ]);
    expect(p.rowTotals).toEqual([1, 2]);
    expect(p.columnTotals).toEqual([1, 2]);
    expect(p.total).toBe(3);
  });
});

describe('rapports — définitions, sensibilité, périodes, modèles', () => {
  it('liste sans colonne refusée ; champ inconnu et somme d’un texte signalés', () => {
    expect(reportDefinitionSchema.safeParse({ dataset: 'EMPLOYEES' }).success).toBe(false);
    const d = reportDefinitionSchema.parse({
      dataset: 'EMPLOYEES',
      mode: 'SUMMARY',
      groupBy: ['COMPANY'],
      measures: [{ field: 'FULL_NAME', fn: 'SUM' }],
      filters: [{ field: 'SALARY', op: 'GT', value: 1 }],
    });
    expect(definitionIssues(d)).toEqual(['UNKNOWN_FIELD:SALARY', 'MEASURE_NOT_NUMERIC:FULL_NAME']);
  });

  it('sensibilité : la plus haute des champs utilisés (filtres compris)', () => {
    const base = { dataset: 'EMPLOYEES', columns: ['FULL_NAME'] } as const;
    expect(reportSensitivity(reportDefinitionSchema.parse(base))).toBe('C1');
    expect(
      reportSensitivity(
        reportDefinitionSchema.parse({
          ...base,
          filters: [{ field: 'GENDER', op: 'EQ', value: 'FEMALE' }],
        }),
      ),
    ).toBe('C2');
    expect(
      reportSensitivity(
        reportDefinitionSchema.parse({ dataset: 'PAYROLL', columns: ['FULL_NAME'] }),
      ),
    ).toBe('C1');
    expect(
      reportSensitivity(reportDefinitionSchema.parse({ dataset: 'PAYROLL', columns: ['GROSS'] })),
    ).toBe('C3');
  });

  it('périodes relatives et programmation', () => {
    const p = (preset: string) =>
      reportPeriodRange(
        reportDefinitionSchema.parse({ dataset: 'ABSENCES', columns: ['DAYS'], period: { preset } })
          .period,
        '2026-11-20',
      );
    expect(p('CURRENT_MONTH')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(p('LAST_12_MONTHS')).toEqual({ from: '2025-11-01', to: '2026-10-31' });
    expect(p('ALL')).toBeNull();
    expect(reportScheduleInputSchema.safeParse({ frequency: 'WEEKLY' }).success).toBe(false);
    expect(reportScheduleInputSchema.safeParse({ frequency: 'MONTHLY', monthDay: 1 }).success).toBe(
      true,
    );
  });

  it('modèles de la bibliothèque valides', () => {
    for (const code of REPORT_TEMPLATE_CODES)
      expect(definitionIssues(REPORT_TEMPLATES[code]), code).toEqual([]);
  });
});
