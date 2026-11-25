import { analyticsFiltersSchema } from '@ghr/contracts';
import { describe, expect, it } from 'vitest';
import {
  type EmploymentFrame,
  type Fact,
  attributesAt,
  buildAncestry,
  combine,
  contributions,
  eventFact,
  filterPredicate,
  orgGroup,
  stockFacts,
  theoreticalDays,
} from './analytics-engine.js';

const frame = (id: string, over: Partial<EmploymentFrame> = {}): EmploymentFrame => ({
  id,
  employeeId: `p-${id}`,
  employeeNumber: id,
  name: id,
  companyId: 'C1',
  countryCode: 'MA',
  hireDate: '2020-01-01',
  terminationDate: null,
  seniorityDate: '2020-01-01',
  assignments: [
    {
      from: '2020-01-01',
      to: null,
      orgUnitId: 'U-SALES',
      establishmentId: 'E1',
      jobId: 'J1',
      fte: 1,
    },
  ],
  contracts: [{ from: '2020-01-01', to: null, contractTypeId: 'CDI' }],
  personal: [{ from: '2020-01-01', to: null, gender: 'FEMALE', birthDate: '1990-05-01' }],
  ...over,
});

// Structure : ROOT > SALES > SALES-NORTH ; ROOT > IT
const ancestry = buildAncestry([
  { ancestorId: 'ROOT', descendantId: 'ROOT', depth: 0 },
  { ancestorId: 'U-SALES', descendantId: 'U-SALES', depth: 0 },
  { ancestorId: 'ROOT', descendantId: 'U-SALES', depth: 1 },
  { ancestorId: 'U-NORTH', descendantId: 'U-NORTH', depth: 0 },
  { ancestorId: 'U-SALES', descendantId: 'U-NORTH', depth: 1 },
  { ancestorId: 'ROOT', descendantId: 'U-NORTH', depth: 2 },
  { ancestorId: 'U-IT', descendantId: 'U-IT', depth: 0 },
  { ancestorId: 'ROOT', descendantId: 'U-IT', depth: 1 },
]);
const noFilter = analyticsFiltersSchema.parse({});
const all = () => true;
const END = { combine: 'END', ratio: false, scale: 1 } as const;
const SUM = { combine: 'SUM', ratio: false, scale: 1 } as const;

describe('moteur — attributs à date', () => {
  it('lit l’unité, le contrat et les tranches en vigueur à la date', () => {
    const e = frame('A', {
      assignments: [
        {
          from: '2020-01-01',
          to: '2026-03-01',
          orgUnitId: 'U-SALES',
          establishmentId: 'E1',
          jobId: 'J1',
          fte: 1,
        },
        {
          from: '2026-03-01',
          to: null,
          orgUnitId: 'U-IT',
          establishmentId: 'E1',
          jobId: 'J2',
          fte: 0.5,
        },
      ],
    });
    expect(attributesAt(e, '2026-02-28').ORG_UNIT).toBe('U-SALES');
    expect(attributesAt(e, '2026-03-01')).toMatchObject({
      ORG_UNIT: 'U-IT',
      JOB: 'J2',
      CONTRACT_TYPE: 'CDI',
      GENDER: 'FEMALE',
      AGE_BAND: 'FROM_35',
      SENIORITY_BAND: 'FROM_5',
    });
    // Données C2 non accessibles : genre et âge inconnus
    expect(attributesAt(frame('B', { personal: null }), '2026-03-01')).toMatchObject({
      GENDER: null,
      AGE_BAND: null,
    });
  });
});

describe('moteur — sous-unités et regroupement', () => {
  it('filtre une unité et ses sous-unités ; regroupe sous l’unité filtrée ou à la racine', () => {
    const pred = filterPredicate({ ...noFilter, orgUnitIds: ['U-SALES'] }, ancestry, ['ORG_UNIT']);
    expect(pred({ ORG_UNIT: 'U-NORTH' })).toBe(true);
    expect(pred({ ORG_UNIT: 'U-IT' })).toBe(false);
    expect(orgGroup(ancestry, 'U-NORTH', null)).toBe('ROOT');
    expect(orgGroup(ancestry, 'U-NORTH', 'ROOT')).toBe('U-SALES');
    expect(orgGroup(ancestry, 'U-NORTH', 'U-SALES')).toBe('U-NORTH');
    expect(orgGroup(ancestry, 'U-SALES', 'U-SALES')).toBe('U-SALES');
    expect(orgGroup(ancestry, 'U-IT', 'U-SALES')).toBeNull();
  });

  it('filtre non applicable ignoré (demande de recrutement : pas de genre)', () => {
    const pred = filterPredicate(
      { ...noFilter, genders: ['FEMALE'], companyIds: ['C1'] },
      ancestry,
      ['COMPANY', 'COUNTRY', 'ORG_UNIT', 'JOB'],
    );
    expect(pred({ COMPANY: 'C1' })).toBe(true);
    expect(pred({ COMPANY: 'C2' })).toBe(false);
  });
});

