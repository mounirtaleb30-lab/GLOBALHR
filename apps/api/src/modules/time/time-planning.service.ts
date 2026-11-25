import {
  type CaptureMode,
  type Planning,
  type PlanningDay,
  type PlannedDayInput,
  type Schedule,
  type ScheduleAssignment,
  type ShiftType,
  type TimeSettings,
  plannedMinutes,
  type scheduleAssignmentInputSchema,
  type scheduleInputSchema,
  type shiftTypeInputSchema,
  toMinutes,
  type updateScheduleSchema,
  type updateShiftTypeSchema,
  type updateTimeSettingsSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  ConflictError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { accessibleAmong, employeeWhere } from '../employee/index.js';
import {
  type EmploymentRow,
  addDays,
  audit,
  daysBetween,
  eachDay,
  employedOn,
  employmentSelect,
  isoDay,
  labelsOf,
  loadEmployment,
  noPlanning,
  timeViolation,
  toDay,
  toPerson,
} from './time-common.js';

const PLAN = 'time.planning:manage' as const;
const READ = 'time.attendance:read' as const;
type Slot = { start: string; end: string; breakMinutes: number } | null;
type ScheduleRow = Prisma.TimeScheduleGetPayload<object>;

/** Jour planifié, avec le mode de saisie et la tolérance de l'horaire en vigueur */
export interface EffectiveDay {
  day: PlanningDay;
  captureMode: CaptureMode;
  toleranceMinutes: number;
  schedule: ScheduleRow | null;
}

const toSchedule = (s: ScheduleRow): Schedule => {
  const days = s.days as unknown as Slot[];
  return {
    id: s.id,
    code: s.code,
    labels: labelsOf(s.labels),
    captureMode: s.captureMode,
    toleranceMinutes: s.toleranceMinutes,
    days,
    weeklyMinutes: days.reduce((a, d) => a + (d ? plannedMinutes({ kind: 'WORK', ...d }) : 0), 0),
    overtimeThresholdMinutes: s.overtimeThresholdMinutes,
    isActive: s.isActive,
  };
};
const toShift = (s: Prisma.TimeShiftTypeGetPayload<object>): ShiftType => ({
  id: s.id,
  code: s.code,
  labels: labelsOf(s.labels),
  start: s.startTime,
  end: s.endTime,
  breakMinutes: s.breakMinutes,
  isActive: s.isActive,
});
const conflict = (e: unknown, message: string): never => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
    throw new ConflictError(message);
  throw e;
};

/**
 * Horaires, postes types, attributions et planning d'équipe (ADR-071). Le planning d'un jour
 * est l'ajustement saisi pour ce jour, sinon l'horaire attribué au contrat à cette date,
 * sinon l'horaire par défaut du client ; aucun planning hors de la période du contrat.
 */
@Injectable()
export class TimePlanningService {
  constructor(private readonly db: TenantDatabase) {}

  // ---- Paramètres -------------------------------------------------------------------------
  async readSettings(tx: TenantTransaction): Promise<TimeSettings> {
    // Aussi hors requête authentifiée (traitement quotidien, réception des connecteurs)
    const tenantId = RequestContext.get()?.tenantId ?? currentTenantActor().tenantId;
    const row = await tx.timeSettings.findUnique({ where: { tenantId } });
    return {
      webClocking: row?.webClocking ?? false,
      allowedNetworks: row?.allowedNetworks ?? [],
      defaultScheduleId: row?.defaultScheduleId ?? null,
    };
  }

  settings(): Promise<TimeSettings> {
    return this.db.run((tx) => this.readSettings(tx));
  }

