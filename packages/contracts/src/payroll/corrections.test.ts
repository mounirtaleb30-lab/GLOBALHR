import { describe, expect, it } from 'vitest';
import {
  addAmounts,
  addTotals,
  decideRetroSchema,
  fromUnits,
  isZeroDelta,
  netAdjustmentLine,
  retroDelta,
  retroLines,
  shiftMonth,
  subtractAmounts,
  toUnits,
} from './corrections.js';

const label = (fr: string) => ({ fr, en: fr, ar: fr });
const line = (code: string, kind: string, order: number, employee: string, employer = '0.00') => ({
  code,
  kind,
  order,
  label: label(code),
  employeeAmount: employee,
  employerAmount: employer,
});
const totals = (gross: string, net: string) => ({
  GROSS: gross,
  GROSS_TAXABLE: gross,
  GROSS_SOCIAL: gross,
  EMPLOYEE_CONTRIBUTIONS: '0.00',
  EMPLOYER_CONTRIBUTIONS: '0.00',
  TAXES: '0.00',
  DEDUCTIONS: '0.00',
  NET_PAY: net,
  EMPLOYER_COST: gross,
});

describe('rappels — décimaux exacts', () => {
  it('additionne et soustrait sans erreur binaire, arrondi au demi supérieur', () => {
    expect(addAmounts('0.1', '0.2')).toBe('0.30');
    expect(subtractAmounts('9000', '8000.55')).toBe('999.45');
    expect(subtractAmounts('100', '250.5')).toBe('-150.50');
    expect(fromUnits(toUnits('1.005'))).toBe('1.01');
    expect(fromUnits(toUnits('-1.005'))).toBe('-1.01');
    expect(fromUnits(toUnits('-0.001'))).toBe('0.00');
    expect(addAmounts(null, '12')).toBe('12.00');
  });

  it('décale les mois, années comprises', () => {
    expect(shiftMonth('2026-11', -12)).toBe('2025-11');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });
});

describe('rappels — écart rubrique par rubrique', () => {
  const reference = {
    lines: [
      line('SALARY_BASE', 'EARNING', 10, '8000.00'),
      line('CNSS', 'CONTRIBUTION', 50, '358.40', '1600.00'),
      line('NET_TAXABLE', 'INFO', 80, '7641.60'),
      line('IR', 'TAX', 90, '900.00'),
    ],
    totals: totals('8000.00', '6741.60'),
  };
  const recomputed = {
    lines: [
      line('SALARY_BASE', 'EARNING', 10, '9000.00'),
      line('CNSS', 'CONTRIBUTION', 50, '358.40', '1700.00'),
      line('NET_TAXABLE', 'INFO', 80, '8641.60'),
      line('IR', 'TAX', 90, '1200.00'),
      line('BONUS', 'EARNING', 20, '500.00'),
    ],
    totals: totals('9500.00', '7941.60'),
  };

  it('écart par rubrique, parts salariale et patronale ; information et écarts nuls ignorés', () => {
    const delta = retroDelta(reference, recomputed);
    expect(delta.lines.map((l) => [l.code, l.employee, l.employer])).toEqual([
      ['SALARY_BASE', '1000.00', '0.00'],
      ['BONUS', '500.00', '0.00'],
      ['CNSS', '0.00', '100.00'],
      ['IR', '300.00', '0.00'],
    ]);
    expect(delta.totals.GROSS).toBe('1500.00');
    expect(delta.totals.NET_PAY).toBe('1200.00');
    expect(isZeroDelta(delta)).toBe(false);
    expect(isZeroDelta(retroDelta(reference, reference))).toBe(true);
  });

  it('référence absente (embauche antidatée) : tout le mois est dû ; recalcul vide : tout est repris', () => {
    expect(retroDelta(null, recomputed).totals.NET_PAY).toBe('7941.60');
    const removed = retroDelta(reference, null);
    expect(removed.totals.NET_PAY).toBe('-6741.60');
    expect(removed.lines.find((l) => l.code === 'SALARY_BASE')?.employee).toBe('-8000.00');
  });

  it('lignes de rappel datées du mois d’origine, après les rubriques du mois', () => {
    const lines = retroLines(retroDelta(reference, recomputed), '2026-09');
    expect(lines[0]).toMatchObject({
      code: 'SALARY_BASE',
      kind: 'EARNING',
      employeeAmount: '1000.00',
      retroOrigin: '2026-09',
      label: { fr: 'Rappel 09/2026 — SALARY_BASE' },
    });
    expect(lines.every((l) => l.order >= 100_000)).toBe(true);
    const next = addTotals(totals('9000.00', '7000.00'), retroDelta(reference, recomputed).totals);
    expect(next.GROSS).toBe('10500.00');
    expect(next.NET_PAY).toBe('8200.00');
  });

  it('régularisation du net : retenue négative pour un montant à verser, positive à récupérer', () => {
    expect(netAdjustmentLine('250.00', '2026-10', 'RECTIFY')).toMatchObject({
      code: 'NET_ADJUSTMENT',
      kind: 'DEDUCTION',
      employeeAmount: '-250.00',
      correctionOrigin: '2026-10',
    });
    expect(netAdjustmentLine('-6741.60', '2026-10', 'CANCEL').employeeAmount).toBe('6741.60');
  });

  it('écarter un rappel exige un motif', () => {
    expect(decideRetroSchema.safeParse({ include: false }).success).toBe(false);
    expect(decideRetroSchema.safeParse({ include: true }).success).toBe(true);
  });
});
