/**
 * Prochain envoi d'un rapport programmé (ADR-078) — fonction PURE : l'heure est celle du
 * fuseau du propriétaire (passages heure d'été / heure d'hiver compris).
 */
export interface ScheduleRule {
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  /** 1 = lundi … 7 = dimanche */
  weekday: number | null;
  monthDay: number | null;
  hour: number;
  timezone: string;
}

export function validTimezone(tz: string | null | undefined): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

function localParts(t: Date, tz: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(t);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute') };
}

/** Avance du fuseau sur l'UTC à l'instant t (ms) */
function offset(t: number, tz: string): number {
  const p = localParts(new Date(t), tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - Math.floor(t / 60_000) * 60_000;
}

/** Instant UTC d'une heure locale (deux passes : changement d'heure) */
function localToUtc(y: number, m: number, d: number, h: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, h);
  let t = guess - offset(guess, tz);
  t = guess - offset(t, tz);
  return new Date(t);
}

export function nextRun(rule: ScheduleRule, after: Date): Date {
  const tz = validTimezone(rule.timezone);
  const start = localParts(after, tz);
  const base = Date.UTC(start.y, start.m - 1, start.d);
  for (let i = 0; i < 400; i++) {
    const day = new Date(base + i * 86_400_000);
    const y = day.getUTCFullYear();
    const m = day.getUTCMonth() + 1;
    const d = day.getUTCDate();
    const isoWeekday = ((day.getUTCDay() + 6) % 7) + 1;
    if (rule.frequency === 'WEEKLY' && isoWeekday !== rule.weekday) continue;
    if (rule.frequency === 'MONTHLY' && d !== rule.monthDay) continue;
    const at = localToUtc(y, m, d, rule.hour, tz);
    if (at.getTime() > after.getTime()) return at;
  }
  throw new Error('No next run found');
}
