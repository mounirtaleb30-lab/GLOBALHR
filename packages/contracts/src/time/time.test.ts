import { describe, expect, it } from 'vitest';
import {
  type DayInput,
  computeDay,
  connectorInputSchema,
  fromMinutes,
  plannedDayInputSchema,
  plannedMinutes,
  scheduleInputSchema,
  toMinutes,
  weekStartOf,
} from './index.js';

const work = { kind: 'WORK' as const, start: '08:30', end: '17:30', breakMinutes: 60 };
const base: DayInput = {
  planned: work,
  captureMode: 'PUNCH',
  toleranceMinutes: 5,
  punches: [],
  leave: 0,
  timesheet: null,
};
const p = (hhmm: string, direction: 'IN' | 'OUT' | 'UNKNOWN' = 'UNKNOWN') => ({
  minutes: toMinutes(hhmm),
  direction,
});

describe('Calcul d’une journée', () => {
  it('heures et minutes ; durée planifiée hors pause ; lundi de la semaine', () => {
    expect(toMinutes('08:30')).toBe(510);
    expect(fromMinutes(510)).toBe('08:30');
    expect(plannedMinutes(work)).toBe(480);
    expect(plannedMinutes({ kind: 'REST', start: null, end: null, breakMinutes: 0 })).toBe(0);
    expect(weekStartOf('2026-11-14')).toBe('2026-11-09'); // samedi → lundi
    expect(weekStartOf('2026-11-09')).toBe('2026-11-09');
    expect(weekStartOf('2026-11-15')).toBe('2026-11-09'); // dimanche
  });

  it('journée conforme : une paire, pause planifiée déduite, dans la tolérance', () => {
    const r = computeDay({ ...base, punches: [p('08:33'), p('17:28')] });
    expect(r).toEqual({ plannedMinutes: 480, workedMinutes: 475, anomalies: [] });
    // Deux paires : la pause réelle est l'écart entre elles
    const two = computeDay({
      ...base,
      punches: [p('08:30', 'IN'), p('12:30', 'OUT'), p('13:15', 'IN'), p('17:30', 'OUT')],
    });
    expect(two.workedMinutes).toBe(495);
    expect(two.anomalies).toEqual([]);
  });

  it('retard, départ anticipé, pointage manquant, absence', () => {
    expect(computeDay({ ...base, punches: [p('08:50'), p('16:00')] }).anomalies).toEqual([
      { code: 'LATE', minutes: 20 },
      { code: 'EARLY_LEAVE', minutes: 90 },
    ]);
    expect(computeDay({ ...base, punches: [p('08:30')] }).anomalies).toEqual([
      { code: 'MISSING_PUNCH' },
    ]);
    expect(
      computeDay({ ...base, punches: [p('08:30', 'OUT'), p('17:30', 'OUT')] }).anomalies,
    ).toContainEqual({
      code: 'MISSING_PUNCH',
    });
    expect(computeDay(base).anomalies).toEqual([{ code: 'ABSENCE' }]);
  });

  it('congés : journée entière couverte ; demi-journée sans contrôle d’horaire', () => {
    expect(computeDay({ ...base, leave: 1 }).anomalies).toEqual([]);
    expect(computeDay({ ...base, leave: 0.5 }).anomalies).toEqual([]);
    expect(
      computeDay({ ...base, leave: 0.5, punches: [p('13:30'), p('17:30')] }).anomalies,
    ).toEqual([]);
  });

  it('travail hors planning sur un jour de repos', () => {
    const rest = { kind: 'REST' as const, start: null, end: null, breakMinutes: 0 };
    expect(computeDay({ ...base, planned: rest }).anomalies).toEqual([]);
    expect(
      computeDay({ ...base, planned: rest, punches: [p('09:00'), p('12:00')] }).anomalies,
    ).toEqual([{ code: 'UNPLANNED_WORK', minutes: 180 }]);
  });

  it('feuille de temps : à valider, déclarée vide, validée', () => {
    const ts = { ...base, captureMode: 'TIMESHEET' as const };
    expect(computeDay(ts).anomalies).toEqual([{ code: 'TIMESHEET_PENDING' }]);
    expect(computeDay({ ...ts, timesheet: { minutes: 420, approved: false } }).anomalies).toEqual([
      { code: 'TIMESHEET_PENDING' },
    ]);
    expect(computeDay({ ...ts, timesheet: { minutes: 0, approved: true } }).anomalies).toEqual([
      { code: 'ABSENCE' },
    ]);
    expect(computeDay({ ...ts, timesheet: { minutes: 450, approved: true } })).toEqual({
      plannedMinutes: 480,
      workedMinutes: 450,
      anomalies: [],
    });
  });
});

describe('Schémas', () => {
  it('refuse une plage inversée ou une pause plus longue que la plage', () => {
    const days = Array(7).fill(null);
    const ok = scheduleInputSchema.safeParse({
      code: 'BUREAU',
      labels: { fr: 'Bureau' },
      days: [{ start: '08:30', end: '17:30', breakMinutes: 60 }, ...days.slice(1)],
    });
    expect(ok.success).toBe(true);
    for (const slot of [
      { start: '17:30', end: '08:30', breakMinutes: 0 },
      { start: '08:00', end: '09:00', breakMinutes: 90 },
    ]) {
      expect(
        scheduleInputSchema.safeParse({
          code: 'X1',
          labels: { fr: 'X' },
          days: [slot, ...days.slice(1)],
        }).success,
      ).toBe(false);
    }
    expect(plannedDayInputSchema.safeParse({ date: '2026-11-16', kind: 'WORK' }).success).toBe(
      false,
    );
    expect(plannedDayInputSchema.safeParse({ date: '2026-11-16', kind: 'REST' }).success).toBe(
      true,
    );
  });

  it('exige la correspondance d’un fichier et l’adresse d’une API interrogée', () => {
    const common = { code: 'BADGE', labels: { fr: 'Badgeuse' }, identifier: 'BADGE' };
    expect(connectorInputSchema.safeParse({ ...common, type: 'PUSH_API' }).success).toBe(true);
    expect(connectorInputSchema.safeParse({ ...common, type: 'FILE' }).success).toBe(false);
    expect(
      connectorInputSchema.safeParse({ ...common, type: 'FILE', mapping: { identifier: 'badge' } })
        .success,
    ).toBe(false); // ni horodatage ni date + heure
    expect(
      connectorInputSchema.safeParse({
        ...common,
        type: 'FILE',
        mapping: { identifier: 'badge', date: 'jour', time: 'heure' },
      }).success,
    ).toBe(true);
    expect(
      connectorInputSchema.safeParse({
        ...common,
        type: 'PULL_API',
        mapping: { identifier: 'badge', timestamp: 'at' },
      }).success,
    ).toBe(false);
  });
});
