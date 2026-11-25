import { describe, expect, it } from 'vitest';
import {
  FixedElementError,
  addFixedElement,
  codeFromLabel,
  fixedElementsOf,
  removeFixedElement,
  saveFixedAmountsSchema,
  updateFixedElement,
} from './fixed-elements.js';
import {
  IMPORT_COLUMNS,
  IMPORT_FAMILIES,
  IMPORT_KINDS,
  IMPORT_KIND_PERMISSIONS,
} from '../imports/index.js';
import { autoKey } from '../performance/index.js';
import type { PayrollContent } from './index.js';

const L = (fr: string) => ({ fr, en: fr, ar: fr });

/** Contenu de règles minimal : salaire de base et un élément « avancé » façon pack */
const content = (): PayrollContent => ({
  precision: 2,
  legalReference: '',
  inputs: [
    { code: 'BASE_SALARY', type: 'number', source: 'EMPLOYEE', label: L('Salaire') },
    {
      code: 'TRANSPORT_ALLOWANCE',
      type: 'number',
      source: 'RECURRING',
      default: '0',
      label: L('Prime de transport'),
    },
  ],
  constants: [{ code: 'TRANSPORT_CAP', value: '500', label: L('Plafond') }],
  scales: [],
  components: [
    {
      code: 'SALARY_BASE',
      kind: 'EARNING',
      order: 10,
      taxable: true,
      subjectToSocial: true,
      amount: 'BASE_SALARY',
      label: L('Salaire de base'),
    },
    {
      code: 'TRANSPORT_EXEMPT',
      kind: 'BENEFIT',
      order: 20,
      applicability: 'TRANSPORT_ALLOWANCE > 0',
      amount: 'min(TRANSPORT_ALLOWANCE * EMPLOYED_DAYS / PERIOD_DAYS, TRANSPORT_CAP)',
      label: L('Transport exonéré'),
    },
    {
      code: 'TRANSPORT_TAXABLE',
      kind: 'EARNING',
      order: 21,
      taxable: true,
      subjectToSocial: true,
      applicability: 'TRANSPORT_ALLOWANCE * EMPLOYED_DAYS / PERIOD_DAYS > TRANSPORT_CAP',
      amount: 'TRANSPORT_ALLOWANCE * EMPLOYED_DAYS / PERIOD_DAYS - TRANSPORT_CAP',
      label: L('Transport imposable'),
    },
    { code: 'IR', kind: 'TAX', order: 100, amount: 'GROSS_TAXABLE * 0.1', label: L('IR') },
  ],
});

const panier = {
  code: 'PANIER',
  label: L('Prime de panier'),
  kind: 'EARNING' as const,
  taxable: true,
  subjectToSocial: false,
  prorata: true,
  active: true,
};

