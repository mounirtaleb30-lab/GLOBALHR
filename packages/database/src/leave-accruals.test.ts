import { describe, expect, it } from 'vitest';
import {
  type AccrualPolicy,
  type EmploymentSpan,
  completedYears,
  planAccruals,
  planCarryExpiry,
  planClosing,
} from './leave-accruals.js';

const monthly = (days: number, extra: Partial<AccrualPolicy> = {}): AccrualPolicy => ({
  method: 'MONTHLY',
  annualHalves: days * 2,
  accrualFrom: '2020-01-01',
  seniority: null,
  ...extra,
});
const span = (extra: Partial<EmploymentSpan> = {}): EmploymentSpan => ({
  hireDate: '2020-01-01',
  seniorityDate: '2020-01-01',
  terminationDate: null,
  ...extra,
});
const total = (plan: { halves: number }[]) => plan.reduce((s, p) => s + p.halves, 0);

describe('Acquisition mensuelle', () => {
  it('crédite chaque mois terminé : 18 j / an = 1,5 j par mois, total exact', () => {
    const plan = planAccruals(monthly(18), span(), 2026, '2027-01-01');
    expect(plan).toHaveLength(12);
    expect(plan.every((p) => p.halves === 3)).toBe(true);
    expect(plan[0]).toEqual({ period: '2026-01-01', effectiveDate: '2026-01-31', halves: 3 });
    expect(plan[11]!.effectiveDate).toBe('2026-12-31');
  });

  it('arrondit le CUMUL à la demi-journée : 25 j / an tombent juste sur l’année', () => {
    const plan = planAccruals(monthly(25), span(), 2026, '2027-01-01');
    expect(total(plan)).toBe(50);
    expect(plan.every((p) => p.halves === 4 || p.halves === 5)).toBe(true);
  });

  it('ne crédite que les mois terminés (le mois en cours attend sa fin)', () => {
    const plan = planAccruals(monthly(18), span(), 2026, '2026-04-15');
    expect(plan.map((p) => p.period)).toEqual(['2026-01-01', '2026-02-01', '2026-03-01']);
    // Le 1er avril, mars est terminé
    expect(planAccruals(monthly(18), span(), 2026, '2026-04-01')).toHaveLength(3);
    expect(planAccruals(monthly(18), span(), 2026, '2026-03-31')).toHaveLength(2);
  });

  it('proratise le mois d’embauche et s’arrête à la sortie', () => {
    const hired = planAccruals(monthly(18), span({ hireDate: '2026-03-16' }), 2026, '2027-01-01');
    expect(hired[0]!.period).toBe('2026-03-01');
    // Mars : 16 jours sur 31 de 1,5 j ≈ 0,77 j → arrondi à 0,5 j ; le cumul rattrape ensuite
    expect(hired[0]!.halves).toBe(1);
    expect(total(hired)).toBe(Math.floor(3 * (16 / 31) + 3 * 9 + 1e-9));
    const left = planAccruals(
      monthly(18),
      span({ terminationDate: '2026-06-01' }),
      2026,
      '2027-01-01',
    );
    expect(left.map((p) => p.period).at(-1)).toBe('2026-05-01');
    expect(total(left)).toBe(15);
  });

  it('démarre à la date de mise en place de la règle', () => {
    const plan = planAccruals(
      monthly(18, { accrualFrom: '2026-07-01' }),
      span(),
      2026,
      '2027-01-01',
    );
    expect(plan[0]!.period).toBe('2026-07-01');
    expect(total(plan)).toBe(18);
  });

  it('ajoute le bonus d’ancienneté (paliers, plafond) d’après la date d’ancienneté', () => {
    const policy = monthly(18, {
      seniority: { stepYears: 5, stepHalves: 3, maxHalves: 60 },
    });
    // 10 ans révolus en 2026 : 2 paliers de 1,5 j → 21 j / an
    const plan = planAccruals(policy, span({ seniorityDate: '2016-01-01' }), 2026, '2027-01-01');
    expect(total(plan)).toBe(42);
    // Plafond : 7 paliers atteints, bonus limité à 2 j → 20 j / an
    const capped = { ...policy, seniority: { stepYears: 5, stepHalves: 3, maxHalves: 4 } };
    expect(
      total(planAccruals(capped, span({ seniorityDate: '1990-01-01' }), 2026, '2027-01-01')),
    ).toBe(40);
  });

  it('ne produit rien avant l’embauche ni hors emploi', () => {
    expect(planAccruals(monthly(18), span({ hireDate: '2027-02-01' }), 2026, '2027-03-01')).toEqual(
      [],
    );
    expect(
      planAccruals(monthly(18), span({ terminationDate: '2025-12-01' }), 2026, '2027-01-01'),
    ).toEqual([]);
  });
});

