import type { LeaveDay } from '@ghr/contracts';

/** Contexte d'un jour : demi-journées prévues par l'horaire et jour férié éventuel */
export interface DayContext {
  /** 0 : non travaillé ; 1 : matin seulement ; 2 : journée complète */
  halves: number;
  holiday: 'FULL' | 'AFTERNOON' | null;
}

export interface LeaveSpan {
  startDate: string;
  startAfternoon: boolean;
  endDate: string;
  endMorning: boolean;
  countMethod: 'WORKING_DAYS' | 'CALENDAR_DAYS';
}

const DAY_MS = 86_400_000;
const parse = (iso: string) => Date.parse(`${iso}T00:00:00.000Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Dates de la période, bornes incluses */
export function eachDate(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let t = parse(from); t <= parse(to); t += DAY_MS) dates.push(iso(t));
  return dates;
}

/** Jour ISO de la semaine : 0 = lundi … 6 = dimanche */
export const weekdayIndex = (date: string) => (new Date(parse(date)).getUTCDay() + 6) % 7;

/** Créneaux en demi-journées depuis le 2000-01-01 : [début, fin) (anti-chevauchement en base) */
export function slots(
  span: Pick<LeaveSpan, 'startDate' | 'startAfternoon' | 'endDate' | 'endMorning'>,
) {
  const base = parse('2000-01-01');
  const day = (d: string) => Math.round((parse(d) - base) / DAY_MS);
  return {
    startSlot: day(span.startDate) * 2 + (span.startAfternoon ? 1 : 0),
    endSlot: day(span.endDate) * 2 + (span.endMorning ? 1 : 2),
  };
}

/**
 * Durée d'une absence, jour par jour (règle unique, appliquée par le serveur — l'interface
 * n'en affiche qu'un aperçu calculé ici) :
 * - jours ouvrés : seules les demi-journées prévues par l'horaire comptent ; jour férié exclu
 *   (après-midi seulement s'il est demi-férié) ;
 * - jours calendaires : chaque demi-journée demandée compte, fériés et repos compris.
 */
export function computeLeaveDays(
  span: LeaveSpan,
  context: (date: string) => DayContext,
): { quantity: number; days: LeaveDay[] } {
  const days: LeaveDay[] = [];
  let halves = 0;
  for (const date of eachDate(span.startDate, span.endDate)) {
    const morningRequested = !(date === span.startDate && span.startAfternoon);
    const afternoonRequested = !(date === span.endDate && span.endMorning);
    let morningCounted = morningRequested;
    let afternoonCounted = afternoonRequested;
    let excluded: LeaveDay['excluded'] = null;
    if (span.countMethod === 'WORKING_DAYS') {
      const c = context(date);
      const morningWorked = c.halves >= 1 && c.holiday !== 'FULL';
      const afternoonWorked = c.halves >= 2 && c.holiday === null;
      morningCounted = morningRequested && morningWorked;
      afternoonCounted = afternoonRequested && afternoonWorked;
      if (!morningCounted && !afternoonCounted) {
        excluded = c.holiday && (c.holiday === 'FULL' || c.halves >= 2) ? 'HOLIDAY' : 'NON_WORKING';
      }
    }
    const count = (morningCounted ? 1 : 0) + (afternoonCounted ? 1 : 0);
    halves += count;
    days.push({ date, quantity: count / 2, excluded });
  }
  return { quantity: halves / 2, days };
}