  updateSettings(input: z.output<typeof updateTimeSettingsSchema>): Promise<TimeSettings> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      if (input.defaultScheduleId) await this.loadSchedule(tx, input.defaultScheduleId, true);
      const data = {
        ...(input.webClocking !== undefined && { webClocking: input.webClocking }),
        ...(input.allowedNetworks && { allowedNetworks: input.allowedNetworks }),
        ...(input.defaultScheduleId !== undefined && {
          defaultScheduleId: input.defaultScheduleId,
        }),
        updatedBy: actor.userId,
      };
      await tx.timeSettings.upsert({
        where: { tenantId: actor.tenantId },
        create: { tenantId: actor.tenantId, allowedNetworks: [], ...data },
        update: data,
      });
      await audit(
        tx,
        'time.settings_updated',
        { type: 'time_settings', id: actor.tenantId },
        input,
      );
      return this.readSettings(tx);
    });
  }

  // ---- Horaires et postes types -------------------------------------------------------------
  private async loadSchedule(tx: TenantTransaction, id: string, active = false) {
    const s = await tx.timeSchedule.findUnique({ where: { id } });
    if (!s) throw new ResourceNotFoundError('Unknown schedule.');
    if (active && !s.isActive)
      throw timeViolation('SCHEDULE_INACTIVE', 'This schedule is inactive.');
    return s;
  }

  schedules(): Promise<Schedule[]> {
    return this.db.run(async (tx) =>
      (await tx.timeSchedule.findMany({ orderBy: { code: 'asc' } })).map(toSchedule),
    );
  }

  createSchedule(input: z.output<typeof scheduleInputSchema>): Promise<Schedule> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const s = await tx.timeSchedule
        .create({
          data: {
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            captureMode: input.captureMode,
            toleranceMinutes: input.toleranceMinutes,
            days: input.days as Prisma.InputJsonValue,
            isActive: input.isActive,
            overtimeThresholdMinutes: input.overtimeThresholdMinutes ?? null,
            createdBy: actor.userId,
          },
        })
        .catch((e: unknown) => conflict(e, 'A schedule with this code already exists.'));
      await audit(
        tx,
        'time.schedule_created',
        { type: 'time_schedule', id: s.id },
        { code: s.code },
      );
      return toSchedule(s);
    });
  }

  /** Modifier un horaire change le planning dérivé à venir comme passé non ajusté */
  updateSchedule(id: string, input: z.output<typeof updateScheduleSchema>): Promise<Schedule> {
    return this.db.run(async (tx) => {
      await this.loadSchedule(tx, id);
      const s = await tx.timeSchedule.update({
        where: { id },
        data: {
          ...(input.labels && { labels: input.labels }),
          ...(input.captureMode && { captureMode: input.captureMode }),
          ...(input.toleranceMinutes !== undefined && { toleranceMinutes: input.toleranceMinutes }),
          ...(input.days && { days: input.days as Prisma.InputJsonValue }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
          ...(input.overtimeThresholdMinutes !== undefined && {
            overtimeThresholdMinutes: input.overtimeThresholdMinutes,
          }),
        },
      });
      await audit(tx, 'time.schedule_updated', { type: 'time_schedule', id }, input);
      return toSchedule(s);
    });
  }

  shiftTypes(): Promise<ShiftType[]> {
    return this.db.run(async (tx) =>
      (await tx.timeShiftType.findMany({ orderBy: { startTime: 'asc' } })).map(toShift),
    );
  }

  createShiftType(input: z.output<typeof shiftTypeInputSchema>): Promise<ShiftType> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      if (toMinutes(input.end) - toMinutes(input.start) <= input.breakMinutes)
        throw timeViolation('SCHEDULE_INVALID', 'The break exceeds the shift.', 400);
      const s = await tx.timeShiftType
        .create({
          data: {
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            startTime: input.start,
            endTime: input.end,
            breakMinutes: input.breakMinutes,
            isActive: input.isActive,
          },
        })
        .catch((e: unknown) => conflict(e, 'A shift type with this code already exists.'));
      await audit(
        tx,
        'time.shift_type_created',
        { type: 'time_shift_type', id: s.id },
        { code: s.code },
      );
      return toShift(s);
    });
  }

  updateShiftType(id: string, input: z.output<typeof updateShiftTypeSchema>): Promise<ShiftType> {
    return this.db.run(async (tx) => {
      if (!(await tx.timeShiftType.findUnique({ where: { id }, select: { id: true } })))
        throw new ResourceNotFoundError();
      const s = await tx.timeShiftType.update({ where: { id }, data: input });
      await audit(tx, 'time.shift_type_updated', { type: 'time_shift_type', id }, input);
      return toShift(s);
    });
  }

  // ---- Attributions ---------------------------------------------------------------------------
  private async assertPlanner(tx: TenantTransaction, e: EmploymentRow) {
    if (e.employee.userId === currentTenantActor().userId)
      throw timeViolation('OWN_RECORD', 'Your own planning is managed by someone else.', 403);
    if (!(await accessibleAmong(tx, PLAN, [e.employee.id])).has(e.employee.id))
      throw new ForbiddenError();
  }

  assignments(employmentId: string): Promise<ScheduleAssignment[]> {
    return this.db.run(async (tx) => {
      const e = await loadEmployment(tx, employmentId);
      const self = e.employee.userId === currentTenantActor().userId;
      const allowed =
        self ||
        (await accessibleAmong(tx, PLAN, [e.employee.id])).has(e.employee.id) ||
        (await accessibleAmong(tx, READ, [e.employee.id])).has(e.employee.id);
      if (!allowed) throw new ResourceNotFoundError();
      const rows = await tx.timeScheduleAssignment.findMany({
        where: { employmentId },
        include: { schedule: { select: { id: true, code: true, labels: true } } },
        orderBy: { validFrom: 'desc' },
      });
      return rows.map((a) => ({
        id: a.id,
        person: toPerson(e),
        schedule: { id: a.schedule.id, code: a.schedule.code, labels: labelsOf(a.schedule.labels) },
        validFrom: isoDay(a.validFrom),
        validTo: a.validTo ? isoDay(a.validTo) : null,
      }));
    });
  }

  /** Nouvelle attribution : clôt la précédente ; jamais avant une attribution existante */
  assign(input: z.output<typeof scheduleAssignmentInputSchema>): Promise<ScheduleAssignment[]> {
    const actor = currentTenantActor();
    return this.db
      .run(async (tx) => {
        const e = await loadEmployment(tx, input.employmentId);
        await this.assertPlanner(tx, e);
        await this.loadSchedule(tx, input.scheduleId, true);
        const later = await tx.timeScheduleAssignment.findFirst({
          where: { employmentId: e.id, validFrom: { gte: toDay(input.validFrom) } },
        });
        if (later)
          throw timeViolation(
            'ASSIGNMENT_OVERLAP',
            `A schedule already starts on ${isoDay(later.validFrom)}.`,
            409,
          );
        await tx.timeScheduleAssignment.updateMany({
          where: { employmentId: e.id, validTo: null },
          data: { validTo: toDay(input.validFrom) },
        });
        const a = await tx.timeScheduleAssignment.create({
          data: {
            tenantId: actor.tenantId,
            employmentId: e.id,
            scheduleId: input.scheduleId,
            validFrom: toDay(input.validFrom),
            createdBy: actor.userId,
          },
        });
        await audit(
          tx,
          'time.schedule_assigned',
          { type: 'time_schedule_assignment', id: a.id },
          input,
        );
      })
      .then(() => this.assignments(input.employmentId));
  }

  // ---- Planning effectif ----------------------------------------------------------------------
  /** Planning effectif de chaque jour, pour des contrats (sans contrôle de droits) */
  async effective(
    tx: TenantTransaction,
    employments: EmploymentRow[],
    from: string,
    to: string,
  ): Promise<Map<string, Map<string, EffectiveDay>>> {
    const ids = employments.map((e) => e.id);
    const [settings, assignments, manual, leaves] = await Promise.all([
      this.readSettings(tx),
      tx.timeScheduleAssignment.findMany({
        where: {
          employmentId: { in: ids },
          validFrom: { lte: toDay(to) },
          OR: [{ validTo: null }, { validTo: { gt: toDay(from) } }],
        },
        include: { schedule: true },
      }),
      tx.timePlannedDay.findMany({
        where: { employmentId: { in: ids }, date: { gte: toDay(from), lte: toDay(to) } },
        include: { shiftType: { select: { id: true, code: true, labels: true } } },
      }),
      tx.leaveRequestDay.findMany({
        where: {
          date: { gte: toDay(from), lte: toDay(to) },
          request: { employmentId: { in: ids }, status: 'APPROVED' },
        },
        select: { date: true, quantity: true, request: { select: { employmentId: true } } },
      }),
    ]);
    const fallback = settings.defaultScheduleId
      ? await tx.timeSchedule.findUnique({ where: { id: settings.defaultScheduleId } })
      : null;
    const out = new Map<string, Map<string, EffectiveDay>>();
    for (const e of employments) {
      const days = new Map<string, EffectiveDay>();
      for (const date of eachDay(from, to)) {
        const leave = Math.min(
          1,
          leaves
            .filter((l) => l.request.employmentId === e.id && isoDay(l.date) === date)
            .reduce((a, l) => a + Number(l.quantity), 0),
        );
        if (!employedOn(e, date)) {
          days.set(date, {
            day: noPlanning(date),
            captureMode: 'PUNCH',
            toleranceMinutes: 0,
            schedule: null,
          });
          continue;
        }
        const assigned = assignments.find(
          (a) =>
            a.employmentId === e.id &&
            isoDay(a.validFrom) <= date &&
            (!a.validTo || isoDay(a.validTo) > date),
        )?.schedule;
        const schedule = assigned ?? fallback ?? null;
        const meta = {
          captureMode: schedule?.captureMode ?? ('PUNCH' as const),
          toleranceMinutes: schedule?.toleranceMinutes ?? 5,
          schedule,
        };
        const m = manual.find((x) => x.employmentId === e.id && isoDay(x.date) === date);
        let day: PlanningDay;
        if (m) {
          const slot =
            m.kind === 'WORK'
              ? { start: m.startTime!, end: m.endTime!, breakMinutes: m.breakMinutes }
              : null;
          day = {
            date,
            kind: m.kind,
            start: slot?.start ?? null,
            end: slot?.end ?? null,
            breakMinutes: slot?.breakMinutes ?? 0,
            minutes: slot ? plannedMinutes({ kind: 'WORK', ...slot }) : 0,
            source: 'MANUAL',
            shiftType: m.shiftType
              ? { id: m.shiftType.id, code: m.shiftType.code, labels: labelsOf(m.shiftType.labels) }
              : null,
            note: m.note,
            leave,
          };
        } else if (schedule) {
          const weekday = (toDay(date).getUTCDay() + 6) % 7;
          const slot = (schedule.days as unknown as Slot[])[weekday] ?? null;
          day = {
            date,
            kind: slot ? 'WORK' : 'REST',
            start: slot?.start ?? null,
            end: slot?.end ?? null,
            breakMinutes: slot?.breakMinutes ?? 0,
            minutes: slot ? plannedMinutes({ kind: 'WORK', ...slot }) : 0,
            source: 'SCHEDULE',
            shiftType: null,
            note: null,
            leave,
          };
        } else day = { ...noPlanning(date), leave };
        days.set(date, { day, ...meta });
      }
      out.set(e.id, days);
    }
    return out;
  }

  private checkRange(from: string, to: string, max = 31) {
    if (to < from || daysBetween(from, to) >= max)
      throw timeViolation('RANGE_TOO_LONG', `At most ${max} days.`, 400);
  }

  /** Planning d'équipe : personnes de mon périmètre (planification ou lecture des présences) */
  planning(q: { from: string; to: string; companyId?: string | undefined }): Promise<Planning> {
    const actor = currentTenantActor();
    this.checkRange(q.from, q.to);
    return this.db.run(async (tx) => {
      const clauses = [];
      for (const p of [PLAN, READ] as const) {
        if (!actor.capabilities.has(p)) continue;
        const w = await employeeWhere(tx, p);
        if (w) clauses.push(w);
      }
      if (!clauses.length) return { from: q.from, to: q.to, people: [] };
      // Un périmètre « tout le client » ({}) ne restreint rien (OR [{}] ne filtre pas comme attendu)
      const unrestricted = clauses.some((c) => Object.keys(c).length === 0);
      const employments = await tx.employment.findMany({
        where: {
          ...(!unrestricted && { employee: { OR: clauses } }),
          hireDate: { lte: toDay(q.to) },
          OR: [{ terminationDate: null }, { terminationDate: { gt: toDay(q.from) } }],
          ...(q.companyId && { companyId: q.companyId }),
        },
        select: employmentSelect(),
        take: 300,
      });
      return this.toPlanning(tx, employments, q.from, q.to);
    });
  }

  myPlanning(q: { from: string; to: string }): Promise<Planning> {
    const actor = currentTenantActor();
    this.checkRange(q.from, q.to);
    return this.db.run(async (tx) => {
      const employments = await tx.employment.findMany({
        where: { employee: { userId: actor.userId } },
        select: employmentSelect(),
      });
      return this.toPlanning(tx, employments, q.from, q.to);
    });
  }

  private async toPlanning(
    tx: TenantTransaction,
    employments: EmploymentRow[],
    from: string,
    to: string,
  ): Promise<Planning> {
    const actor = currentTenantActor();
    const plans = await this.effective(tx, employments, from, to);
    const editable = await accessibleAmong(
      tx,
      PLAN,
      employments.map((e) => e.employee.id),
    );
    const people = employments
      .map((e) => {
        const days = [...plans.get(e.id)!.values()];
        const current = days.find((d) => d.schedule)?.schedule ?? null;
        return {
          person: toPerson(e),
          schedule: current
            ? {
                id: current.id,
                code: current.code,
                labels: labelsOf(current.labels),
                captureMode: current.captureMode,
              }
            : null,
          days: days.map((d) => d.day),
          canEdit: editable.has(e.employee.id) && e.employee.userId !== actor.userId,
        };
      })
      .sort((a, b) => a.person.displayName.localeCompare(b.person.displayName));
    return { from, to, people };
  }

  /** Ajustement d'un jour (poste type, plage horaire ou repos) */
  async setDay(
    employmentId: string,
    input: PlannedDayInput,
    after?: (tx: TenantTransaction, e: EmploymentRow, date: string) => Promise<void>,
  ): Promise<PlanningDay> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const e = await loadEmployment(tx, employmentId);
      await this.assertPlanner(tx, e);
      if (!employedOn(e, input.date))
        throw timeViolation('EMPLOYMENT_INACTIVE', 'Not employed on this day.');
      let slot: { start: string; end: string; breakMinutes: number } | null = null;
      if (input.kind === 'WORK') {
        if (input.shiftTypeId) {
          const s = await tx.timeShiftType.findUnique({ where: { id: input.shiftTypeId } });
          if (!s || !s.isActive) throw new ResourceNotFoundError('Unknown shift type.');
          slot = { start: s.startTime, end: s.endTime, breakMinutes: s.breakMinutes };
        } else slot = { start: input.start!, end: input.end!, breakMinutes: input.breakMinutes };
        if (toMinutes(slot.end) - toMinutes(slot.start) <= slot.breakMinutes)
          throw timeViolation('SCHEDULE_INVALID', 'The break exceeds the shift.', 400);
      }
      const data = {
        kind: input.kind,
        shiftTypeId: input.kind === 'WORK' ? input.shiftTypeId : null,
        startTime: slot?.start ?? null,
        endTime: slot?.end ?? null,
        breakMinutes: slot?.breakMinutes ?? 0,
        note: input.note,
        updatedBy: actor.userId,
      };
      await tx.timePlannedDay.upsert({
        where: { employmentId_date: { employmentId, date: toDay(input.date) } },
        create: { tenantId: actor.tenantId, employmentId, date: toDay(input.date), ...data },
        update: data,
      });
      await audit(tx, 'time.planning_changed', { type: 'employment', id: employmentId }, input);
      if (after) await after(tx, e, input.date);
      return (await this.effective(tx, [e], input.date, input.date)).get(e.id)!.get(input.date)!
        .day;
    });
  }

  /** Retour à l'horaire pour ce jour */
  async resetDay(
    employmentId: string,
    date: string,
    after?: (tx: TenantTransaction, e: EmploymentRow, date: string) => Promise<void>,
  ): Promise<PlanningDay> {
    return this.db.run(async (tx) => {
      const e = await loadEmployment(tx, employmentId);
      await this.assertPlanner(tx, e);
      await tx.timePlannedDay.deleteMany({ where: { employmentId, date: toDay(date) } });
      await audit(tx, 'time.planning_reset', { type: 'employment', id: employmentId }, { date });
      if (after) await after(tx, e, date);
      return (await this.effective(tx, [e], date, date)).get(e.id)!.get(date)!.day;
    });
  }

  /** Semaine : du lundi au dimanche */
  static week(monday: string) {
    return { from: monday, to: addDays(monday, 6) };
  }
}
