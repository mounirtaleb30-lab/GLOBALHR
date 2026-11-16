import {
  ErrorCode,
  type PlanningDay,
  type Punch,
  type TimePerson,
  type TimeRule,
  fromMinutes,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { DomainError } from '../../core/errors/domain-error.js';

export const timeViolation = (rule: TimeRule, message: string, status = 422) =>
  new DomainError(ErrorCode.TIME_VIOLATION, status, message, [{ path: '', code: rule, message }]);

export const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const toDay = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const addDays = (s: string, n: number) => {
  const d = toDay(s);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
};
export const daysBetween = (from: string, to: string) =>
  Math.round((toDay(to).getTime() - toDay(from).getTime()) / 86_400_000);
export function* eachDay(from: string, to: string) {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}
export const currentAt = (day: Date) => ({
  validFrom: { lte: day },
  OR: [{ validTo: null }, { validTo: { gt: day } }],
});

// ---- Fuseaux horaires (sans dépendance : Intl) ----------------------------------------------
export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
/** Jour et minute locaux d'un instant dans un fuseau */
export function localParts(at: Date, tz: string): { date: string; minutes: number } {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return {
    date: `${p['year']}-${p['month']}-${p['day']}`,
    minutes: Number(p['hour']) * 60 + Number(p['minute']),
  };
}

/** Instant correspondant à une date et une minute locales d'un fuseau (changements d'heure compris) */
export function zonedToUtc(date: string, minutes: number, tz: string): Date {
  const naive = Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)),
    Math.floor(minutes / 60),
    minutes % 60,
  );
  const offset = (instant: number) => {
    const p = localParts(new Date(instant), tz);
    const local = Date.UTC(
      Number(p.date.slice(0, 4)),
      Number(p.date.slice(5, 7)) - 1,
      Number(p.date.slice(8, 10)),
      Math.floor(p.minutes / 60),
      p.minutes % 60,
    );
    return local - instant;
  };
  let t = naive - offset(naive);
  t = naive - offset(t);
  return new Date(t);
}

/** Aujourd'hui dans un fuseau */
export const todayIn = (tz: string) => localParts(new Date(), tz).date;

// ---- Personnes ----------------------------------------------------------------------------
const namesAt = (day: Date) => ({
  where: { OR: [{ validTo: null }, { validTo: { gt: day } }] },
  orderBy: { validFrom: 'asc' as const },
  take: 1,
  select: { firstName: true, lastName: true, preferredName: true },
});
export const employmentSelect = () =>
  ({
    id: true,
    tenantId: true,
    employeeNumber: true,
    hireDate: true,
    terminationDate: true,
    companyId: true,
    company: { select: { code: true, timezone: true } },
    employee: {
      select: {
        id: true,
        userId: true,
        personalInfo: namesAt(toDay(new Date().toISOString().slice(0, 10))),
      },
    },
    assignments: {
      where: currentAt(toDay(new Date().toISOString().slice(0, 10))),
      take: 1,
      select: { establishment: { select: { timezone: true } } },
    },
  }) as const;
export type EmploymentRow = Prisma.EmploymentGetPayload<{
  select: ReturnType<typeof employmentSelect>;
}>;

export const toPerson = (e: EmploymentRow): TimePerson => {
  const p = e.employee.personalInfo[0];
  return {
    employeeId: e.employee.id,
    employmentId: e.id,
    displayName: p ? `${p.preferredName ?? p.firstName} ${p.lastName}` : '—',
    employeeNumber: e.employeeNumber,
    companyCode: e.company.code,
  };
};

/** Fuseau d'un contrat : établissement d'affectation, sinon société */
export const timezoneOf = (e: EmploymentRow) =>
  e.assignments[0]?.establishment?.timezone ?? e.company.timezone ?? 'UTC';

/** Le contrat couvre-t-il ce jour ? */
export const employedOn = (e: { hireDate: Date; terminationDate: Date | null }, day: string) =>
  isoDay(e.hireDate) <= day && (!e.terminationDate || isoDay(e.terminationDate) > day);

export async function loadEmployment(tx: TenantTransaction, id: string) {
  const e = await tx.employment.findUnique({ where: { id }, select: employmentSelect() });
  if (!e) throw timeViolation('EMPLOYMENT_INACTIVE', 'Unknown employment.', 404);
  return e;
}

// ---- Pointages -------------------------------------------------------------------------------
export const punchInclude = {
  connector: { select: { id: true, code: true, labels: true } },
} as const;
export type PunchRow = Prisma.TimePunchGetPayload<{ include: typeof punchInclude }>;
export const toPunch = (p: PunchRow): Punch => ({
  id: p.id,
  at: p.at.toISOString(),
  localDate: isoDay(p.localDate),
  localTime: fromMinutes(p.localMinutes),
  direction: p.direction,
  source: p.source,
  status: p.status,
  connector: p.connector
    ? { id: p.connector.id, code: p.connector.code, labels: labelsOf(p.connector.labels) }
    : null,
  deviceId: p.deviceId,
  reason: p.reason,
  cancelReason: p.cancelReason,
});

export const noPlanning = (date: string): PlanningDay => ({
  date,
  kind: 'NONE',
  start: null,
  end: null,
  breakMinutes: 0,
  minutes: 0,
  source: 'NONE',
  shiftType: null,
  note: null,
  leave: 0,
});

export function audit(
  tx: TenantTransaction,
  action: string,
  entity: { type: string; id: string },
  after: unknown,
  tenantId?: string,
) {
  return recordUserAudit(tx, tenantId ?? currentTenantActor().tenantId, {
    module: 'time',
    action,
    entityType: entity.type,
    entityId: entity.id,
    after,
  });
}
