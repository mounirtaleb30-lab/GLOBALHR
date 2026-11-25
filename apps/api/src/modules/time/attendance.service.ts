import {
  type AttendanceDay,
  type MyToday,
  type PunchDirection,
  computeDay,
  type resolveDaySchema,
  toMinutes,
  weekStartOf,
} from '@ghr/contracts';
import { type Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { isIP } from 'node:net';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { accessibleAmong, employeeWhere } from '../employee/index.js';
import { primaryEmploymentOfUser } from '../workflow/index.js';
import {
  type EmploymentRow,
  addDays,
  audit,
  daysBetween,
  employedOn,
  employmentSelect,
  isoDay,
  loadEmployment,
  localParts,
  punchInclude,
  timeViolation,
  timezoneOf,
  toDay,
  toPerson,
  toPunch,
  todayIn,
  zonedToUtc,
} from './time-common.js';
import { OvertimeService } from './overtime.service.js';
import { TimePlanningService } from './time-planning.service.js';

const READ = 'time.attendance:read' as const;
const MANAGE = 'time.attendance:manage' as const;

/** Adresse IPv4 dans un réseau CIDR (IPv6 : correspondance exacte) */
export function ipAllowed(ip: string | undefined, networks: readonly string[]): boolean {
  if (!networks.length) return true;
  if (!ip) return false;
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const toInt = (a: string) => a.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
  return networks.some((net) => {
    const [addr, bits] = net.split('/');
    if (isIP(v4) === 4 && isIP(addr!) === 4) {
      const size = bits === undefined ? 32 : Number(bits);
      const mask = size === 0 ? 0 : (~0 << (32 - size)) >>> 0;
      return (toInt(v4) & mask) === (toInt(addr!) & mask);
    }
    return v4.toLowerCase() === addr!.toLowerCase();
  });
}

/**
 * Présences (ADR-071) : pointage dans l'application, saisie et annulation motivées par le
 * manager, journées calculées (planning × pointages × congés validés × feuilles de temps) et
 * traitement des anomalies. Un pointage n'est jamais modifié ni supprimé.
 */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly planning: TimePlanningService,
    private readonly overtime: OvertimeService,
  ) {}

  // ---- Calcul des journées ------------------------------------------------------------------
  /** Recalcule les journées PASSÉES d'un contrat (aujourd'hui et après : rien n'est figé) */
  async recompute(
    tx: TenantTransaction,
    e: EmploymentRow,
    dates: readonly string[],
  ): Promise<void> {
    const today = todayIn(timezoneOf(e));
    const past = [...new Set(dates)].filter((d) => d < today).sort();
    if (!past.length) return;
    const from = past[0]!;
    const to = past.at(-1)!;
    const plans = (await this.planning.effective(tx, [e], from, to)).get(e.id)!;
    const [punches, sheets, existing] = await Promise.all([
      tx.timePunch.findMany({
        where: {
          employmentId: e.id,
          status: 'VALID',
          localDate: { gte: toDay(from), lte: toDay(to) },
        },
        orderBy: [{ localDate: 'asc' }, { localMinutes: 'asc' }],
        select: { localDate: true, localMinutes: true, direction: true },
      }),
      tx.timeTimesheet.findMany({
        where: {
          employmentId: e.id,
          weekStart: { gte: toDay(weekStartOf(from)), lte: toDay(to) },
        },
        select: { weekStart: true, days: true, status: true },
      }),
      tx.timeDay.findMany({
        where: { employmentId: e.id, date: { in: past.map(toDay) } },
      }),
    ]);
    const touched: string[] = [];
    for (const date of past) {
      const plan = plans.get(date)!;
      const dayPunches = punches
        .filter((p) => isoDay(p.localDate) === date)
        .map((p) => ({ minutes: p.localMinutes, direction: p.direction as PunchDirection }));
      const old = existing.find((x) => isoDay(x.date) === date);
      if (plan.day.kind === 'NONE' && !dayPunches.length && !old) continue;
      const sheet = sheets.find((s) => isoDay(s.weekStart) === weekStartOf(date));
      const result = computeDay({
        planned:
          plan.day.kind === 'NONE'
            ? null
            : {
                kind: plan.day.kind,
                start: plan.day.start,
                end: plan.day.end,
                breakMinutes: plan.day.breakMinutes,
              },
        captureMode: plan.captureMode,
        toleranceMinutes: plan.toleranceMinutes,
        punches: dayPunches,
        leave: plan.day.leave,
        timesheet: sheet
          ? {
              minutes: (sheet.days as Record<string, number>)[date] ?? 0,
              approved: sheet.status === 'APPROVED',
            }
          : null,
      });
      const anomalies = result.anomalies as unknown as Prisma.InputJsonValue;
      const same = old && JSON.stringify(old.anomalies) === JSON.stringify(result.anomalies);
      const status = result.anomalies.length
        ? same && old.status === 'RESOLVED'
          ? 'RESOLVED'
          : 'ANOMALY'
        : plan.day.leave >= 1
          ? 'LEAVE'
          : plan.day.kind === 'WORK'
            ? 'OK'
            : 'REST';
      const keep = status === 'RESOLVED';
      const data = {
        plannedMinutes: result.plannedMinutes,
        workedMinutes: Math.min(1440, result.workedMinutes),
        anomalies,
        status,
        resolution: keep ? old!.resolution : null,
        resolutionComment: keep ? old!.resolutionComment : null,
        resolvedAt: keep ? old!.resolvedAt : null,
        resolvedBy: keep ? old!.resolvedBy : null,
        computedAt: new Date(),
      } as const;
      await tx.timeDay.upsert({
        where: { employmentId_date: { employmentId: e.id, date: toDay(date) } },
        create: {
          tenantId: e.tenantId,
          employmentId: e.id,
          date: toDay(date),
          ...data,
        },
        update: data,
      });
      touched.push(date);
    }
    // Heures supplémentaires des semaines concernées (ADR-074)
    await this.overtime.recomputeWeeks(tx, e, past, touched);
  }

  /** Calcul d'une période pour les contrats de mon périmètre (au plus 62 jours) */
  compute(from: string, to: string): Promise<{ employments: number; days: number }> {
    if (to < from || daysBetween(from, to) > 62)
      throw timeViolation('RANGE_TOO_LONG', 'At most 62 days.', 400);
    return this.db.run(
      async (tx) => {
        const where = await employeeWhere(tx, MANAGE);
        if (!where) return { employments: 0, days: 0 };
        const employments = await tx.employment.findMany({
          where: {
            employee: where,
            hireDate: { lte: toDay(to) },
            OR: [{ terminationDate: null }, { terminationDate: { gt: toDay(from) } }],
          },
          select: employmentSelect(),
        });
        const dates = [];
        for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
        for (const e of employments) await this.recompute(tx, e, dates);
        return { employments: employments.length, days: dates.length };
      },
      { timeoutMs: 120_000 },
    );
  }

  /** Traitement quotidien (sans acteur) : la veille de chaque contrat en cours */
  async computeAll(tx: TenantTransaction, dates: string[]): Promise<number> {
    const employments = await tx.employment.findMany({
      where: {
        hireDate: { lte: toDay(dates.at(-1)!) },
        OR: [{ terminationDate: null }, { terminationDate: { gt: toDay(dates[0]!) } }],
      },
      select: employmentSelect(),
    });
    for (const e of employments) await this.recompute(tx, e, dates);
    return employments.length;
  }

  // ---- Lecture ----------------------------------------------------------------------------
  private async toDays(
    tx: TenantTransaction,
    rows: Prisma.TimeDayGetPayload<object>[],
    employments: EmploymentRow[],
  ): Promise<AttendanceDay[]> {
    if (!rows.length) return [];
    const actor = currentTenantActor();
    const dates = rows.map((r) => isoDay(r.date)).sort();
    const from = dates[0]!;
    const to = dates.at(-1)!;
    const [plans, punches, managed, users] = await Promise.all([
      this.planning.effective(tx, employments, from, to),
      tx.timePunch.findMany({
        where: {
          employmentId: { in: employments.map((e) => e.id) },
          localDate: { gte: toDay(from), lte: toDay(to) },
        },
        include: punchInclude,
        orderBy: [{ localDate: 'asc' }, { localMinutes: 'asc' }],
      }),
      accessibleAmong(
        tx,
        MANAGE,
        employments.map((e) => e.employee.id),
      ),
      tx.user.findMany({
        where: { id: { in: rows.map((r) => r.resolvedBy).filter((v): v is string => !!v) } },
        select: { id: true, displayName: true },
      }),
    ]);
    return rows.map((r) => {
      const e = employments.find((x) => x.id === r.employmentId)!;
      const date = isoDay(r.date);
      return {
        date,
        person: toPerson(e),
        planned: plans.get(e.id)!.get(date)!.day,
        plannedMinutes: r.plannedMinutes,
        workedMinutes: r.workedMinutes,
        anomalies: r.anomalies as AttendanceDay['anomalies'],
        status: r.status,
        resolution:
          r.resolution && r.resolvedAt
            ? {
                kind: r.resolution,
                comment: r.resolutionComment ?? '',
                at: r.resolvedAt.toISOString(),
                by: users.find((u) => u.id === r.resolvedBy)?.displayName ?? '',
              }
            : null,
        punches: punches
          .filter((p) => p.employmentId === e.id && isoDay(p.localDate) === date)
          .map(toPunch),
        canManage: managed.has(e.employee.id) && e.employee.userId !== actor.userId,
      };
    });
  }

  /** Journées calculées des personnes de mon périmètre */
  attendance(q: {
    from: string;
    to: string;
    employmentId?: string | undefined;
    onlyAnomalies?: boolean | undefined;
  }): Promise<AttendanceDay[]> {
    const actor = currentTenantActor();
    if (q.to < q.from || daysBetween(q.from, q.to) > 62)
      throw timeViolation('RANGE_TOO_LONG', 'At most 62 days.', 400);
    return this.db.run(async (tx) => {
      const where = actor.capabilities.has(READ) ? await employeeWhere(tx, READ) : null;
      if (!where) return [];
      const employments = await tx.employment.findMany({
        where: { employee: where, ...(q.employmentId && { id: q.employmentId }) },
        select: employmentSelect(),
        take: 500,
      });
      const rows = await tx.timeDay.findMany({
        where: {
          employmentId: { in: employments.map((e) => e.id) },
          date: { gte: toDay(q.from), lte: toDay(q.to) },
          ...(q.onlyAnomalies && { status: 'ANOMALY' }),
        },
        orderBy: [{ date: 'desc' }],
        take: 3000,
      });
      return this.toDays(tx, rows, employments);
    });
  }

  myAttendance(q: { from: string; to: string }): Promise<AttendanceDay[]> {
    const actor = currentTenantActor();
    if (q.to < q.from || daysBetween(q.from, q.to) > 62)
      throw timeViolation('RANGE_TOO_LONG', 'At most 62 days.', 400);
    return this.db.run(async (tx) => {
      const employments = await tx.employment.findMany({
        where: { employee: { userId: actor.userId } },
        select: employmentSelect(),
      });
      const rows = await tx.timeDay.findMany({
        where: {
          employmentId: { in: employments.map((e) => e.id) },
          date: { gte: toDay(q.from), lte: toDay(q.to) },
        },
        orderBy: { date: 'desc' },
      });
      return this.toDays(tx, rows, employments);
    });
  }

  // ---- Pointage dans l'application -----------------------------------------------------------
  private async myEmployment(tx: TenantTransaction) {
    const actor = currentTenantActor();
    const id = await primaryEmploymentOfUser(
      tx,
      actor.userId,
      toDay(new Date().toISOString().slice(0, 10)),
    );
    return id ? loadEmployment(tx, id) : null;
  }

  today(): Promise<MyToday> {
    return this.db.run(async (tx) => {
      const settings = await this.planning.readSettings(tx);
      const e = await this.myEmployment(tx);
      if (!e)
        return {
          person: null,
          date: new Date().toISOString().slice(0, 10),
          planned: null,
          captureMode: null,
          punches: [],
          webClocking: false,
          next: 'IN',
        };
      const date = todayIn(timezoneOf(e));
      const plan = (await this.planning.effective(tx, [e], date, date)).get(e.id)!.get(date)!;
      const punches = await tx.timePunch.findMany({
        where: { employmentId: e.id, localDate: toDay(date) },
        include: punchInclude,
        orderBy: { localMinutes: 'asc' },
      });
      const valid = punches.filter((p) => p.status === 'VALID');
      return {
        person: toPerson(e),
        date,
        planned: plan.day,
        captureMode: plan.captureMode,
        punches: punches.map(toPunch),
        webClocking: settings.webClocking && plan.captureMode === 'PUNCH',
        next: valid.at(-1)?.direction === 'IN' ? 'OUT' : 'IN',
      };
    });
  }

  webPunch(direction: 'IN' | 'OUT'): Promise<MyToday> {
    const actor = currentTenantActor();
    const ip = RequestContext.get()?.ip;
    return this.db
      .run(async (tx) => {
        const settings = await this.planning.readSettings(tx);
        if (!settings.webClocking)
          throw timeViolation(
            'WEB_CLOCKING_DISABLED',
            'Clocking in the application is disabled.',
            403,
          );
        if (!ipAllowed(ip, settings.allowedNetworks))
          throw timeViolation('NETWORK_NOT_ALLOWED', 'Clock in from an authorised network.', 403);
        const e = await this.myEmployment(tx);
        if (!e)
          throw timeViolation(
            'NO_EMPLOYEE_RECORD',
            'Your account is not linked to an employee record.',
          );
        const now = new Date();
        const local = localParts(now, timezoneOf(e));
        const plan = (await this.planning.effective(tx, [e], local.date, local.date))
          .get(e.id)!
          .get(local.date)!;
        if (plan.captureMode === 'TIMESHEET')
          throw timeViolation('TIMESHEET_MODE', 'Your hours are declared with a timesheet.');
        const last = await tx.timePunch.findFirst({
          where: { employmentId: e.id, status: 'VALID' },
          orderBy: { at: 'desc' },
          select: { at: true },
        });
        if (last && now.getTime() - last.at.getTime() < 60_000)
          throw timeViolation('PUNCH_TOO_CLOSE', 'You just clocked in or out.', 409);
        const p = await tx.timePunch.create({
          data: {
            tenantId: actor.tenantId,
            employmentId: e.id,
            at: now,
            localDate: toDay(local.date),
            localMinutes: local.minutes,
            direction,
            source: 'WEB',
            ip: ip ?? null,
            createdBy: actor.userId,
          },
        });
        await audit(tx, 'time.punch_web', { type: 'time_punch', id: p.id }, { direction });
      })
      .then(() => this.today());
  }

  // ---- Corrections du manager ---------------------------------------------------------------
  private async assertManager(tx: TenantTransaction, e: EmploymentRow) {
    if (e.employee.userId === currentTenantActor().userId)
      throw timeViolation('OWN_RECORD', 'Your own attendance is corrected by someone else.', 403);
    if (!(await accessibleAmong(tx, MANAGE, [e.employee.id])).has(e.employee.id))
      throw new ForbiddenError();
  }

  addPunch(input: {
    employmentId: string;
    date: string;
    time: string;
    direction: 'IN' | 'OUT';
    reason: string;
  }) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const e = await loadEmployment(tx, input.employmentId);
      await this.assertManager(tx, e);
      if (!employedOn(e, input.date))
        throw timeViolation('EMPLOYMENT_INACTIVE', 'Not employed on this day.');
      const minutes = toMinutes(input.time);
      const p = await tx.timePunch.create({
        data: {
          tenantId: actor.tenantId,
          employmentId: e.id,
          at: zonedToUtc(input.date, minutes, timezoneOf(e)),
          localDate: toDay(input.date),
          localMinutes: minutes,
          direction: input.direction,
          source: 'MANAGER',
          reason: input.reason,
          createdBy: actor.userId,
        },
        include: punchInclude,
      });
      await audit(
        tx,
        'time.punch_added',
        { type: 'time_punch', id: p.id },
        {
          employmentId: e.id,
          date: input.date,
          time: input.time,
          direction: input.direction,
          reason: input.reason,
        },
      );
      await this.recompute(tx, e, [input.date]);
      return toPunch(p);
    });
  }

  cancelPunch(id: string, reason: string) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const p = await tx.timePunch.findUnique({ where: { id } });
      if (!p) throw new ResourceNotFoundError();
      const e = await loadEmployment(tx, p.employmentId);
      await this.assertManager(tx, e);
      if (p.status === 'CANCELLED')
        throw timeViolation('REASON_REQUIRED', 'This punch is already cancelled.', 409);
      const updated = await tx.timePunch.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledBy: actor.userId,
          cancelReason: reason,
        },
        include: punchInclude,
      });
      await audit(tx, 'time.punch_cancelled', { type: 'time_punch', id }, { reason });
      await this.recompute(tx, e, [isoDay(p.localDate)]);
      return toPunch(updated);
    });
  }

  /** Traitement d'une anomalie : justifiée (absence excusée…) ou acceptée en l'état */
  resolve(
    employmentId: string,
    date: string,
    input: z.output<typeof resolveDaySchema>,
  ): Promise<AttendanceDay> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const e = await loadEmployment(tx, employmentId);
      await this.assertManager(tx, e);
      const day = await tx.timeDay.findUnique({
        where: { employmentId_date: { employmentId, date: toDay(date) } },
      });
      if (!day) throw new ResourceNotFoundError();
      if (day.status !== 'ANOMALY')
        throw timeViolation('DAY_NOT_ANOMALY', 'This day has no open anomaly.', 409);
      const updated = await tx.timeDay.update({
        where: { id: day.id },
        data: {
          status: 'RESOLVED',
          resolution: input.resolution,
          resolutionComment: input.comment,
          resolvedAt: new Date(),
          resolvedBy: actor.userId,
        },
      });
      await audit(tx, 'time.anomaly_resolved', { type: 'time_day', id: day.id }, input);
      return (await this.toDays(tx, [updated], [e]))[0]!;
    });
  }

  /** Contrats d'une liste d'identifiants (pour les traitements internes) */
  employments(tx: TenantTransaction, ids: string[]) {
    return tx.employment.findMany({ where: { id: { in: ids } }, select: employmentSelect() });
  }
}
