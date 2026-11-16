import {
  type Timesheet,
  type decideTimesheetSchema,
  type saveTimesheetSchema,
  weekStartOf,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { accessibleAmong, employeeWhere } from '../employee/index.js';
import { NotificationsService } from '../notifications/index.js';
import { managersOfEmployment, primaryEmploymentOfUser } from '../workflow/index.js';
import { AttendanceService } from './attendance.service.js';
import {
  type EmploymentRow,
  addDays,
  audit,
  eachDay,
  employmentSelect,
  isoDay,
  loadEmployment,
  timeViolation,
  toDay,
  toPerson,
} from './time-common.js';
import { TimePlanningService } from './time-planning.service.js';

const MANAGE = 'time.attendance:manage' as const;
type Row = Prisma.TimeTimesheetGetPayload<object>;

/**
 * Feuilles de temps hebdomadaires (mode déclaratif, ADR-071) : le collaborateur déclare ses
 * minutes par jour, envoie ; un responsable (`time.attendance:manage` sur la personne, jamais
 * soi-même) valide ou refuse avec un motif. Validée : définitive (trigger) et reprise dans les
 * journées calculées.
 */
@Injectable()
export class TimesheetsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly planning: TimePlanningService,
    private readonly attendance: AttendanceService,
    private readonly notifications: NotificationsService,
  ) {}

  private async toSheet(
    tx: TenantTransaction,
    e: EmploymentRow,
    weekStart: string,
    row: Row | null,
  ): Promise<Timesheet> {
    const actor = currentTenantActor();
    const plans = (await this.planning.effective(tx, [e], weekStart, addDays(weekStart, 6))).get(
      e.id,
    )!;
    const own = e.employee.userId === actor.userId;
    const manage = !own && (await accessibleAmong(tx, MANAGE, [e.employee.id])).has(e.employee.id);
    const status = row?.status ?? 'DRAFT';
    return {
      id: row?.id ?? null,
      person: toPerson(e),
      weekStart,
      days: (row?.days as Record<string, number> | undefined) ?? {},
      planned: Object.fromEntries([...plans.entries()].map(([d, p]) => [d, p.day.minutes])),
      comment: row?.comment ?? null,
      status,
      submittedAt: row?.submittedAt?.toISOString() ?? null,
      decidedAt: row?.decidedAt?.toISOString() ?? null,
      decisionComment: row?.decisionComment ?? null,
      canEdit: own && (status === 'DRAFT' || status === 'REJECTED'),
      canDecide: manage && status === 'SUBMITTED',
    };
  }

  private checkMonday(weekStart: string) {
    if (weekStartOf(weekStart) !== weekStart)
      throw timeViolation('WEEK_START', 'A timesheet starts on a Monday.', 400);
  }

  private async mine(tx: TenantTransaction) {
    const actor = currentTenantActor();
    const id = await primaryEmploymentOfUser(
      tx,
      actor.userId,
      toDay(new Date().toISOString().slice(0, 10)),
    );
    if (!id)
      throw timeViolation(
        'NO_EMPLOYEE_RECORD',
        'Your account is not linked to an employee record.',
      );
    return loadEmployment(tx, id);
  }

  /** Le mode déclaratif s'applique au lundi de la semaine */
  private async assertTimesheetMode(tx: TenantTransaction, e: EmploymentRow, weekStart: string) {
    const plan = (await this.planning.effective(tx, [e], weekStart, weekStart))
      .get(e.id)!
      .get(weekStart)!;
    if (plan.captureMode !== 'TIMESHEET')
      throw timeViolation('TIMESHEET_MODE', 'Your schedule uses clocking, not timesheets.');
  }

  myWeek(weekStart: string): Promise<Timesheet> {
    this.checkMonday(weekStart);
    return this.db.run(async (tx) => {
      const e = await this.mine(tx);
      const row = await tx.timeTimesheet.findUnique({
        where: { employmentId_weekStart: { employmentId: e.id, weekStart: toDay(weekStart) } },
      });
      return this.toSheet(tx, e, weekStart, row);
    });
  }

  save(weekStart: string, input: z.output<typeof saveTimesheetSchema>): Promise<Timesheet> {
    this.checkMonday(weekStart);
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const e = await this.mine(tx);
      await this.assertTimesheetMode(tx, e, weekStart);
      const week = [...eachDay(weekStart, addDays(weekStart, 6))];
      const unknown = Object.keys(input.days).filter((d) => !week.includes(d));
      if (unknown.length)
        throw timeViolation('WEEK_START', `Days outside the week: ${unknown.join(', ')}`, 400);
      const key = { employmentId_weekStart: { employmentId: e.id, weekStart: toDay(weekStart) } };
      const row = await tx.timeTimesheet.findUnique({ where: key });
      if (row && row.status !== 'DRAFT' && row.status !== 'REJECTED')
        throw timeViolation('TIMESHEET_LOCKED', 'This timesheet was sent.', 409);
      const saved = await tx.timeTimesheet.upsert({
        where: key,
        create: {
          tenantId: actor.tenantId,
          employmentId: e.id,
          weekStart: toDay(weekStart),
          days: input.days,
          comment: input.comment,
        },
        // Après un refus : retour au brouillon (le motif du refus reste visible)
        update: {
          days: input.days,
          comment: input.comment,
          status: 'DRAFT',
          decidedAt: null,
          decidedBy: null,
        },
      });
      return this.toSheet(tx, e, weekStart, saved);
    });
  }

  submit(weekStart: string): Promise<Timesheet> {
    this.checkMonday(weekStart);
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const e = await this.mine(tx);
      const row = await tx.timeTimesheet.findUnique({
        where: { employmentId_weekStart: { employmentId: e.id, weekStart: toDay(weekStart) } },
      });
      if (!row) throw timeViolation('TIMESHEET_NOT_SUBMITTED', 'Save your timesheet first.');
      if (row.status !== 'DRAFT' && row.status !== 'REJECTED')
        throw timeViolation('TIMESHEET_LOCKED', 'This timesheet was already sent.', 409);
      const saved = await tx.timeTimesheet.update({
        where: { id: row.id },
        data: {
          status: 'SUBMITTED',
          submittedAt: new Date(),
          decidedAt: null,
          decidedBy: null,
          decisionComment: null,
        },
      });
      const manager = (await managersOfEmployment(tx, e.id, 1, toDay(weekStart)))[0] ?? null;
      await this.notifications.notify(tx, {
        eventType: 'time.timesheet_submitted',
        recipients: [manager],
        exclude: [actor.userId],
        values: { employeeName: toPerson(e).displayName, weekStart: { date: weekStart } },
        link: '/app/time?tab=timesheets',
        entity: { type: 'time_timesheet', id: row.id },
        dedupKey: `time.timesheet_submitted:${row.id}:${Date.now()}`,
      });
      await audit(
        tx,
        'time.timesheet_submitted',
        { type: 'time_timesheet', id: row.id },
        { weekStart },
      );
      return this.toSheet(tx, e, weekStart, saved);
    });
  }

  /** Feuilles envoyées par les personnes de mon périmètre */
  pending(): Promise<Timesheet[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const where = actor.capabilities.has(MANAGE) ? await employeeWhere(tx, MANAGE) : null;
      if (!where) return [];
      const rows = await tx.timeTimesheet.findMany({
        where: {
          status: 'SUBMITTED',
          employment: { employee: { AND: [where, { NOT: { userId: actor.userId } }] } },
        },
        orderBy: { weekStart: 'asc' },
        take: 200,
      });
      const employments = await tx.employment.findMany({
        where: { id: { in: rows.map((r) => r.employmentId) } },
        select: employmentSelect(),
      });
      const out: Timesheet[] = [];
      for (const r of rows)
        out.push(
          await this.toSheet(
            tx,
            employments.find((e) => e.id === r.employmentId)!,
            isoDay(r.weekStart),
            r,
          ),
        );
      return out;
    });
  }

  decide(id: string, input: z.output<typeof decideTimesheetSchema>): Promise<Timesheet> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await tx.timeTimesheet.findUnique({ where: { id } });
      if (!row) throw new ResourceNotFoundError();
      const e = await loadEmployment(tx, row.employmentId);
      if (e.employee.userId === actor.userId)
        throw timeViolation('OWN_RECORD', 'Your own timesheet is approved by someone else.', 403);
      if (!(await accessibleAmong(tx, MANAGE, [e.employee.id])).has(e.employee.id))
        throw new ForbiddenError();
      if (row.status !== 'SUBMITTED')
        throw timeViolation(
          'TIMESHEET_NOT_SUBMITTED',
          'This timesheet is not awaiting approval.',
          409,
        );
      const saved = await tx.timeTimesheet.update({
        where: { id },
        data: {
          status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          decidedAt: new Date(),
          decidedBy: actor.userId,
          decisionComment: input.comment,
        },
      });
      const weekStart = isoDay(row.weekStart);
      await this.notifications.notify(tx, {
        eventType: 'time.timesheet_decided',
        recipients: [e.employee.userId],
        values: {
          weekStart: { date: weekStart },
          decision: {
            labels:
              input.decision === 'APPROVE'
                ? { fr: 'validée', en: 'approved', ar: 'معتمدة' }
                : { fr: 'refusée', en: 'rejected', ar: 'مرفوضة' },
          },
          comment: input.comment,
        },
        link: '/app/time?tab=me',
        entity: { type: 'time_timesheet', id },
        dedupKey: `time.timesheet_decided:${id}:${Date.now()}`,
      });
      await audit(tx, 'time.timesheet_decided', { type: 'time_timesheet', id }, input);
      await this.attendance.recompute(tx, e, [...eachDay(weekStart, addDays(weekStart, 6))]);
      return this.toSheet(tx, e, weekStart, saved);
    });
  }
}
