import {
  type BalanceAdjustment,
  ErrorCode,
  type LeaveBalance,
  type LeaveCalendar,
  type LeavePreview,
  type LeaveRequestDto,
  type LeaveRequestInput,
  type MyLeave,
  type leaveCalendarQuerySchema,
  type leaveRequestsQuerySchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { type CursorPage, toCursorPage } from '../../core/http/pagination.js';
import { accessibleAmong, employeeWhere, utcToday, violation } from '../employee/index.js';
import {
  type CompletionStatus,
  type SubjectHandler,
  WorkflowService,
  WorkflowSubjectRegistry,
} from '../workflow/index.js';
import { type DayContext, computeLeaveDays, slots, weekdayIndex } from './leave-days.js';

const READ = 'leave.request:read' as const;
const CREATE = 'leave.request:create' as const;
const MANAGE = 'leave.request:manage' as const;
/** Sans horaire paramétré : du lundi au vendredi, journées complètes */
const FALLBACK_SCHEDULE = [2, 2, 2, 2, 2, 0, 0];

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const num = (d: Prisma.Decimal | number) => Number(d);
const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;
const yearPeriod = (date: string) => {
  const year = Number(date.slice(0, 4));
  return { year, start: toDate(`${year}-01-01`), end: toDate(`${year + 1}-01-01`) };
};

const SOD = (message: string) => new DomainError(ErrorCode.SOD_VIOLATION, 403, message);

/** Nom affiché à date (version d'identité en vigueur ou prochaine) */
const namesAt = (day: Date) => ({
  where: { OR: [{ validTo: null }, { validTo: { gt: day } }] },
  orderBy: { validFrom: 'asc' as const },
  take: 1,
  select: { firstName: true, lastName: true, preferredName: true },
});
type NameRow = { firstName: string; lastName: string; preferredName: string | null };
const displayName = (p: NameRow | undefined) =>
  p ? `${p.preferredName ?? p.firstName} ${p.lastName}` : '—';

const requestInclude = (day: Date) =>
  ({
    leaveType: { select: { id: true, code: true, labels: true, category: true } },
    employment: {
      select: {
        id: true,
        employeeNumber: true,
        employee: { select: { id: true, userId: true, personalInfo: namesAt(day) } },
      },
    },
  }) satisfies Prisma.LeaveRequestInclude;
type RequestRow = Prisma.LeaveRequestGetPayload<{ include: ReturnType<typeof requestInclude> }>;

/**
 * Demandes d'absence et soldes (T5-10, ADR-057).
 * - Durée calculée par le SERVEUR (horaire de l'établissement, jours fériés du calendrier).
 * - Dépôt contrôlé : type actif, période dans l'emploi, demi-journées, chevauchement (aussi
 *   garanti par la base), solde disponible = solde − demandes en attente.
 * - Circuit « Demande de congé » (validateurs : manager N+1…) ; sans circuit actif, seule la
 *   SAISIE RH directe est possible (gestionnaire du dossier, jamais pour soi-même).
 * - Solde débité à l'approbation (écriture TAKEN), restitué à l'annulation (CANCELLED).
 */
@Injectable()
export class LeaveRequestsService implements SubjectHandler, OnModuleInit {
  readonly type = 'LEAVE_REQUEST' as const;

  constructor(
    private readonly db: TenantDatabase,
    private readonly workflows: WorkflowService,
    private readonly registry: WorkflowSubjectRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  private audit(tx: TenantTransaction, action: string, employeeId: string, after: unknown) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'leave',
      action,
      entityType: 'employee',
      entityId: employeeId,
      after,
    });
  }

  // -------------------------------------------------------------------------
  // Calendrier de travail d'un emploi (horaire + jours fériés) sur une période
  // -------------------------------------------------------------------------
  private async dayContext(
    tx: TenantTransaction,
    employment: { id: string; company: { countryCode: string } },
    from: string,
    to: string,
  ): Promise<(date: string) => DayContext> {
    const [assignments, defaultSchedule] = await Promise.all([
      tx.employeeAssignment.findMany({
        where: {
          employmentId: employment.id,
          validFrom: { lte: toDate(to) },
          OR: [{ validTo: null }, { validTo: { gt: toDate(from) } }],
        },
        select: {
          validFrom: true,
          validTo: true,
          establishment: {
            select: { countryCode: true, holidayCalendarId: true, workSchedule: true },
          },
        },
      }),
      tx.workSchedule.findFirst({ where: { isDefault: true, isActive: true } }),
    ]);
    const countries = new Set([
      employment.company.countryCode,
      ...assignments.flatMap((a) => (a.establishment ? [a.establishment.countryCode] : [])),
    ]);
    const defaultCalendars = await tx.holidayCalendar.findMany({
      where: { isDefault: true, isActive: true, countryCode: { in: [...countries] } },
      select: { id: true, countryCode: true },
    });
    const calendarFor = (country: string, own: string | null | undefined) =>
      own ?? defaultCalendars.find((c) => c.countryCode === country)?.id ?? null;
    const calendarIds = new Set<string>();
    for (const a of assignments) {
      const id = calendarFor(
        a.establishment?.countryCode ?? employment.company.countryCode,
        a.establishment?.holidayCalendarId,
      );
      if (id) calendarIds.add(id);
    }
    const companyCalendar = calendarFor(employment.company.countryCode, null);
    if (companyCalendar) calendarIds.add(companyCalendar);
    const holidays = await tx.holiday.findMany({
      where: { calendarId: { in: [...calendarIds] }, date: { gte: toDate(from), lte: toDate(to) } },
      select: { calendarId: true, date: true, halfDay: true },
    });
    const holidayAt = new Map(holidays.map((h) => [`${h.calendarId}:${iso(h.date)}`, h.halfDay]));
    return (date) => {
      const day = toDate(date);
      const a = assignments.find((x) => x.validFrom <= day && (!x.validTo || x.validTo > day));
      const est = a?.establishment;
      const schedule =
        est?.workSchedule && est.workSchedule.isActive
          ? est.workSchedule.dayHalves
          : (defaultSchedule?.dayHalves ?? FALLBACK_SCHEDULE);
      const calendar = est ? calendarFor(est.countryCode, est.holidayCalendarId) : companyCalendar;
      const half = calendar ? holidayAt.get(`${calendar}:${date}`) : undefined;
      return {
        halves: schedule[weekdayIndex(date)] ?? 0,
        holiday: half === undefined ? null : half ? 'AFTERNOON' : 'FULL',
      };
    };
  }

  // -------------------------------------------------------------------------
  // Contrôles communs (aperçu et dépôt)
  // -------------------------------------------------------------------------
  private async employment(tx: TenantTransaction, employmentId: string) {
    const employment = await tx.employment.findUnique({
      where: { id: employmentId },
      include: {
        company: { select: { code: true, countryCode: true } },
        employee: { select: { id: true, userId: true } },
      },
    });
    if (!employment) throw new ResourceNotFoundError();
    return employment;
  }

  /** Droits de l'acteur sur le dossier : gestion, demande ; refus explicite sinon */
  private async rights(tx: TenantTransaction, employeeId: string, userId: string | null) {
    const actor = currentTenantActor();
    const [manage, create] = await Promise.all([
      accessibleAmong(tx, MANAGE, [employeeId]),
      accessibleAmong(tx, CREATE, [employeeId]),
    ]);
    const rights = {
      manage: manage.has(employeeId),
      create: create.has(employeeId),
      self: userId === actor.userId,
    };
    if (!rights.manage && !rights.create) {
      if ((await accessibleAmong(tx, READ, [employeeId])).size) {
        throw new ForbiddenError('You cannot request leave for this employee.');
      }
      throw new ResourceNotFoundError();
    }
    return rights;
  }

  /** Solde et quantités en attente d'une période (types décomptés) */
  private async balanceSummary(
    tx: TenantTransaction,
    employmentId: string,
    leaveTypeId: string,
    periodStart: Date,
    excludeRequestId?: string,
  ) {
    const balance = await tx.leaveBalance.findUnique({
      where: {
        tenantId_employmentId_leaveTypeId_periodStart: {
          tenantId: currentTenantActor().tenantId,
          employmentId,
          leaveTypeId,
          periodStart,
        },
      },
    });
    const pending = balance
      ? await tx.leaveRequest.aggregate({
          where: {
            balanceId: balance.id,
            status: 'PENDING_APPROVAL',
            ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
          },
          _sum: { quantity: true },
        })
      : null;
    const value = balance ? num(balance.balance) : 0;
    const waiting = pending?._sum.quantity ? num(pending._sum.quantity) : 0;
    return { row: balance, balance: value, pending: waiting, available: value - waiting };
  }

  private async evaluate(tx: TenantTransaction, input: LeaveRequestInput) {
    const employment = await this.employment(tx, input.employmentId);
    const type = await tx.leaveType.findUnique({ where: { id: input.leaveTypeId } });
    if (!type || !type.isActive)
      throw violation('LEAVE_TYPE_INACTIVE', 'Unknown or inactive leave type.');
    if (!type.allowHalfDays && (input.startAfternoon || input.endMorning)) {
      throw violation('HALF_DAY_INVALID', 'This leave type is taken in full days.');
    }
    if (
      toDate(input.startDate) < employment.hireDate ||
      (employment.terminationDate && toDate(input.endDate) >= employment.terminationDate)
    ) {
      throw violation('OUTSIDE_EMPLOYMENT', 'The leave falls outside the employment period.');
    }
    const context = await this.dayContext(tx, employment, input.startDate, input.endDate);
    const computed = computeLeaveDays({ ...input, countMethod: type.countMethod }, context);
    if (computed.quantity === 0)
      throw violation('NO_WORKING_DAY', 'The period contains no working day.');
    let balance = null;
    if (type.tracksBalance) {
      const period = yearPeriod(input.startDate);
      if (yearPeriod(input.endDate).year !== period.year) {
        throw violation(
          'REQUEST_CROSSES_PERIOD',
          'Split the request at the end of the leave year.',
        );
      }
      balance = {
        period,
        ...(await this.balanceSummary(tx, employment.id, type.id, period.start)),
      };
    }
    return { employment, type, computed, balance };
  }

  private assertBalance(
    type: { allowNegative: boolean },
    balance: { available: number } | null,
    quantity: number,
  ) {
    if (balance && !type.allowNegative && quantity > balance.available) {
      throw violation(
        'INSUFFICIENT_BALANCE',
        `Insufficient balance: ${balance.available} day(s) available.`,
      );
    }
  }

  private async assertNoOverlap(
    tx: TenantTransaction,
    employmentId: string,
    s: { startSlot: number; endSlot: number },
  ) {
    const overlap = await tx.leaveRequest.count({
      where: {
        employmentId,
        status: { in: ['PENDING_APPROVAL', 'APPROVED'] },
        startSlot: { lt: s.endSlot },
        endSlot: { gt: s.startSlot },
      },
    });
    if (overlap)
      throw violation('LEAVE_OVERLAP', 'Another absence already covers part of this period.');
  }

  async preview(input: LeaveRequestInput): Promise<LeavePreview> {
    return this.db.run(async (tx) => {
      const employment = await this.employment(tx, input.employmentId);
      await this.rights(tx, employment.employeeId, employment.employee.userId);
      const { computed, balance } = await this.evaluate(tx, input);
      return {
        quantity: computed.quantity,
        days: computed.days,
        balance: balance
          ? {
              balance: balance.balance,
              pending: balance.pending,
              available: balance.available,
              afterRequest: balance.available - computed.quantity,
            }
          : null,
      };
    });
  }

  /** Solde d'une période (créé vide au besoin) */
  private async ensureBalance(
    tx: TenantTransaction,
    employmentId: string,
    leaveTypeId: string,
    period: { start: Date; end: Date },
  ) {
    const tenantId = currentTenantActor().tenantId;
    await tx.$executeRaw`
      INSERT INTO leave_balances (id, tenant_id, employment_id, leave_type_id, period_start, period_end)
      VALUES (${uuidv7()}::uuid, ${tenantId}::uuid, ${employmentId}::uuid, ${leaveTypeId}::uuid,
              ${period.start}::date, ${period.end}::date)
      ON CONFLICT DO NOTHING`;
    return tx.leaveBalance.findUniqueOrThrow({
      where: {
        tenantId_employmentId_leaveTypeId_periodStart: {
          tenantId,
          employmentId,
          leaveTypeId,
          periodStart: period.start,
        },
      },
    });
  }

  private ledger(
    tx: TenantTransaction,
    entry: {
      balanceId: string;
      entryType: 'TAKEN' | 'CANCELLED' | 'ACCRUAL' | 'CARRY_OVER' | 'ADJUSTMENT';
      quantity: number;
      effectiveDate: Date;
      leaveRequestId?: string;
      comment?: string;
    },
  ) {
    const actor = currentTenantActor();
    return tx.leaveLedgerEntry.create({
      data: {
        tenantId: actor.tenantId,
        balanceId: entry.balanceId,
        entryType: entry.entryType,
        quantity: entry.quantity,
        effectiveDate: entry.effectiveDate,
        leaveRequestId: entry.leaveRequestId ?? null,
        comment: entry.comment ?? null,
        createdBy: actor.userId,
      },
      select: { id: true },
    });
  }

  async create(input: LeaveRequestInput): Promise<LeaveRequestDto> {
    const actor = currentTenantActor();
    const id = await this.db.run(async (tx) => {
      const employment = await this.employment(tx, input.employmentId);
      const rights = await this.rights(tx, employment.employeeId, employment.employee.userId);
      const { type, computed, balance } = await this.evaluate(tx, input);
      // Saisie RH directe : gestionnaire du dossier, jamais pour sa propre absence
      const direct = rights.manage && !rights.self;
      const definition = direct
        ? null
        : await this.workflows.activeDefinitionFor(tx, 'LEAVE_REQUEST');
      if (!direct && !definition) {
        throw violation(
          'LEAVE_APPROVAL_REQUIRED',
          'No approval workflow is active for leave requests: ask your HR department.',
        );
      }
      // Même règle de solde pour une demande et pour une saisie RH
      this.assertBalance(type, balance, computed.quantity);
      const s = slots(input);
      await this.assertNoOverlap(tx, employment.id, s);
      const balanceRow = balance
        ? await this.ensureBalance(tx, employment.id, type.id, balance.period)
        : null;
      const requestId = uuidv7();
      const instanceId = definition ? uuidv7() : null;
      try {
        await tx.leaveRequest.create({
          data: {
            id: requestId,
            tenantId: actor.tenantId,
            employmentId: employment.id,
            leaveTypeId: type.id,
            balanceId: balanceRow?.id ?? null,
            startDate: toDate(input.startDate),
            startAfternoon: input.startAfternoon,
            endDate: toDate(input.endDate),
            endMorning: input.endMorning,
            ...s,
            quantity: computed.quantity,
            status: direct ? 'APPROVED' : 'PENDING_APPROVAL',
            reason: input.reason ?? null,
            directEntry: direct,
            workflowInstanceId: instanceId,
            requestedBy: actor.userId,
            decidedAt: direct ? new Date() : null,
          },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.message.includes('ex_leave_requests_no_overlap')
        ) {
          throw violation('LEAVE_OVERLAP', 'Another absence already covers part of this period.');
        }
        throw error;
      }
      await tx.leaveRequestDay.createMany({
        data: computed.days
          .filter((d) => d.quantity > 0)
          .map((d) => ({
            tenantId: actor.tenantId,
            requestId,
            date: toDate(d.date),
            quantity: d.quantity,
          })),
      });
      if (direct && balanceRow) {
        await this.ledger(tx, {
          balanceId: balanceRow.id,
          entryType: 'TAKEN',
          quantity: -computed.quantity,
          effectiveDate: toDate(input.startDate),
          leaveRequestId: requestId,
        });
      }
      if (definition) {
        const notice = Math.round(
          (toDate(input.startDate).getTime() - utcToday().getTime()) / 86_400_000,
        );
        await this.workflows.start(tx, {
          ...definition,
          instanceId: instanceId!,
          subjectType: 'LEAVE_REQUEST',
          subjectId: requestId,
          initiatorUserId: actor.userId,
          context: {
            days: computed.quantity,
            leaveTypeCode: type.code,
            category: type.category,
            isPaid: type.isPaid,
            noticeDays: notice,
            companyCode: employment.company.code,
          },
          // Ni le demandeur, ni la personne absente ne valident
          excludedUserIds: [
            actor.userId,
            ...(employment.employee.userId ? [employment.employee.userId] : []),
          ],
        });
      }
      await this.audit(tx, direct ? 'leave.recorded' : 'leave.requested', employment.employeeId, {
        requestId,
        type: type.code,
        startDate: input.startDate,
        endDate: input.endDate,
        quantity: computed.quantity,
      });
      return requestId;
    });
    return this.get(id);
  }

  // -------------------------------------------------------------------------
  // Retrait, annulation
  // -------------------------------------------------------------------------
  private async request(tx: TenantTransaction, id: string) {
    const request = await tx.leaveRequest.findUnique({
      where: { id },
      include: {
        leaveType: true,
        employment: { select: { employeeId: true, employee: { select: { userId: true } } } },
      },
    });
    if (!request) throw new ResourceNotFoundError();
    return request;
  }

  /** Retrait d'une demande en attente : demandeur, absent, ou gestionnaire du dossier */
  async withdraw(id: string): Promise<LeaveRequestDto> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const r = await this.request(tx, id);
      const employeeId = r.employment.employeeId;
      const involved =
        r.requestedBy === actor.userId || r.employment.employee.userId === actor.userId;
      if (!involved && !(await accessibleAmong(tx, MANAGE, [employeeId])).has(employeeId)) {
        throw new ResourceNotFoundError();
      }
      if (r.status !== 'PENDING_APPROVAL' || !r.workflowInstanceId) {
        throw violation('LEAVE_NOT_CANCELLABLE', 'Only a pending request can be withdrawn.');
      }
      await this.workflows.cancel(tx, r.workflowInstanceId);
      await this.audit(tx, 'leave.withdrawn', employeeId, {
        requestId: id,
        type: r.leaveType.code,
        quantity: Number(r.quantity),
      });
    });
    return this.get(id);
  }

  /** Annulation d'une absence approuvée (RH) : le solde est restitué */
  async cancel(id: string, comment?: string): Promise<LeaveRequestDto> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const r = await this.request(tx, id);
      const employeeId = r.employment.employeeId;
      if (!(await accessibleAmong(tx, MANAGE, [employeeId])).has(employeeId)) {
        if ((await accessibleAmong(tx, READ, [employeeId])).has(employeeId))
          throw new ForbiddenError();
        throw new ResourceNotFoundError();
      }
      if (r.employment.employee.userId === actor.userId) {
        throw SOD('You cannot cancel your own approved leave.');
      }
      if (r.status !== 'APPROVED') {
        throw violation('LEAVE_NOT_CANCELLABLE', 'Only an approved absence can be cancelled.');
      }
      await tx.leaveRequest.update({
        where: { id },
        data: { status: 'CANCELLED', decidedAt: new Date() },
      });
      if (r.balanceId) {
        await this.ledger(tx, {
          balanceId: r.balanceId,
          entryType: 'CANCELLED',
          quantity: num(r.quantity),
          effectiveDate: r.startDate,
          leaveRequestId: id,
          ...(comment ? { comment } : {}),
        });
      }
      await this.audit(tx, 'leave.cancelled', employeeId, {
        requestId: id,
        comment: comment ?? null,
      });
    });
    return this.get(id);
  }

  // -------------------------------------------------------------------------
  // Lecture
  // -------------------------------------------------------------------------
  private async toDtos(tx: TenantTransaction, rows: RequestRow[]): Promise<LeaveRequestDto[]> {
    const actor = currentTenantActor();
    const employeeIds = [...new Set(rows.map((r) => r.employment.employee.id))];
    const manageable = await accessibleAmong(tx, MANAGE, employeeIds);
    const requesters = await tx.user.findMany({
      where: { id: { in: rows.flatMap((r) => (r.requestedBy ? [r.requestedBy] : [])) } },
      select: { id: true, displayName: true },
    });
    const names = new Map(requesters.map((u) => [u.id, u.displayName]));
    return rows.map((r) => {
      const self = r.employment.employee.userId === actor.userId;
      const manages = manageable.has(r.employment.employee.id);
      return {
        id: r.id,
        employee: {
          employmentId: r.employment.id,
          employeeId: r.employment.employee.id,
          displayName: displayName(r.employment.employee.personalInfo[0]),
          employeeNumber: r.employment.employeeNumber,
        },
        type: {
          id: r.leaveType.id,
          code: r.leaveType.code,
          labels: labelsOf(r.leaveType.labels),
          category: r.leaveType.category,
        },
        startDate: iso(r.startDate),
        startAfternoon: r.startAfternoon,
        endDate: iso(r.endDate),
        endMorning: r.endMorning,
        quantity: num(r.quantity),
        status: r.status,
        reason: r.reason,
        requestedBy: r.requestedBy ? (names.get(r.requestedBy) ?? null) : null,
        directEntry: r.directEntry,
        workflowInstanceId: r.workflowInstanceId,
        createdAt: r.createdAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        can: {
          withdraw:
            r.status === 'PENDING_APPROVAL' && (self || r.requestedBy === actor.userId || manages),
          cancel: r.status === 'APPROVED' && manages && !self,
        },
      };
    });
  }

  /** Demande visible : la sienne, ou un dossier du périmètre de lecture des congés */
  async get(id: string): Promise<LeaveRequestDto> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await tx.leaveRequest.findUnique({
        where: { id },
        include: requestInclude(utcToday()),
      });
      if (!row) throw new ResourceNotFoundError();
      const employeeId = row.employment.employee.id;
      const visible =
        row.employment.employee.userId === actor.userId ||
        row.requestedBy === actor.userId ||
        (await accessibleAmong(tx, READ, [employeeId])).has(employeeId);
      if (!visible) throw new ResourceNotFoundError();
      return (await this.toDtos(tx, [row]))[0]!;
    });
  }

  async list(
    query: z.infer<typeof leaveRequestsQuerySchema>,
  ): Promise<CursorPage<LeaveRequestDto>> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      let employee: Prisma.EmployeeWhereInput;
      if (query.view === 'mine') {
        employee = { userId: actor.userId };
      } else {
        const scope = await employeeWhere(tx, READ);
        if (!scope) return { data: [], page: { limit: query.limit, nextCursor: null } };
        employee = { AND: [scope, { OR: [{ userId: null }, { userId: { not: actor.userId } }] }] };
      }
      const rows = await tx.leaveRequest.findMany({
        where: {
          employment: {
            employee: { AND: [employee, ...(query.employeeId ? [{ id: query.employeeId }] : [])] },
          },
          ...(query.status ? { status: query.status } : {}),
        },
        orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        include: requestInclude(utcToday()),
      });
      const page = toCursorPage(rows, query.limit, (r) => r);
      return { data: await this.toDtos(tx, page.data), page: page.page };
    });
  }

  // -------------------------------------------------------------------------
  // Soldes
  // -------------------------------------------------------------------------
  private async balancesOf(
    tx: TenantTransaction,
    employmentIds: string[],
  ): Promise<LeaveBalance[]> {
    const since = toDate(`${utcToday().getUTCFullYear() - 1}-01-01`);
    const rows = await tx.leaveBalance.findMany({
      where: { employmentId: { in: employmentIds }, periodEnd: { gt: since } },
      orderBy: [{ periodStart: 'desc' }],
      include: {
        leaveType: { select: { id: true, code: true, labels: true } },
        entries: { orderBy: [{ createdAt: 'asc' }] },
      },
    });
    const authors = await tx.user.findMany({
      where: {
        id: {
          in: rows.flatMap((r) => r.entries.flatMap((e) => (e.createdBy ? [e.createdBy] : []))),
        },
      },
      select: { id: true, displayName: true },
    });
    const names = new Map(authors.map((u) => [u.id, u.displayName]));
    const pending = await tx.leaveRequest.groupBy({
      by: ['balanceId'],
      where: { balanceId: { in: rows.map((r) => r.id) }, status: 'PENDING_APPROVAL' },
      _sum: { quantity: true },
    });
    const pendingOf = new Map(
      pending.map((p) => [p.balanceId, p._sum.quantity ? num(p._sum.quantity) : 0]),
    );
    return rows.map((b) => {
      const waiting = pendingOf.get(b.id) ?? 0;
      return {
        id: b.id,
        employmentId: b.employmentId,
        type: { id: b.leaveType.id, code: b.leaveType.code, labels: labelsOf(b.leaveType.labels) },
        periodStart: iso(b.periodStart),
        periodEnd: iso(b.periodEnd),
        balance: num(b.balance),
        pending: waiting,
        available: num(b.balance) - waiting,
        entries: b.entries.map((e) => ({
          id: e.id,
          entryType: e.entryType,
          quantity: num(e.quantity),
          effectiveDate: iso(e.effectiveDate),
          comment: e.comment,
          leaveRequestId: e.leaveRequestId,
          createdBy: e.createdBy ? (names.get(e.createdBy) ?? null) : null,
          createdAt: e.createdAt.toISOString(),
        })),
      };
    });
  }

  /** Portail « Mes congés » : dossier lié à mon compte, emplois, soldes */
  async me(): Promise<MyLeave> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employee = await tx.employee.findFirst({
        where: { userId: actor.userId },
        select: {
          id: true,
          personalInfo: namesAt(utcToday()),
          employments: {
            where: { OR: [{ terminationDate: null }, { terminationDate: { gt: utcToday() } }] },
            orderBy: [{ isPrimary: 'desc' }, { hireDate: 'desc' }],
            select: {
              id: true,
              employeeNumber: true,
              company: { select: { code: true, legalName: true } },
            },
          },
        },
      });
      if (!employee) return { employee: null, employments: [], balances: [] };
      return {
        employee: { id: employee.id, displayName: displayName(employee.personalInfo[0]) },
        employments: employee.employments.map((e) => ({
          id: e.id,
          companyCode: e.company.code,
          companyName: e.company.legalName,
          employeeNumber: e.employeeNumber,
        })),
        balances: await this.balancesOf(
          tx,
          employee.employments.map((e) => e.id),
        ),
      };
    });
  }

  /** Soldes d'un collaborateur (périmètre de lecture des congés) */
  async balances(employeeId: string): Promise<LeaveBalance[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const employee = await tx.employee.findUnique({
        where: { id: employeeId },
        select: { userId: true, employments: { select: { id: true } } },
      });
      if (!employee) throw new ResourceNotFoundError();
      const own = employee.userId === actor.userId;
      if (!own && !(await accessibleAmong(tx, READ, [employeeId])).has(employeeId)) {
        throw new ResourceNotFoundError();
      }
      return this.balancesOf(
        tx,
        employee.employments.map((e) => e.id),
      );
    });
  }

  /** Écriture manuelle (acquisition, report, ajustement) : gestionnaire, jamais sur soi */
  async adjust(input: BalanceAdjustment): Promise<LeaveBalance[]> {
    const actor = currentTenantActor();
    const employeeId = await this.db.run(async (tx) => {
      const employment = await this.employment(tx, input.employmentId);
      if (
        !(await accessibleAmong(tx, MANAGE, [employment.employeeId])).has(employment.employeeId)
      ) {
        if ((await accessibleAmong(tx, READ, [employment.employeeId])).size)
          throw new ForbiddenError();
        throw new ResourceNotFoundError();
      }
      if (employment.employee.userId === actor.userId)
        throw SOD('You cannot adjust your own leave balance.');
      const type = await tx.leaveType.findUnique({ where: { id: input.leaveTypeId } });
      if (!type) throw new ResourceNotFoundError('Unknown leave type.');
      if (!type.tracksBalance) {
        throw violation('BALANCE_NOT_TRACKED', 'This leave type is not counted against a balance.');
      }
      const balance = await this.ensureBalance(tx, employment.id, type.id, {
        start: toDate(`${input.year}-01-01`),
        end: toDate(`${input.year + 1}-01-01`),
      });
      await this.ledger(tx, {
        balanceId: balance.id,
        entryType: input.entryType,
        quantity: input.quantity,
        effectiveDate: toDate(input.effectiveDate),
        comment: input.comment,
      });
      await this.audit(tx, 'leave.balance_adjusted', employment.employeeId, {
        type: type.code,
        year: input.year,
        entryType: input.entryType,
        quantity: input.quantity,
        comment: input.comment,
      });
      return employment.employeeId;
    });
    return this.balances(employeeId);
  }

  // -------------------------------------------------------------------------
  // Calendrier d'équipe
  // -------------------------------------------------------------------------
  async calendar(query: z.infer<typeof leaveCalendarQuerySchema>): Promise<LeaveCalendar> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const scope = await employeeWhere(tx, READ);
      const own: Prisma.EmployeeWhereInput = { userId: actor.userId };
      const today = utcToday();
      const unitFilter: Prisma.EmployeeWhereInput | null = query.orgUnitId
        ? {
            employments: {
              some: {
                assignments: {
                  some: {
                    validFrom: { lte: today },
                    OR: [{ validTo: null }, { validTo: { gt: today } }],
                    orgUnit: { ancestors: { some: { ancestorId: query.orgUnitId } } },
                  },
                },
              },
            },
          }
        : null;
      const employees = await tx.employee.findMany({
        where: {
          AND: [
            // Périmètre « tout l'espace » ({}) : aucun filtre ; sinon périmètre OU soi-même
            !scope ? own : Object.keys(scope).length === 0 ? {} : { OR: [scope, own] },
            ...(unitFilter ? [unitFilter] : []),
          ],
        },
        take: 200,
        select: {
          id: true,
          userId: true,
          personalInfo: namesAt(today),
          employments: {
            where: {
              hireDate: { lte: toDate(query.to) },
              OR: [{ terminationDate: null }, { terminationDate: { gt: toDate(query.from) } }],
            },
            select: { id: true },
          },
        },
      });
      const employmentIds = employees.flatMap((e) => e.employments.map((m) => m.id));
      const requests = await tx.leaveRequest.findMany({
        where: {
          employmentId: { in: employmentIds },
          status: { in: ['PENDING_APPROVAL', 'APPROVED'] },
          startDate: { lte: toDate(query.to) },
          endDate: { gte: toDate(query.from) },
        },
        include: {
          leaveType: { select: { code: true, labels: true } },
          days: {
            where: { date: { gte: toDate(query.from), lte: toDate(query.to) } },
            orderBy: { date: 'asc' },
          },
          employment: { select: { employeeId: true } },
        },
      });
      // Type d'absence visible avec le droit de gestion seulement (discrétion : maladie…)
      const manageable = await accessibleAmong(
        tx,
        MANAGE,
        employees.map((e) => e.id),
      );
      const result = employees
        .flatMap((e) =>
          e.employments.map((m) => ({
            employeeId: e.id,
            employmentId: m.id,
            displayName: displayName(e.personalInfo[0]),
            absences: requests
              .filter((r) => r.employmentId === m.id)
              .map((r) => ({
                requestId: r.id,
                status: r.status as 'PENDING_APPROVAL' | 'APPROVED',
                type:
                  manageable.has(e.id) || e.userId === actor.userId
                    ? { code: r.leaveType.code, labels: labelsOf(r.leaveType.labels) }
                    : null,
                days: r.days.map((d) => ({ date: iso(d.date), quantity: num(d.quantity) })),
              })),
          })),
        )
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
      return { from: query.from, to: query.to, employees: result };
    });
  }

  // -------------------------------------------------------------------------
  // SubjectHandler (workflow)
  // -------------------------------------------------------------------------
  async summarize(tx: TenantTransaction, subjectId: string): Promise<string> {
    const r = await tx.leaveRequest.findUnique({
      where: { id: subjectId },
      include: requestInclude(utcToday()),
    });
    if (!r) return subjectId;
    return `${r.leaveType.code} — ${displayName(r.employment.employee.personalInfo[0])} (${r.employment.employeeNumber}) — ${iso(r.startDate)} → ${iso(r.endDate)} (${num(r.quantity)} j)`;
  }

  async subjectEmployment(tx: TenantTransaction, subjectId: string): Promise<string | null> {
    return (
      (
        await tx.leaveRequest.findUnique({
          where: { id: subjectId },
          select: { employmentId: true },
        })
      )?.employmentId ?? null
    );
  }

  async onCompleted(
    tx: TenantTransaction,
    subjectId: string,
    status: CompletionStatus,
  ): Promise<void> {
    const r = await tx.leaveRequest.findUnique({
      where: { id: subjectId },
      include: { employment: { select: { employeeId: true } } },
    });
    if (!r || r.status !== 'PENDING_APPROVAL') return;
    const next =
      status === 'APPROVED' ? 'APPROVED' : status === 'CANCELLED' ? 'CANCELLED' : 'REJECTED';
    await tx.leaveRequest.update({
      where: { id: r.id },
      data: { status: next, decidedAt: new Date() },
    });
    if (next === 'APPROVED' && r.balanceId) {
      await this.ledger(tx, {
        balanceId: r.balanceId,
        entryType: 'TAKEN',
        quantity: -num(r.quantity),
        effectiveDate: r.startDate,
        leaveRequestId: r.id,
      });
    }
    await this.audit(tx, `leave.${next.toLowerCase()}`, r.employment.employeeId, {
      requestId: r.id,
    });
  }
}
