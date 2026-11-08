import type {
  HolidayCalendar,
  LeaveType,
  WorkSchedule,
  createHolidayCalendarSchema,
  createHolidaySchema,
  createLeaveTypeSchema,
  createWorkScheduleSchema,
  establishmentLeaveSettingsSchema,
  updateHolidayCalendarSchema,
  updateLeaveTypeSchema,
  updateWorkScheduleSchema,
} from '@ghr/contracts';
import { type LeavePolicyState, leavePolicyIssues } from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ConflictError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { violation } from '../employee/index.js';

const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;
const iso = (d: Date) => d.toISOString().slice(0, 10);

const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));

export const toLeaveType = (t: Prisma.LeaveTypeGetPayload<object>): LeaveType => ({
  id: t.id,
  code: t.code,
  labels: labelsOf(t.labels),
  category: t.category,
  countMethod: t.countMethod,
  isPaid: t.isPaid,
  tracksBalance: t.tracksBalance,
  allowNegative: t.allowNegative,
  allowHalfDays: t.allowHalfDays,
  countryCode: t.countryCode,
  isActive: t.isActive,
  accrualMethod: t.accrualMethod,
  annualEntitlement: num(t.annualEntitlement),
  accrualFrom: t.accrualFrom ? iso(t.accrualFrom) : null,
  seniority:
    t.seniorityStepYears !== null && t.seniorityStepDays !== null && t.seniorityMaxDays !== null
      ? {
          stepYears: t.seniorityStepYears,
          stepDays: Number(t.seniorityStepDays),
          maxDays: Number(t.seniorityMaxDays),
        }
      : null,
  carryOverMaxDays: Number(t.carryOverMaxDays),
  carryOverExpiryMonths: t.carryOverExpiryMonths,
  requiresDocument: t.requiresDocument,
  documentTypeId: t.documentTypeId,
});

type PolicyInput = Partial<
  Pick<
    z.infer<typeof createLeaveTypeSchema>,
    | 'accrualMethod'
    | 'annualEntitlement'
    | 'accrualFrom'
    | 'seniority'
    | 'carryOverMaxDays'
    | 'carryOverExpiryMonths'
    | 'requiresDocument'
    | 'documentTypeId'
  >
>;

/** Champs de règle (API) → colonnes ; seuls les champs fournis sont écrits */
function policyColumns(p: PolicyInput) {
  return {
    ...(p.accrualMethod !== undefined && { accrualMethod: p.accrualMethod }),
    ...(p.annualEntitlement !== undefined && { annualEntitlement: p.annualEntitlement }),
    ...(p.accrualFrom !== undefined && {
      accrualFrom: p.accrualFrom ? new Date(`${p.accrualFrom}T00:00:00.000Z`) : null,
    }),
    ...(p.seniority !== undefined && {
      seniorityStepYears: p.seniority?.stepYears ?? null,
      seniorityStepDays: p.seniority?.stepDays ?? null,
      seniorityMaxDays: p.seniority?.maxDays ?? null,
    }),
    ...(p.carryOverMaxDays !== undefined && { carryOverMaxDays: p.carryOverMaxDays }),
    ...(p.carryOverExpiryMonths !== undefined && {
      carryOverExpiryMonths: p.carryOverExpiryMonths,
    }),
    ...(p.requiresDocument !== undefined && { requiresDocument: p.requiresDocument }),
    ...(p.documentTypeId !== undefined && { documentTypeId: p.documentTypeId }),
  };
}

/** Règle complète cohérente et type de justificatif existant (avant toute écriture) */
async function assertPolicy(tx: TenantTransaction, state: LeavePolicyState) {
  const issues = leavePolicyIssues(state);
  if (issues.length > 0) {
    throw violation(
      'LEAVE_POLICY_INVALID',
      issues.map((i) => `${i.path}: ${i.message}`).join('; '),
    );
  }
  if (state.documentTypeId) {
    const type = await tx.documentType.findUnique({ where: { id: state.documentTypeId } });
    if (!type || !type.isActive) {
      throw violation('LEAVE_POLICY_INVALID', 'documentTypeId: unknown or inactive document type');
    }
  }
}

const toSchedule = (s: Prisma.WorkScheduleGetPayload<object>): WorkSchedule => ({
  id: s.id,
  code: s.code,
  labels: labelsOf(s.labels),
  days: s.dayHalves.map((h) => h / 2),
  isDefault: s.isDefault,
  isActive: s.isActive,
});

const toCalendar = (
  c: Prisma.HolidayCalendarGetPayload<{ include: { holidays: true } }>,
): HolidayCalendar => ({
  id: c.id,
  code: c.code,
  labels: labelsOf(c.labels),
  countryCode: c.countryCode,
  isDefault: c.isDefault,
  isActive: c.isActive,
  holidays: c.holidays
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .map((h) => ({ id: h.id, date: iso(h.date), labels: labelsOf(h.labels), halfDay: h.halfDay })),
});