describe('éléments fixes de paie (ADR-079)', () => {
  it('reconnaît un élément avancé (pack) et ajoute un élément simple après les gains', () => {
    const [transport] = fixedElementsOf(content());
    expect(transport).toMatchObject({
      code: 'TRANSPORT_ALLOWANCE',
      mode: 'ADVANCED',
      components: ['TRANSPORT_EXEMPT', 'TRANSPORT_TAXABLE'],
      prorata: true,
      active: true,
    });
    const next = addFixedElement(content(), panier);
    const added = fixedElementsOf(next).find((e) => e.code === 'PANIER_AMOUNT')!;
    expect(added).toMatchObject({
      mode: 'SIMPLE',
      kind: 'EARNING',
      taxable: true,
      subjectToSocial: false,
      prorata: true,
    });
    const component = next.components.find((c) => c.code === 'PANIER')!;
    expect(component).toMatchObject({
      order: 22,
      applicability: 'PANIER_AMOUNT > 0',
      amount: 'PANIER_AMOUNT * EMPLOYED_DAYS / PERIOD_DAYS',
    });
    expect(next.inputs.at(-1)).toMatchObject({
      code: 'PANIER_AMOUNT',
      source: 'RECURRING',
      default: '0',
    });
    // Code déjà pris (rubrique, dérivé ou entrée)
    expect(() => addFixedElement(next, panier)).toThrow(FixedElementError);
    expect(() => addFixedElement(content(), { ...panier, code: 'SALARY_BASE' })).toThrow(
      'CODE_TAKEN',
    );
  });

  it('modifie un élément simple (retenue, sans prorata) et n’autorise sur un avancé que libellé et activation', () => {
    const base = addFixedElement(content(), panier);
    const deduction = updateFixedElement(base, 'PANIER_AMOUNT', {
      kind: 'DEDUCTION',
      prorata: false,
      active: false,
    });
    const c = deduction.components.find((x) => x.code === 'PANIER')!;
    expect(c).toMatchObject({ kind: 'DEDUCTION', amount: 'PANIER_AMOUNT', active: false });
    expect(c).not.toHaveProperty('taxable');
    expect(fixedElementsOf(deduction).find((e) => e.code === 'PANIER_AMOUNT')?.active).toBe(false);

    const renamed = updateFixedElement(content(), 'TRANSPORT_ALLOWANCE', {
      label: L('Transport'),
      active: false,
    });
    expect(renamed.inputs[1]!.label.fr).toBe('Transport');
    expect(renamed.components.filter((x) => x.active === false).map((x) => x.code)).toEqual([
      'TRANSPORT_EXEMPT',
      'TRANSPORT_TAXABLE',
    ]);
    // Réactivation : l'indicateur disparaît
    const back = updateFixedElement(renamed, 'TRANSPORT_ALLOWANCE', { active: true });
    expect(back.components.some((x) => 'active' in x)).toBe(false);
    expect(() => updateFixedElement(content(), 'TRANSPORT_ALLOWANCE', { taxable: false })).toThrow(
      'ADVANCED_ELEMENT',
    );
    expect(() => updateFixedElement(content(), 'NOPE', {})).toThrow('UNKNOWN_ELEMENT');
  });

  it('supprime un élément et ses rubriques, sauf si une autre rubrique les cite', () => {
    const removed = removeFixedElement(content(), 'TRANSPORT_ALLOWANCE');
    expect(removed.inputs.map((i) => i.code)).toEqual(['BASE_SALARY']);
    expect(removed.components.map((c) => c.code)).toEqual(['SALARY_BASE', 'IR']);
    const cited = content();
    cited.components.push({
      code: 'X',
      kind: 'INFO',
      order: 200,
      amount: 'TRANSPORT_TAXABLE * 2',
      label: L('X'),
    });
    expect(() => removeFixedElement(cited, 'TRANSPORT_ALLOWANCE')).toThrow('REFERENCED');
  });

  it('propose des codes et des clés à partir des libellés', () => {
    expect(codeFromLabel('Prime de panier')).toBe('PRIME_DE_PANIER');
    expect(codeFromLabel('Indemnité « déplacement » 2')).toBe('INDEMNITE_DEPLACEMENT_2');
    expect(codeFromLabel('13e mois')).toBe('X_13E_MOIS');
    expect(autoKey('Qualité du travail', [], { max: 40, fallback: 'q' })).toBe(
      'qualite_du_travail',
    );
    expect(autoKey('Qualité du travail', ['qualite_du_travail'], { max: 40, fallback: 'q' })).toBe(
      'qualite_du_travail_2',
    );
    expect(autoKey('', [], { max: 30, fallback: 'questions' })).toBe('questions');
    expect(
      autoKey('Entretien annuel 2026', ['ENTRETIEN_ANNUEL_2026'], {
        max: 30,
        fallback: 'GRILLE',
        upper: true,
      }),
    ).toBe('ENTRETIEN_ANNUEL_2026_2');
    expect(autoKey('2026 — revue', [], { max: 30, fallback: 'grille' })).toBe('revue');
  });

  it('saisie en masse : une modification par collaborateur, montants positifs ou arrêt', () => {
    const id = '0190a3f0-0000-7000-8000-000000000001';
    const base = { companyId: id, code: 'PANIER_AMOUNT', effectiveDate: '2026-12-01' };
    expect(
      saveFixedAmountsSchema.safeParse({
        ...base,
        changes: [{ employmentId: id, amount: '300.50' }],
      }).success,
    ).toBe(true);
    expect(
      saveFixedAmountsSchema.safeParse({ ...base, changes: [{ employmentId: id, amount: null }] })
        .success,
    ).toBe(true);
    expect(
      saveFixedAmountsSchema.safeParse({ ...base, changes: [{ employmentId: id, amount: '0' }] })
        .success,
    ).toBe(false);
    expect(
      saveFixedAmountsSchema.safeParse({
        ...base,
        changes: [
          { employmentId: id, amount: '1' },
          { employmentId: id, amount: '2' },
        ],
      }).success,
    ).toBe(false);
  });

  it('imports : chaque type a sa permission, sa famille et des colonnes uniques', () => {
    const families = IMPORT_FAMILIES.flatMap((f) => f.kinds);
    expect([...families].sort()).toEqual([...IMPORT_KINDS].sort());
    for (const kind of IMPORT_KINDS) {
      expect(IMPORT_KIND_PERMISSIONS[kind]).toMatch(/^(employee|training)\.import:manage$/);
      const keys = IMPORT_COLUMNS[kind].map((c) => c.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
    // Le dossier complet reprend toutes les colonnes de l'embauche
    const record = new Set(IMPORT_COLUMNS.EMPLOYEE_RECORDS.map((c) => c.key));
    expect(IMPORT_COLUMNS.EMPLOYEES.filter((c) => !record.has(c.key))).toEqual([]);
    expect(IMPORT_COLUMNS.EMPLOYEE_RECORDS.every((c) => c.group)).toBe(true);
  });
});
