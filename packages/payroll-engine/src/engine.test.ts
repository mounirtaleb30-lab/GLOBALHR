import { describe, expect, it } from 'vitest';
import {
  MOROCCO_PACK,
  type PayrollCalculationError,
  type PayrollDefinition,
  PayrollDefinitionError,
  type PayrollResult,
  calculatePayroll,
  checkDefinition,
  packDefinition,
  preparePayroll,
} from './index.js';

const amounts = (result: PayrollResult) =>
  Object.fromEntries(result.lines.map((l) => [l.code, l.employeeAmount]));
const employer = (result: PayrollResult) =>
  Object.fromEntries(
    result.lines.filter((l) => l.kind === 'CONTRIBUTION').map((l) => [l.code, l.employerAmount]),
  );

const mini = (over: Partial<PayrollDefinition> = {}): PayrollDefinition => ({
  inputs: [{ code: 'SALARY', type: 'number' }],
  constants: [{ code: 'RATE', value: '0.1' }],
  scales: [],
  components: [
    {
      code: 'BASE_PAY',
      kind: 'EARNING',
      order: 1,
      taxable: true,
      subjectToSocial: true,
      base: 'SALARY',
    },
    { code: 'SOCIAL', kind: 'CONTRIBUTION', order: 2, base: 'GROSS_SOCIAL', rateEmployee: 'RATE' },
  ],
  ...over,
});

