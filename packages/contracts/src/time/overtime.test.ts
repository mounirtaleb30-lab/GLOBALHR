import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OVERTIME_CATEGORIES,
  type OvertimeDayInput,
  type OvertimeWeekInput,
  capLevel,
  computeOvertimeWeek,
  decideOvertimeWeekSchema,
  hoursByVariable,
  nightMinutes,
  overtimePeriodOf,
  restCreditMinutes,
  restHalfDays,
  updateOvertimeSettingsSchema,
  weightedHours,
  zeroOvertime,
} from './overtime.js';

const NIGHT = { start: 21 * 60, end: 6 * 60 };
const NO_CONTROLS = { maxDailyMinutes: null, maxWeeklyMinutes: null, minRestMinutes: null };
const dates = [
  '2026-11-09',
  '2026-11-10',
  '2026-11-11',
  '2026-11-12',
  '2026-11-13',
  '2026-11-14',
  '2026-11-15',
];
const h = (x: number) => x * 60;
/** Journée de travail de `from` à `to` (heures), sans pause */
const work = (date: string, from: number, to: number): OvertimeDayInput => ({
  date,
  workedMinutes: h(to - from),
  restDay: false,
  intervals: [[h(from), h(to)]],
});
const rest = (date: string): OvertimeDayInput => ({
  date,
  workedMinutes: 0,
  restDay: true,
  intervals: [],
});
const week = (days: OvertimeDayInput[], over: Partial<OvertimeWeekInput> = {}) =>
  computeOvertimeWeek({
    days,
    thresholdMinutes: h(44),
    night: NIGHT,
    controls: NO_CONTROLS,
    previousEnd: null,
    ...over,
  });
const RATES = { DAY: 25, NIGHT: 50, REST_DAY: 50, REST_NIGHT: 100 };

describe('heures supplémentaires — calcul de la semaine', () => {
  it('sous le seuil hebdomadaire : aucune heure supplémentaire', () => {
    const r = week([
      work(dates[0]!, 8, 16),
      work(dates[1]!, 8, 16),
      work(dates[2]!, 8, 16),
      work(dates[3]!, 8, 16),
      work(dates[4]!, 8, 16),
      rest(dates[5]!),
      rest(dates[6]!),
    ]);
    expect(r.totals).toEqual(zeroOvertime());
    expect(r.workedMinutes).toBe(h(40));
  });

  it('au-delà de 44 h : les dernières heures du jour où le seuil est franchi', () => {
    // 5 × 9 h = 45 h : 1 h supplémentaire le vendredi, de 16 h à 17 h (jour)
    const r = week([
      work(dates[0]!, 8, 17),
      work(dates[1]!, 8, 17),
      work(dates[2]!, 8, 17),
      work(dates[3]!, 8, 17),
      work(dates[4]!, 8, 17),
      rest(dates[5]!),
      rest(dates[6]!),
    ]);
    expect(r.totals).toEqual({ DAY: 60, NIGHT: 0, REST_DAY: 0, REST_NIGHT: 0 });
    expect(r.days[4]!.overtime.DAY).toBe(60);
    expect(r.days.slice(0, 4).every((d) => d.overtime.DAY === 0)).toBe(true);
  });

  it('heures de nuit (21 h – 6 h) au-delà du seuil : catégorie nuit', () => {
    // 4 × 10 h = 40 h, puis vendredi 13 h → 23 h (10 h) : 6 h sup., dont 2 h après 21 h
    const r = week([
      work(dates[0]!, 8, 18),
      work(dates[1]!, 8, 18),
      work(dates[2]!, 8, 18),
      work(dates[3]!, 8, 18),
      work(dates[4]!, 13, 23),
      rest(dates[5]!),
      rest(dates[6]!),
    ]);
    expect(r.totals.NIGHT).toBe(h(2));
    expect(r.totals.DAY).toBe(h(4));
  });

  it('jour de repos travaillé : tout est supplémentaire, hors seuil, jour et nuit', () => {
    const r = week([
      work(dates[0]!, 8, 16),
      work(dates[1]!, 8, 16),
      work(dates[2]!, 8, 16),
      work(dates[3]!, 8, 16),
      work(dates[4]!, 8, 16),
      { date: dates[5]!, workedMinutes: h(6), restDay: true, intervals: [[h(17), h(23)]] },
      rest(dates[6]!),
    ]);
    // 40 h ordinaires : sous le seuil ; samedi 17 h → 23 h : 4 h de jour, 2 h de nuit
    expect(r.totals).toEqual({ DAY: 0, NIGHT: 0, REST_DAY: h(4), REST_NIGHT: h(2) });
  });

  it('feuille de temps (sans plages) : heures de jour', () => {
    const days = dates.map((date, i): OvertimeDayInput => ({
      date,
      workedMinutes: i < 5 ? h(10) : 0,
      restDay: i >= 5,
      intervals: null,
    }));
    const r = week(days);
    expect(r.totals).toEqual({ DAY: h(6), NIGHT: 0, REST_DAY: 0, REST_NIGHT: 0 });
  });

  it('seuil propre (temps partiel 20 h) : au-delà, supplémentaire', () => {
    const r = week(
      [
        work(dates[0]!, 8, 14),
        work(dates[1]!, 8, 14),
        work(dates[2]!, 8, 14),
        work(dates[3]!, 8, 14),
        rest(dates[4]!),
        rest(dates[5]!),
        rest(dates[6]!),
      ],
      { thresholdMinutes: h(20) },
    );
    expect(r.totals.DAY).toBe(h(4));
    expect(r.days[3]!.overtime.DAY).toBe(h(4));
  });

  it('contrôles : durée du jour, durée de la semaine, repos entre deux journées', () => {
    const r = week(
      [
        work(dates[0]!, 8, 20), // 12 h
        work(dates[1]!, 6, 14), // repos depuis lundi 20 h : 10 h
        work(dates[2]!, 8, 16),
        work(dates[3]!, 8, 16),
        work(dates[4]!, 8, 16),
        rest(dates[5]!),
        rest(dates[6]!),
      ],
      {
        controls: { maxDailyMinutes: h(10), maxWeeklyMinutes: h(43), minRestMinutes: h(11) },
        previousEnd: h(22), // dimanche 22 h → lundi 8 h : 10 h de repos
      },
    );
    expect(r.alerts).toEqual([
      { code: 'MAX_DAILY', date: dates[0], minutes: h(12) },
      { code: 'MIN_REST', date: dates[0], minutes: h(10) },
      { code: 'MIN_REST', date: dates[1], minutes: h(10) },
      { code: 'MAX_WEEKLY', date: dates[6], minutes: h(44) },
    ]);
  });

  it('pas de contrôle de repos après un jour non travaillé', () => {
    const r = week(
      [
        work(dates[0]!, 14, 23),
        rest(dates[1]!),
        work(dates[2]!, 6, 14),
        rest(dates[3]!),
        rest(dates[4]!),
        rest(dates[5]!),
        rest(dates[6]!),
      ],
      { controls: { ...NO_CONTROLS, minRestMinutes: h(11) } },
    );
    expect(r.alerts).toEqual([]);
  });
});