const conflictOnDuplicate = async <T>(run: () => Promise<T>, message: string): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError(message);
    }
    throw error;
  }
};

/**
 * Référentiels des congés (ADR-057) : types, horaires de travail, calendriers de jours fériés
 * et réglages par établissement. Un seul horaire par défaut (tenant) et un seul calendrier par
 * défaut par pays : la désignation d'un nouveau défaut retire l'ancien dans la même transaction.
 */
@Injectable()
export class LeaveSettingsService {
  constructor(private readonly db: TenantDatabase) {}

  private audit(
    tx: TenantTransaction,
    action: string,
    entityType: string,
    entityId: string,
    after: unknown,
  ) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'leave',
      action,
      entityType,
      entityId,
      after,
    });
  }

  // ---- Types de congé ---------------------------------------------------------
  leaveTypes(): Promise<LeaveType[]> {
    return this.db.run(async (tx) =>
      (await tx.leaveType.findMany({ orderBy: [{ isActive: 'desc' }, { code: 'asc' }] })).map(
        toLeaveType,
      ),
    );
  }

  createLeaveType(input: z.infer<typeof createLeaveTypeSchema>): Promise<LeaveType> {
    const actor = currentTenantActor();
    const {
      accrualMethod,
      annualEntitlement,
      accrualFrom,
      seniority,
      carryOverMaxDays,
      carryOverExpiryMonths,
      requiresDocument,
      documentTypeId,
      ...base
    } = input;
    const policy = {
      accrualMethod,
      annualEntitlement,
      accrualFrom,
      seniority,
      carryOverMaxDays,
      carryOverExpiryMonths,
      requiresDocument,
      documentTypeId,
    };
    return this.db.run(async (tx) => {
      await assertPolicy(tx, input);
      return conflictOnDuplicate(async () => {
        const row = await tx.leaveType.create({
          data: {
            ...base,
            ...policyColumns(policy),
            tenantId: actor.tenantId,
            createdBy: actor.userId,
          },
        });
        await this.audit(tx, 'leave_type.created', 'leave_type', row.id, input);
        return toLeaveType(row);
      }, 'A leave type with this code already exists.');
    });
  }

  updateLeaveType(id: string, input: z.infer<typeof updateLeaveTypeSchema>): Promise<LeaveType> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const before = await tx.leaveType.findUnique({ where: { id } });
      if (!before) throw new ResourceNotFoundError();
      const {
        accrualMethod,
        annualEntitlement,
        accrualFrom,
        seniority,
        carryOverMaxDays,
        carryOverExpiryMonths,
        requiresDocument,
        documentTypeId,
        ...base
      } = input;
      const policy: PolicyInput = Object.fromEntries(
        Object.entries({
          accrualMethod,
          annualEntitlement,
          accrualFrom,
          seniority,
          carryOverMaxDays,
          carryOverExpiryMonths,
          requiresDocument,
          documentTypeId,
        }).filter(([, v]) => v !== undefined),
      );
      // Cohérence vérifiée sur l'état COMPLET après modification
      await assertPolicy(tx, { ...toLeaveType(before), ...policy });
      const row = await tx.leaveType.update({
        where: { id },
        data: { ...base, ...policyColumns(policy), updatedBy: actor.userId },
      });
      await this.audit(tx, 'leave_type.updated', 'leave_type', id, {
        before: toLeaveType(before),
        changes: input,
      });
      return toLeaveType(row);
    });
  }

  // ---- Horaires de travail ------------------------------------------------------
  workSchedules(): Promise<WorkSchedule[]> {
    return this.db.run(async (tx) =>
      (await tx.workSchedule.findMany({ orderBy: [{ isDefault: 'desc' }, { code: 'asc' }] })).map(
        toSchedule,
      ),
    );
  }

  createWorkSchedule(input: z.infer<typeof createWorkScheduleSchema>): Promise<WorkSchedule> {
    const actor = currentTenantActor();
    return this.db.run((tx) =>
      conflictOnDuplicate(async () => {
        if (input.isDefault) await tx.workSchedule.updateMany({ data: { isDefault: false } });
        const row = await tx.workSchedule.create({
          data: {
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            dayHalves: input.days.map((d) => d * 2),
            isDefault: input.isDefault,
            createdBy: actor.userId,
          },
        });
        await this.audit(tx, 'work_schedule.created', 'work_schedule', row.id, input);
        return toSchedule(row);
      }, 'A work schedule with this code already exists.'),
    );
  }

  updateWorkSchedule(
    id: string,
    input: z.infer<typeof updateWorkScheduleSchema>,
  ): Promise<WorkSchedule> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      if (!(await tx.workSchedule.findUnique({ where: { id }, select: { id: true } }))) {
        throw new ResourceNotFoundError();
      }
      if (input.isDefault) {
        await tx.workSchedule.updateMany({
          where: { id: { not: id } },
          data: { isDefault: false },
        });
      }
      const row = await tx.workSchedule.update({
        where: { id },
        data: {
          ...(input.labels ? { labels: input.labels } : {}),
          ...(input.days ? { dayHalves: input.days.map((d) => d * 2) } : {}),
          ...(input.isDefault ? { isDefault: true } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          updatedBy: actor.userId,
        },
      });
      await this.audit(tx, 'work_schedule.updated', 'work_schedule', id, input);
      return toSchedule(row);
    });
  }

  // ---- Calendriers de jours fériés ---------------------------------------------
  calendars(): Promise<HolidayCalendar[]> {
    return this.db.run(async (tx) =>
      (
        await tx.holidayCalendar.findMany({
          orderBy: [{ countryCode: 'asc' }, { code: 'asc' }],
          include: { holidays: true },
        })
      ).map(toCalendar),
    );
  }

  private async calendar(tx: TenantTransaction, id: string) {
    const row = await tx.holidayCalendar.findUnique({ where: { id }, include: { holidays: true } });
    if (!row) throw new ResourceNotFoundError();
    return row;
  }

  createCalendar(input: z.infer<typeof createHolidayCalendarSchema>): Promise<HolidayCalendar> {
    const actor = currentTenantActor();
    return this.db.run((tx) =>
      conflictOnDuplicate(async () => {
        if (input.isDefault) {
          await tx.holidayCalendar.updateMany({
            where: { countryCode: input.countryCode },
            data: { isDefault: false },
          });
        }
        const row = await tx.holidayCalendar.create({
          data: { ...input, tenantId: actor.tenantId, createdBy: actor.userId },
          include: { holidays: true },
        });
        await this.audit(tx, 'holiday_calendar.created', 'holiday_calendar', row.id, input);
        return toCalendar(row);
      }, 'A calendar with this code already exists.'),
    );
  }

  updateCalendar(
    id: string,
    input: z.infer<typeof updateHolidayCalendarSchema>,
  ): Promise<HolidayCalendar> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const current = await this.calendar(tx, id);
      if (input.isDefault) {
        await tx.holidayCalendar.updateMany({
          where: { countryCode: current.countryCode, id: { not: id } },
          data: { isDefault: false },
        });
      }
      await tx.holidayCalendar.update({
        where: { id },
        data: { ...input, updatedBy: actor.userId },
      });
      await this.audit(tx, 'holiday_calendar.updated', 'holiday_calendar', id, input);
      return toCalendar(await this.calendar(tx, id));
    });
  }

  addHoliday(
    calendarId: string,
    input: z.infer<typeof createHolidaySchema>,
  ): Promise<HolidayCalendar> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await this.calendar(tx, calendarId);
      await conflictOnDuplicate(
        () =>
          tx.holiday.create({
            data: {
              tenantId: actor.tenantId,
              calendarId,
              date: new Date(`${input.date}T00:00:00.000Z`),
              labels: input.labels,
              halfDay: input.halfDay,
              createdBy: actor.userId,
            },
          }),
        'This date is already a holiday in the calendar.',
      );
      await this.audit(tx, 'holiday.added', 'holiday_calendar', calendarId, input);
      return toCalendar(await this.calendar(tx, calendarId));
    });
  }

  removeHoliday(calendarId: string, holidayId: string): Promise<HolidayCalendar> {
    return this.db.run(async (tx) => {
      const holiday = await tx.holiday.findUnique({ where: { id: holidayId } });
      if (!holiday || holiday.calendarId !== calendarId) throw new ResourceNotFoundError();
      await tx.holiday.delete({ where: { id: holidayId } });
      await this.audit(tx, 'holiday.removed', 'holiday_calendar', calendarId, {
        date: iso(holiday.date),
      });
      return toCalendar(await this.calendar(tx, calendarId));
    });
  }

  // ---- Réglages des établissements ---------------------------------------------
  establishments() {
    return this.db.run(async (tx) =>
      (
        await tx.establishment.findMany({
          orderBy: [{ companyId: 'asc' }, { code: 'asc' }],
          select: {
            id: true,
            companyId: true,
            code: true,
            name: true,
            workScheduleId: true,
            holidayCalendarId: true,
          },
        })
      ).map((e) => ({
        establishmentId: e.id,
        companyId: e.companyId,
        code: e.code,
        name: e.name,
        workScheduleId: e.workScheduleId,
        holidayCalendarId: e.holidayCalendarId,
      })),
    );
  }

  setEstablishment(id: string, input: z.infer<typeof establishmentLeaveSettingsSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      if (!(await tx.establishment.findUnique({ where: { id }, select: { id: true } }))) {
        throw new ResourceNotFoundError();
      }
      const row = await tx.establishment.update({
        where: { id },
        data: { ...input, updatedBy: actor.userId },
      });
      await this.audit(tx, 'establishment.leave_settings', 'establishment', id, input);
      return {
        establishmentId: row.id,
        companyId: row.companyId,
        code: row.code,
        name: row.name,
        workScheduleId: row.workScheduleId,
        holidayCalendarId: row.holidayCalendarId,
      };
    });
  }
}