describe('preparePayroll — contrôle de la définition', () => {
  it('accepte une définition saine et ordonne le calcul par dépendances', () => {
    const prepared = preparePayroll(mini());
    const order = prepared.steps.map((s) =>
      s.type === 'component' ? s.component.def.code : s.name,
    );
    expect(order.indexOf('BASE_PAY')).toBeLessThan(order.indexOf('GROSS_SOCIAL'));
    expect(order.indexOf('GROSS_SOCIAL')).toBeLessThan(order.indexOf('SOCIAL'));
  });

  it('détecte un cycle et en donne le chemin', () => {
    const issues = checkDefinition(
      mini({
        components: [
          { code: 'A', kind: 'INFO', order: 1, amount: 'B + 1' },
          { code: 'B', kind: 'INFO', order: 2, amount: 'A_BASE + 1' },
        ],
      }),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe('CYCLE');
    expect(issues[0]?.cycle).toEqual(['A', 'B', 'A']);
  });

  it('détecte un cycle passant par un agrégat (gain qui dépend du brut)', () => {
    const issues = checkDefinition(
      mini({
        components: [
          { code: 'PAY', kind: 'EARNING', order: 1, amount: 'SALARY' },
          { code: 'TOPUP', kind: 'EARNING', order: 2, amount: 'GROSS * 0.1' },
        ],
      }),
    );
    expect(issues.map((i) => i.code)).toEqual(['CYCLE']);
    expect(issues[0]?.cycle).toContain('GROSS');
  });

  it('refuse une auto-référence', () => {
    const issues = checkDefinition(
      mini({ components: [{ code: 'A', kind: 'INFO', order: 1, amount: 'A + 1' }] }),
    );
    expect(issues[0]?.code).toBe('CYCLE');
  });

  it('collecte toutes les anomalies (noms, expressions, barèmes, règles de nature)', () => {
    const issues = checkDefinition({
      inputs: [
        { code: 'SALARY', type: 'number', default: 'abc' },
        { code: 'GROSS', type: 'number' },
      ],
      constants: [
        { code: 'SALARY', value: '1' },
        { code: 'bad', value: '1' },
        { code: 'K', value: '1e5' },
      ],
      scales: [
        {
          code: 'S',
          mode: 'PROGRESSIVE',
          brackets: [
            { from: '10', rate: '0.1' },
            { from: '5', rate: '0.2' },
          ],
        },
      ],
      components: [
        { code: 'X', kind: 'DEDUCTION', order: 1, taxable: true, amount: 'SALARY *' },
        { code: 'Y', kind: 'EARNING', order: 2, rateEmployer: '0.1', scale: 'NOPE', amount: '1' },
        { code: 'Z', kind: 'EARNING', order: 3 },
        { code: 'W', kind: 'INFO', order: 4, base: 'SALARY', amount: 'UNKNOWN + RATE_EMPLOYEE' },
      ],
    });
    const codes = issues.map((i) => `${i.path}:${i.code}`);
    expect(codes).toEqual(
      expect.arrayContaining([
        'inputs.SALARY:INVALID_DEFAULT',
        'inputs.GROSS:RESERVED_NAME',
        'constants.SALARY:DUPLICATE_CODE',
        'constants.bad:INVALID_CODE',
        'constants.K:INVALID_NUMBER',
        'scales.S:INVALID_SCALE',
        'components.X.taxable:NOT_ALLOWED',
        'components.X.amount:EXPRESSION',
        'components.Y.rateEmployer:NOT_ALLOWED',
        'components.Y.rateEmployer:MISSING_BASE',
        'components.Y.scale:UNKNOWN_SCALE',
        'components.Z:NO_AMOUNT',
        'components.W.amount:EXPRESSION',
      ]),
    );
    expect(issues.find((i) => i.path === 'components.X.amount')?.detail).toBe('SYNTAX');
  });

  it('refuse un nom dérivé en collision (CODE_BASE déclaré ailleurs)', () => {
    const issues = checkDefinition(
      mini({
        constants: [
          { code: 'SOCIAL_BASE', value: '1' },
          { code: 'RATE', value: '0.1' },
        ],
      }),
    );
    expect(issues.map((i) => i.code)).toContain('DUPLICATE_CODE');
  });

  it('lève PayrollDefinitionError avec la liste des anomalies', () => {
    expect(() => preparePayroll(mini({ precision: 9 }))).toThrow(PayrollDefinitionError);
  });
});

describe('calculatePayroll — mécanique', () => {
  const prepared = preparePayroll(mini());

  it('calcule, arrondit au centime et totalise', () => {
    const result = calculatePayroll(prepared, { SALARY: '1234.565' });
    expect(amounts(result)).toEqual({ BASE_PAY: '1234.57', SOCIAL: '123.46' });
    expect(result.totals.NET_PAY).toBe('1111.11');
    expect(result.totals.EMPLOYER_COST).toBe('1234.57');
  });

  it('refuse une entrée absente sans défaut, inconnue ou mal typée', () => {
    const fail = (inputs: Record<string, unknown>) => {
      try {
        calculatePayroll(prepared, inputs);
      } catch (error) {
        return (error as PayrollCalculationError).code;
      }
      return 'OK';
    };
    expect(fail({})).toBe('MISSING_INPUT');
    expect(fail({ SALARY: '1', OTHER: 1 })).toBe('UNKNOWN_INPUT');
    expect(fail({ SALARY: 'mille' })).toBe('INVALID_INPUT');
    expect(fail({ SALARY: 1000 })).toBe('OK');
  });

  it('échoue sur un résultat absent ou une erreur d’évaluation (jamais de 0 implicite)', () => {
    const p = preparePayroll(
      mini({
        inputs: [
          { code: 'SALARY', type: 'number' },
          { code: 'HOURS', type: 'number', default: null },
        ],
        components: [
          { code: 'PAY', kind: 'EARNING', order: 1, amount: 'SALARY * HOURS' },
          { code: 'RATIO', kind: 'INFO', order: 2, amount: 'SALARY / (HOURS - HOURS)' },
        ],
      }),
    );
    expect(() => calculatePayroll(p, { SALARY: 100 })).toThrow(
      expect.objectContaining({ code: 'NULL_RESULT', subject: 'PAY.amount' }),
    );
    expect(() => calculatePayroll(p, { SALARY: 100, HOURS: 2 })).toThrow(
      expect.objectContaining({ code: 'EVALUATION', subject: 'RATIO.amount' }),
    );
  });

  it('écarte une rubrique non applicable : absente du bulletin, ses variables valent 0', () => {
    const p = preparePayroll(
      mini({
        components: [
          { code: 'PAY', kind: 'EARNING', order: 1, amount: 'SALARY' },
          {
            code: 'BONUS',
            kind: 'EARNING',
            order: 2,
            applicability: 'SALARY > 5000',
            amount: '100',
          },
          { code: 'CHECK', kind: 'INFO', order: 3, amount: 'BONUS + BONUS_BASE + 1' },
        ],
      }),
    );
    const result = calculatePayroll(p, { SALARY: 1000 });
    expect(result.skipped).toEqual(['BONUS']);
    expect(amounts(result)).toEqual({ PAY: '1000.00', CHECK: '1.00' });
  });

  it('explique chaque étape, avec la trace des sous-expressions sur demande', () => {
    const result = calculatePayroll(prepared, { SALARY: 1000 }, { trace: true });
    const social = result.lines.find((l) => l.code === 'SOCIAL');
    expect(social?.explanation.steps.map((s) => [s.field, s.expression, s.value])).toEqual([
      ['base', 'GROSS_SOCIAL', '1000'],
      ['rateEmployee', 'RATE', '0.1'],
      ['amount', 'BASE * RATE_EMPLOYEE', '100.00'],
    ]);
    expect(social?.explanation.steps[0]?.trace).toBeDefined();
  });

  it('est déterministe (même définition, mêmes entrées, même résultat)', () => {
    const a = calculatePayroll(prepared, { SALARY: '2500' }, { trace: true });
    const b = calculatePayroll(prepared, { SALARY: '2500' }, { trace: true });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe('rubrique désactivée', () => {
  it('n’est pas calculée, vaut 0 pour les autres et reste citable', () => {
    const p = preparePayroll(
      mini({
        components: [
          { code: 'PAY', kind: 'EARNING', order: 1, amount: 'SALARY' },
          { code: 'BONUS', kind: 'EARNING', order: 2, active: false, amount: '100' },
          { code: 'CHECK', kind: 'INFO', order: 3, amount: 'BONUS + 1' },
        ],
      }),
    );
    const r = calculatePayroll(p, { SALARY: 1000 });
    expect(r.inactive).toEqual(['BONUS']);
    expect(r.skipped).toEqual([]);
    expect(amounts(r)).toEqual({ PAY: '1000.00', CHECK: '1.00' });
    expect(r.totals.GROSS).toBe('1000.00');
  });
});

describe('barèmes', () => {
  const def = (mode: 'PROGRESSIVE' | 'LOOKUP'): PayrollDefinition => ({
    inputs: [{ code: 'V', type: 'number' }],
    constants: [],
    scales: [
      mode === 'PROGRESSIVE'
        ? {
            code: 'S',
            mode,
            brackets: [
              { from: '100', rate: '0' },
              { from: '1000', rate: '0.1', deduction: '100' },
            ],
          }
        : {
            code: 'S',
            mode,
            brackets: [
              { from: '2', value: '0.05' },
              { from: '5', value: '0.10' },
            ],
          },
    ],
    components: [{ code: 'R', kind: 'INFO', order: 1, base: 'V', scale: 'S' }],
  });

  it('PROGRESSIVE : assiette × taux − somme à déduire ; sous la première borne : 0', () => {
    const p = preparePayroll(def('PROGRESSIVE'));
    expect(amounts(calculatePayroll(p, { V: 2500 })).R).toBe('150.00');
    const below = calculatePayroll(p, { V: 50 }).lines[0];
    expect(below?.employeeAmount).toBe('0.00');
    expect(below?.explanation.scale?.bracket).toBeNull();
  });

  it('LOOKUP : valeur de la tranche (borne inférieure incluse)', () => {
    const p = preparePayroll(def('LOOKUP'));
    expect(calculatePayroll(p, { V: 5 }).lines[0]?.explanation.scale?.value).toBe('0.1');
    expect(calculatePayroll(p, { V: 4.99 }).lines[0]?.explanation.scale?.value).toBe('0.05');
  });
});

/**
 * Cas de référence du pack Maroc, calculés à la main dans docs/payroll/cas-tests-maroc.md :
 * toute divergence est soit une erreur du moteur, soit une modification du pack à justifier.
 */
describe('pack Maroc (pré-rempli, à valider)', () => {
  const prepared = preparePayroll(packDefinition(MOROCCO_PACK));

  it('le pack est une définition valide', () => {
    expect(checkDefinition(packDefinition(MOROCCO_PACK))).toEqual([]);
  });

  it('cas 1 — 8 000 MAD, 6 ans, 2 personnes à charge', () => {
    const r = calculatePayroll(prepared, {
      BASE_SALARY: '8000',
      SENIORITY_YEARS: 6,
      DEPENDENTS: 2,
    });
    expect(amounts(r)).toEqual({
      SALARY_BASE: '8000.00',
      SENIORITY: '800.00',
      CNSS: '268.80',
      AMO: '198.88',
      FAMILY_ALLOWANCES: '0.00',
      VOCATIONAL_TRAINING: '0.00',
      PROFESSIONAL_EXPENSES: '2200.00',
      NET_TAXABLE: '6132.32',
      IR_GROSS: '393.13',
      FAMILY_CHARGES: '83.34',
      INCOME_TAX: '309.79',
    });
    expect(employer(r)).toEqual({
      CNSS: '538.80',
      AMO: '361.68',
      FAMILY_ALLOWANCES: '563.20',
      VOCATIONAL_TRAINING: '140.80',
    });
    expect(r.totals).toMatchObject({
      GROSS: '8800.00',
      GROSS_TAXABLE: '8800.00',
      GROSS_SOCIAL: '8800.00',
      EMPLOYEE_CONTRIBUTIONS: '467.68',
      EMPLOYER_CONTRIBUTIONS: '1604.48',
      TAXES: '309.79',
      NET_PAY: '8022.53',
      EMPLOYER_COST: '10404.48',
    });
    expect(r.skipped).toEqual(
      expect.arrayContaining([
        'CIMR',
        'UNPAID_ABSENCE',
        'OVERTIME',
        'EXCEPTIONAL_BONUS',
        'ADVANCE',
      ]),
    );
    const cnss = r.lines.find((l) => l.code === 'CNSS');
    expect(cnss).toMatchObject({ base: '6000.00', baseBeforeCeiling: '8800.00' });
  });

  it('cas 2 — 3 500 MAD, 1 an : frais professionnels à 35 %, pas d’IR', () => {
    const r = calculatePayroll(prepared, { BASE_SALARY: '3500', SENIORITY_YEARS: 1 });
    expect(amounts(r)).toMatchObject({
      SENIORITY: '0.00',
      CNSS: '156.80',
      AMO: '79.10',
      PROFESSIONAL_EXPENSES: '1225.00',
      NET_TAXABLE: '2039.10',
      IR_GROSS: '0.00',
      INCOME_TAX: '0.00',
    });
    expect(r.totals).toMatchObject({
      NET_PAY: '3264.10',
      EMPLOYER_CONTRIBUTIONS: '738.15',
      EMPLOYER_COST: '4238.15',
    });
  });

  it('cas 5 — 8 000 MAD, moins de 2 ans, 2 personnes à charge (scénario E2E)', () => {
    const r = calculatePayroll(prepared, {
      BASE_SALARY: '8000',
      SENIORITY_YEARS: 0,
      DEPENDENTS: 2,
    });
    expect(amounts(r)).toMatchObject({
      SENIORITY: '0.00',
      AMO: '180.80',
      PROFESSIONAL_EXPENSES: '2000.00',
      NET_TAXABLE: '5550.40',
      IR_GROSS: '276.75',
      INCOME_TAX: '193.41',
    });
    expect(r.totals).toMatchObject({
      NET_PAY: '7356.99',
      EMPLOYER_CONTRIBUTIONS: '1507.60',
      EMPLOYER_COST: '9507.60',
    });
  });

  it('cas 3 — 30 000 MAD, 22 ans, 8 personnes à charge, CIMR 6 %, variables', () => {
    const r = calculatePayroll(prepared, {
      BASE_SALARY: '30000',
      SENIORITY_YEARS: 22,
      DEPENDENTS: 8,
      CIMR_RATE: '0.06',
      OVERTIME_HOURS_25: 10,
      BONUS: '2000',
      BENEFIT_IN_KIND: '500',
      SALARY_ADVANCE: '1000',
    });
    expect(amounts(r)).toEqual({
      SALARY_BASE: '30000.00',
      OVERTIME: '1963.38',
      SENIORITY: '6392.68',
      EXCEPTIONAL_BONUS: '2000.00',
      BENEFITS_IN_KIND: '500.00',
      CNSS: '268.80',
      AMO: '923.35',
      FAMILY_ALLOWANCES: '0.00',
      VOCATIONAL_TRAINING: '0.00',
      CIMR: '2451.36',
      PROFESSIONAL_EXPENSES: '2916.67',
      NET_TAXABLE: '34295.88',
      IR_GROSS: '10406.15',
      FAMILY_CHARGES: '250.02',
      INCOME_TAX: '10156.13',
      ADVANCE: '1000.00',
    });
    expect(employer(r)).toEqual({
      CNSS: '538.80',
      AMO: '1679.18',
      FAMILY_ALLOWANCES: '2614.79',
      VOCATIONAL_TRAINING: '653.70',
      CIMR: '3186.77',
    });
    expect(r.totals).toMatchObject({
      GROSS: '40856.06',
      EMPLOYEE_CONTRIBUTIONS: '3643.51',
      EMPLOYER_CONTRIBUTIONS: '8673.24',
      DEDUCTIONS: '1000.00',
      NET_PAY: '25556.42',
      EMPLOYER_COST: '49529.30',
    });
    expect(r.lines.find((l) => l.code === 'OVERTIME')?.base).toBe('157.07');
  });

  it('cas 4 — 7 800 MAD, 2 jours d’absence non rémunérée, 3 ans, 1 personne à charge', () => {
    const r = calculatePayroll(prepared, {
      BASE_SALARY: '7800',
      SENIORITY_YEARS: 3,
      DEPENDENTS: 1,
      UNPAID_ABSENCE_DAYS: 2,
    });
    expect(amounts(r)).toMatchObject({
      SALARY_BASE: '7800.00',
      UNPAID_ABSENCE: '-600.00',
      SENIORITY: '360.00',
      CNSS: '268.80',
      AMO: '170.86',
      PROFESSIONAL_EXPENSES: '1890.00',
      NET_TAXABLE: '5230.34',
      IR_GROSS: '212.74',
      FAMILY_CHARGES: '41.67',
      INCOME_TAX: '171.07',
    });
    expect(r.totals.GROSS).toBe('7560.00');
    expect(r.totals.NET_PAY).toBe('6949.27');
  });

  it('cas 6 — entrée le 16 d’un mois de 30 jours (prorata), 1 jour de congé non payé validé', () => {
    const r = calculatePayroll(prepared, {
      BASE_SALARY: '9000',
      SENIORITY_YEARS: 0,
      PERIOD_DAYS: 30,
      EMPLOYED_DAYS: 15,
      LEAVE_UNPAID_DAYS: 1,
    });
    expect(amounts(r)).toMatchObject({
      SALARY_BASE: '4500.00',
      UNPAID_ABSENCE: '-346.15',
      CNSS: '186.09',
      AMO: '93.88',
      PROFESSIONAL_EXPENSES: '1453.85',
      NET_TAXABLE: '2420.03',
      INCOME_TAX: '0.00',
    });
    expect(r.totals).toMatchObject({ GROSS: '4153.85', NET_PAY: '3873.88' });
  });

  it('cas 7 — cas 1 + prime de transport 600 et prime de panier 1 000 (exonérées jusqu’au plafond)', () => {
    const r = calculatePayroll(prepared, {
      BASE_SALARY: '8000',
      SENIORITY_YEARS: 6,
      DEPENDENTS: 2,
      TRANSPORT_ALLOWANCE: '600',
      MEAL_ALLOWANCE: '1000',
    });
    expect(amounts(r)).toMatchObject({
      TRANSPORT_EXEMPT: '500.00',
      TRANSPORT_TAXABLE: '100.00',
      MEAL_EXEMPT: '889.20',
      MEAL_TAXABLE: '110.80',
      AMO: '203.64',
      PROFESSIONAL_EXPENSES: '2252.70',
      NET_TAXABLE: '6285.66',
      INCOME_TAX: '340.46',
    });
    expect(r.totals).toMatchObject({
      GROSS: '10400.00',
      GROSS_TAXABLE: '9010.80',
      GROSS_SOCIAL: '9010.80',
      NET_PAY: '9587.10',
    });
    // Sans prime : aucune ligne (ni exonérée ni imposable)
    const plain = calculatePayroll(prepared, { BASE_SALARY: '8000', SENIORITY_YEARS: 6 });
    expect(plain.lines.map((l) => l.code)).not.toContain('TRANSPORT_EXEMPT');
  });

  it('le barème de l’IR est continu aux bornes', () => {
    const ir = MOROCCO_PACK.scales.find((s) => s.code === 'IR_MONTHLY');
    const brackets = ir?.brackets ?? [];
    for (let i = 1; i < brackets.length; i += 1) {
      const prev = brackets[i - 1];
      const next = brackets[i];
      if (!prev || !next) continue;
      const at = Number(next.from);
      const left = at * Number(prev.rate) - Number(prev.deduction ?? 0);
      const right = at * Number(next.rate) - Number(next.deduction ?? 0);
      expect(Math.abs(left - right)).toBeLessThan(0.02);
    }
  });
});
