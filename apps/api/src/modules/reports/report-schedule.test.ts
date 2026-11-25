import { describe, expect, it } from 'vitest';
import { nextAnniversary } from './report-datasets.js';
import { nextRun, validTimezone } from './report-schedule.js';

describe('rapports — prochain envoi', () => {
  it('quotidien : aujourd’hui si l’heure n’est pas passée, sinon demain (fuseau du propriétaire)', () => {
    const rule = {
      frequency: 'DAILY',
      weekday: null,
      monthDay: null,
      hour: 8,
      timezone: 'Asia/Tokyo',
    } as const;
    // Tokyo est à UTC+9 sans heure d'été : 8 h locales = 23 h UTC la veille
    expect(nextRun(rule, new Date('2026-11-19T22:00:00Z')).toISOString()).toBe(
      '2026-11-19T23:00:00.000Z',
    );
    expect(nextRun(rule, new Date('2026-11-19T23:00:00Z')).toISOString()).toBe(
      '2026-11-20T23:00:00.000Z',
    );
  });

  it('hebdomadaire (lundi) et mensuel (le 1er), heure d’été comprise', () => {
    const weekly = {
      frequency: 'WEEKLY',
      weekday: 1,
      monthDay: null,
      hour: 9,
      timezone: 'Europe/Paris',
    } as const;
    // Vendredi 20 novembre 2026 → lundi 23, 9 h à Paris = 8 h UTC (heure d'hiver)
    expect(nextRun(weekly, new Date('2026-11-20T10:00:00Z')).toISOString()).toBe(
      '2026-11-23T08:00:00.000Z',
    );
    const monthly = {
      frequency: 'MONTHLY',
      weekday: null,
      monthDay: 1,
      hour: 9,
      timezone: 'Europe/Paris',
    } as const;
    // 1er juillet : heure d'été, 9 h à Paris = 7 h UTC
    expect(nextRun(monthly, new Date('2026-06-15T10:00:00Z')).toISOString()).toBe(
      '2026-07-01T07:00:00.000Z',
    );
  });

  it('fuseau inconnu : UTC ; anniversaires (29 février compris)', () => {
    expect(validTimezone('Mars/Olympus')).toBe('UTC');
    expect(nextAnniversary('1990-12-01', '2026-11-20')).toBe('2026-12-01');
    expect(nextAnniversary('1990-03-01', '2026-11-20')).toBe('2027-03-01');
    expect(nextAnniversary('2000-02-29', '2026-11-20')).toBe('2027-02-28');
  });
});
