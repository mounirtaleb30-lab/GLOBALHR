import { describe, expect, it } from 'vitest';
import { type DayContext, computeLeaveDays, eachDate, slots, weekdayIndex } from './leave-days.js';

// Lundi → vendredi complets, samedi matin, dimanche repos ; 1er mai férié, 2 mai demi-férié
const SCHEDULE = [2, 2, 2, 2, 2, 1, 0];
const HOLIDAYS: Record<string, DayContext['holiday']> = {
  '2026-05-01': 'FULL',
  '2026-05-06': 'AFTERNOON',
};
const ctx = (date: string): DayContext => ({
  halves: SCHEDULE[weekdayIndex(date)]!,
  holiday: HOLIDAYS[date] ?? null,
});
const span = (
  startDate: string,
  endDate: string,
  extra: Partial<Parameters<typeof computeLeaveDays>[0]> = {},
) => ({
  startDate,
  endDate,
  startAfternoon: false,
  endMorning: false,
  countMethod: 'WORKING_DAYS' as const,
  ...extra,
});

describe('computeLeaveDays (jours ouvrés)', () => {
  it('compte une semaine en excluant le dimanche et le jour férié, le samedi pour moitié', () => {
    // Jeudi 30 avril → mercredi 6 mai 2026
    const r = computeLeaveDays(span('2026-04-30', '2026-05-06'), ctx);
    expect(r.days.map((d) => [d.date, d.quantity, d.excluded])).toEqual([
      ['2026-04-30', 1, null],
      ['2026-05-01', 0, 'HOLIDAY'],
      ['2026-05-02', 0.5, null],
      ['2026-05-03', 0, 'NON_WORKING'],
      ['2026-05-04', 1, null],
      ['2026-05-05', 1, null],
      ['2026-05-06', 0.5, null],
    ]);
    expect(r.quantity).toBe(4);
  });

  it('gère les demi-journées de début et de fin', () => {
    expect(
      computeLeaveDays(span('2026-05-04', '2026-05-05', { startAfternoon: true }), ctx).quantity,
    ).toBe(1.5);
    expect(
      computeLeaveDays(span('2026-05-04', '2026-05-05', { endMorning: true }), ctx).quantity,
    ).toBe(1.5);
    expect(
      computeLeaveDays(span('2026-05-04', '2026-05-04', { endMorning: true }), ctx).quantity,
    ).toBe(0.5);
    // Samedi après-midi : non travaillé
    const saturday = computeLeaveDays(
      span('2026-05-02', '2026-05-02', { startAfternoon: true }),
      ctx,
    );
    expect(saturday).toEqual({
      quantity: 0,
      days: [{ date: '2026-05-02', quantity: 0, excluded: 'NON_WORKING' }],
    });
  });

  it('ne décompte pas l’après-midi d’un jour demi-férié', () => {
    const r = computeLeaveDays(span('2026-05-06', '2026-05-06', { startAfternoon: true }), ctx);
    expect(r).toEqual({
      quantity: 0,
      days: [{ date: '2026-05-06', quantity: 0, excluded: 'HOLIDAY' }],
    });
  });
});

describe('computeLeaveDays (jours calendaires)', () => {
  it('compte chaque jour, repos et fériés compris', () => {
    const r = computeLeaveDays(
      span('2026-04-30', '2026-05-06', { countMethod: 'CALENDAR_DAYS', endMorning: true }),
      ctx,
    );
    expect(r.quantity).toBe(6.5);
    expect(r.days.every((d) => d.excluded === null)).toBe(true);
  });
});

describe('outils de dates', () => {
  it('énumère les jours, situe le jour de la semaine et calcule les créneaux', () => {
    expect(eachDate('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(weekdayIndex('2026-11-09')).toBe(0); // lundi
    expect(weekdayIndex('2026-11-08')).toBe(6); // dimanche
    const morning = slots({
      startDate: '2000-01-01',
      startAfternoon: false,
      endDate: '2000-01-01',
      endMorning: true,
    });
    expect(morning).toEqual({ startSlot: 0, endSlot: 1 });
    const afternoon = slots({
      startDate: '2000-01-01',
      startAfternoon: true,
      endDate: '2000-01-02',
      endMorning: false,
    });
    expect(afternoon).toEqual({ startSlot: 1, endSlot: 4 });
  });
});
