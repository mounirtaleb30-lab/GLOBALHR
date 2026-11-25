import { describe, expect, it } from 'vitest';
import {
  ANALYTICS_INDICATORS,
  ANALYTICS_INDICATOR_CODES,
  ageBand,
  analyticsQuerySchema,
  analyticsTargetInputSchema,
  comparisonRange,
  delta,
  monthsBetween,
  orderIndicators,
  presetRange,
  seniorityBand,
  shiftMonths,
  targetBasis,
  targetStatus,
  yearsBetween,
} from './index.js';
import { PERMISSION_CODES } from '../iam/permissions.js';

describe('tableau de bord — dates et tranches', () => {
  it('âge et ancienneté en années révolues, tranches', () => {
    expect(yearsBetween('1990-06-15', '2026-06-14')).toBeLessThan(36);
    expect(Math.floor(yearsBetween('1990-06-15', '2026-06-15'))).toBe(36);
    expect(yearsBetween('2020-01-01', '2026-07-02')).toBeCloseTo(6.5, 1);
    expect(ageBand('2002-01-01', '2026-11-18')).toBe('UNDER_25');
    expect(ageBand('2001-11-18', '2026-11-18')).toBe('FROM_25');
    expect(ageBand('1970-01-01', '2026-11-18')).toBe('FROM_55');
    expect(seniorityBand('2026-03-01', '2026-11-18')).toBe('UNDER_1');
    expect(seniorityBand('2023-11-18', '2026-11-18')).toBe('FROM_3');
    expect(seniorityBand('2010-01-01', '2026-11-18')).toBe('FROM_10');
  });

  it('mois, périodes de comparaison et préréglages', () => {
    expect(shiftMonths('2026-01', -1)).toBe('2025-12');
    expect(shiftMonths('2026-11', 14)).toBe('2028-01');
    expect(monthsBetween('2025-11', '2026-02')).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
    const range = { from: '2026-01', to: '2026-06' };
    expect(comparisonRange(range, 'PREVIOUS_YEAR')).toEqual({ from: '2025-01', to: '2025-06' });
    expect(comparisonRange(range, 'PREVIOUS_PERIOD')).toEqual({ from: '2025-07', to: '2025-12' });
    expect(comparisonRange(range, 'NONE')).toBeNull();
    expect(presetRange('LAST_12_MONTHS', '2026-11-18')).toEqual({ from: '2025-11', to: '2026-10' });
    expect(presetRange('YEAR_TO_DATE', '2026-11-18')).toEqual({ from: '2026-01', to: '2026-11' });
    expect(presetRange('LAST_YEAR', '2026-11-18')).toEqual({ from: '2025-01', to: '2025-12' });
  });

  it('période bornée à 36 mois, début avant la fin', () => {
    const ok = analyticsQuerySchema.safeParse({ range: { from: '2024-01', to: '2026-12' } });
    expect(ok.success).toBe(true);
    expect(ok.data?.compare).toBe('PREVIOUS_YEAR');
    expect(
      analyticsQuerySchema.safeParse({ range: { from: '2023-12', to: '2026-12' } }).success,
    ).toBe(false);
    expect(
      analyticsQuerySchema.safeParse({ range: { from: '2026-05', to: '2026-04' } }).success,
    ).toBe(false);
  });
});

describe('tableau de bord — écarts et objectifs', () => {
  it('écart absolu et relatif ; référence nulle', () => {
    expect(delta(110, 100)).toEqual({ absolute: 10, relative: 10 });
    expect(delta(5, 0)).toEqual({ absolute: 5, relative: null });
    expect(delta(null, 3)).toBeNull();
  });

  it('objectif tenu, vigilance, alerte (plafond et plancher)', () => {
    const ceiling = { comparator: 'AT_MOST' as const, target: 4, alertThreshold: 5 };
    expect(targetStatus(3.9, ceiling)).toBe('OK');
    expect(targetStatus(4.5, ceiling)).toBe('WARNING');
    expect(targetStatus(5.2, ceiling)).toBe('ALERT');
    expect(targetStatus(4.1, { ...ceiling, alertThreshold: null })).toBe('ALERT');
    const floor = { comparator: 'AT_LEAST' as const, target: 80, alertThreshold: 60 };
    expect(targetStatus(85, floor)).toBe('OK');
    expect(targetStatus(70, floor)).toBe('WARNING');
    expect(targetStatus(50, floor)).toBe('ALERT');
    expect(targetStatus(null, floor)).toBeNull();
    expect(
      analyticsTargetInputSchema.safeParse({
        indicator: 'ABSENTEEISM_RATE',
        comparator: 'AT_MOST',
        target: 4,
        alertThreshold: 3,
      }).success,
    ).toBe(false);
    expect(targetBasis('OVERTIME_HOURS')).toBe('MONTH');
    expect(targetBasis('TURNOVER_RATE')).toBe('PERIOD');
  });
});

describe('tableau de bord — catalogue et disposition', () => {
  it('chaque indicateur porte une permission existante ; C2/C3 sur lecture adaptée', () => {
    for (const code of ANALYTICS_INDICATOR_CODES) {
      const def = ANALYTICS_INDICATORS[code];
      expect(PERMISSION_CODES, code).toContain(def.permission);
      if (def.sensitivity === 'C3') expect(def.permission).toBe('payroll.payslip:read');
      if (def.subject !== 'EMPLOYEE') expect(def.dimensions, code).not.toContain('GENDER');
    }
  });

  it('ordre personnel puis catalogue, indicateurs masqués à part', () => {
    const { visible, hidden } = orderIndicators(['HEADCOUNT', 'HIRES', 'EXITS', 'FTE'], {
      order: ['EXITS', 'GROSS_PAYROLL'],
      hidden: ['FTE'],
    });
    expect(visible).toEqual(['EXITS', 'HEADCOUNT', 'HIRES']);
    expect(hidden).toEqual(['FTE']);
  });
});