describe('heures supplémentaires — outils', () => {
  it('minutes de nuit : plage qui passe minuit, plage de jour', () => {
    expect(nightMinutes(h(20), h(24), NIGHT)).toBe(h(3));
    expect(nightMinutes(h(0), h(7), NIGHT)).toBe(h(6));
    expect(nightMinutes(h(8), h(17), NIGHT)).toBe(0);
    expect(nightMinutes(h(8), h(23), { start: h(22), end: h(23) })).toBe(h(1));
  });

  it('mois de paie : celui du dimanche de la semaine', () => {
    expect(overtimePeriodOf('2026-11-23')).toBe('2026-11');
    expect(overtimePeriodOf('2026-11-30')).toBe('2026-12');
    expect(overtimePeriodOf('2026-12-28')).toBe('2027-01');
  });

  it('heures majorées, repos compensateur, variables de paie', () => {
    const m = { DAY: h(4), NIGHT: h(2), REST_DAY: 90, REST_NIGHT: 0 };
    // 4 × 1,25 + 2 × 1,5 + 1,5 × 1,5 = 10,25
    expect(weightedHours(m, RATES)).toBe(10.25);
    expect(restCreditMinutes(m, RATES, false)).toBe(450);
    expect(restCreditMinutes(m, RATES, true)).toBe(615);
    // Demi-journées entières (4 h pour une journée de 8 h), le reste en réserve
    expect(restHalfDays(450, 480)).toBe(0.5);
    expect(restHalfDays(615, 480)).toBe(1);
    expect(restHalfDays(239, 480)).toBe(0);
    expect(restHalfDays(-10, 480)).toBe(0);
    const codes = Object.fromEntries(
      Object.entries(DEFAULT_OVERTIME_CATEGORIES).map(([k, v]) => [k, v.variableCode]),
    ) as Record<keyof typeof m, string>;
    // Nuit et repos de jour partagent la variable à 50 %
    expect(hoursByVariable(m, codes)).toEqual({ OVERTIME_HOURS_25: 4, OVERTIME_HOURS_50: 3.5 });
  });

  it('contingent annuel : seuil d’alerte et dépassement', () => {
    expect(capLevel(h(10), null, 80)).toBe('OK');
    expect(capLevel(h(63), h(80), 80)).toBe('OK');
    expect(capLevel(h(64), h(80), 80)).toBe('WARNING');
    expect(capLevel(h(81), h(80), 80)).toBe('EXCEEDED');
  });

  it('décision : motif obligatoire pour un refus ; paramètres : plage de nuit non vide', () => {
    expect(decideOvertimeWeekSchema.safeParse({ decision: 'REJECT' }).success).toBe(false);
    expect(
      decideOvertimeWeekSchema.safeParse({ decision: 'APPROVE', compensation: 'REST' }).success,
    ).toBe(true);
    expect(
      updateOvertimeSettingsSchema.safeParse({ nightStart: '21:00', nightEnd: '21:00' }).success,
    ).toBe(false);
  });
});