describe('Acquisition annuelle', () => {
  const annual = (days: number): AccrualPolicy => ({ ...monthly(days), method: 'ANNUAL' });

  it('crédite l’année entière dès le premier jour', () => {
    expect(planAccruals(annual(18), span(), 2026, '2026-01-01')).toEqual([
      { period: '2026-01-01', effectiveDate: '2026-01-01', halves: 36 },
    ]);
    expect(planAccruals(annual(18), span(), 2026, '2025-12-31')).toEqual([]);
  });

  it('proratise la première année d’emploi', () => {
    const plan = planAccruals(annual(18), span({ hireDate: '2026-07-01' }), 2026, '2026-07-01');
    // 184 jours sur 365 de 36 demi-journées = 18,1 → 18
    expect(plan).toEqual([{ period: '2026-01-01', effectiveDate: '2026-07-01', halves: 18 }]);
  });
});

describe('Clôture annuelle', () => {
  it('reporte dans la limite du plafond et fait expirer le surplus', () => {
    expect(
      planClosing({ availableHalves: 20, carriedInHalves: 0, carryOverMaxHalves: 10 }),
    ).toEqual({ carry: 10, expire: 10 });
    expect(planClosing({ availableHalves: 6, carriedInHalves: 0, carryOverMaxHalves: 10 })).toEqual(
      {
        carry: 6,
        expire: 0,
      },
    );
  });

  it('tient compte d’un report déjà fait (second passage après un refus en attente)', () => {
    expect(planClosing({ availableHalves: 8, carriedInHalves: 6, carryOverMaxHalves: 10 })).toEqual(
      {
        carry: 4,
        expire: 4,
      },
    );
  });

  it('sans report autorisé, tout expire ; un solde négatif est reporté en dette', () => {
    expect(planClosing({ availableHalves: 5, carriedInHalves: 0, carryOverMaxHalves: 0 })).toEqual({
      carry: 0,
      expire: 5,
    });
    expect(planClosing({ availableHalves: -3, carriedInHalves: 0, carryOverMaxHalves: 0 })).toEqual(
      {
        carry: -3,
        expire: 0,
      },
    );
  });
});

describe('Expiration des jours reportés', () => {
  it('fait expirer les reports non consommés à l’échéance (pris en premier)', () => {
    expect(
      planCarryExpiry({
        carriedInHalves: 10,
        consumedHalves: 4,
        alreadyExpiredHalves: 0,
        availableHalves: 30,
      }),
    ).toBe(6);
    expect(
      planCarryExpiry({
        carriedInHalves: 10,
        consumedHalves: 12,
        alreadyExpiredHalves: 0,
        availableHalves: 30,
      }),
    ).toBe(0);
  });

  it('est idempotente et ne rend jamais le disponible négatif', () => {
    expect(
      planCarryExpiry({
        carriedInHalves: 10,
        consumedHalves: 4,
        alreadyExpiredHalves: 6,
        availableHalves: 30,
      }),
    ).toBe(0);
    expect(
      planCarryExpiry({
        carriedInHalves: 10,
        consumedHalves: 0,
        alreadyExpiredHalves: 0,
        availableHalves: 3,
      }),
    ).toBe(3);
  });
});

it('compte les années révolues (29 février fêté le 28 les années non bissextiles)', () => {
  expect(completedYears('2016-01-01', '2026-01-01')).toBe(10);
  expect(completedYears('2016-06-15', '2026-06-14')).toBe(9);
  expect(completedYears('2020-02-29', '2025-02-28')).toBe(5);
  expect(completedYears('2020-02-29', '2025-02-27')).toBe(4);
  expect(completedYears('2020-02-29', '2028-02-28')).toBe(7);
});