describe('moteur — combinaisons', () => {
  const frames = [
    frame('A'),
    frame('B', {
      hireDate: '2026-02-10',
      personal: [{ from: '2026-02-10', to: null, gender: 'MALE', birthDate: null }],
    }),
    frame('C', { terminationDate: '2026-03-01' }),
  ];
  const months = ['2026-01', '2026-02', '2026-03'];

  it('stock en fin de période, par mois, et par groupe', () => {
    const facts = stockFacts(frames, months, '2026-11-18', () => ({ v: 1, d: 0 }));
    expect(combine(facts, END, months, all).total.value).toBe(2); // A, B (C sorti le 01/03)
    expect(combine(facts, END, ['2026-01'], all).total.value).toBe(2); // A, C
    const { groups } = combine(facts, END, months, all, (a) => a.GENDER ?? null);
    expect(groups.get('FEMALE')?.value).toBe(1);
    expect(groups.get('MALE')?.value).toBe(1);
  });

  it('rotation : sorties / effectif moyen', () => {
    const exits = frames.filter((e) => e.terminationDate).map((e) => eventFact(e, '2026-02-28', 1));
    const headcount = stockFacts(frames, months, '2026-11-18', () => ({ v: 0, d: 1 }));
    const r = combine(
      [...exits, ...headcount],
      { combine: 'AVG_DEN', ratio: true, scale: 100 },
      months,
      all,
    );
    // Effectif fin de mois : 2, 3, 2 → moyenne 7/3 ; 1 sortie → 42,86 %
    expect(r.total.value).toBeCloseTo(42.857, 2);
    expect(r.total.count).toBe(1);
  });

  it('part des formés : personnes distinctes / effectif de fin', () => {
    const trained: Fact[] = [
      eventFact(frames[0]!, '2026-01-15', 7),
      eventFact(frames[0]!, '2026-03-15', 3),
      eventFact(frames[1]!, '2026-03-15', 7),
    ];
    const headcount = stockFacts(frames, months, '2026-11-18', () => ({ v: 0, d: 1 }));
    const r = combine(
      [...trained, ...headcount],
      { combine: 'DISTINCT_END', ratio: true, scale: 100 },
      months,
      all,
    );
    expect(r.total.value).toBe(100); // 2 formés sur 2 présents fin mars
    const detail = contributions(
      [...trained, ...headcount],
      { combine: 'DISTINCT_END', ratio: true, scale: 100 },
      months,
      all,
    );
    expect(detail.get('A')?.value).toBe(10);
    expect(detail.size).toBe(2);
  });

  it('montants : pas d’addition de devises différentes', () => {
    const facts: Fact[] = [
      { key: 'A', month: '2026-01', attrs: { COMPANY: 'C1' }, v: 1000, d: 0, currency: 'MAD' },
      { key: 'B', month: '2026-01', attrs: { COMPANY: 'C2' }, v: 500, d: 0, currency: 'EUR' },
    ];
    const r = combine(facts, SUM, ['2026-01'], all, (a) => a.COMPANY ?? null);
    expect(r.total).toMatchObject({ value: null, multiCurrency: true });
    expect(r.groups.get('C1')).toMatchObject({ value: 1000, currency: 'MAD' });
  });

  it('jours théoriques selon l’horaire, bornés à la présence et à aujourd’hui', () => {
    const e = frame('D', { hireDate: '2026-11-04' });
    const weekdays = () => [2, 2, 2, 2, 2, 0, 0];
    // 4 → 18 novembre 2026 : 11 jours ouvrés (mer. 4 au mer. 18)
    expect(theoreticalDays(e, '2026-11', '2026-11-18', weekdays)).toBe(11);
    expect(theoreticalDays(e, '2026-10', '2026-11-18', weekdays)).toBe(0);
  });
});
