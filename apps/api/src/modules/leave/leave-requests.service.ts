import {
  type AccrualRun,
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
import { Prisma, type TenantTransaction, runLeaveAccrualsTx } from '@ghr/database';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { NotificationsService } from '../notifications/index.js';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { type CursorPage, toCursorPage } from '../../core/http/pagination.js';
import {
  DocumentsService,
  accessibleAmong,
  employeeWhere,
  utcToday,
  violation,
} from '../employee/index.js';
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
/** Lecture des documents C3 du dossier (justificatifs) */
const READ_RESTRICTED = 'employee.record:read_restricted' as const;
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
    leaveType: {
      select: {
        id: true,
        code: true,
        labels: true,
        category: true,
        requiresDocument: true,
        documentTypeId: true,
      },
    },
    document: { select: { id: true, title: true } },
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
    private readonly documents: DocumentsService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
    // Demande d'annulation d'une absence validée : même objet (la demande), autre circuit
    this.registry.register({
      type: 'LEAVE_CANCELLATION',
      summarize: (tx, id) => this.summarize(tx, id),
      subjectEmployment: (tx, id) => this.subjectEmployment(tx, id),
      onCompleted: (tx, id, status) => this.onCancellationCompleted(tx, id, status),
    });
  }

  /** Absence saisie ou annulée par les RH : la personne absente est prévenue (ADR-066) */
  private async notifyAbsent(
    tx: TenantTransaction,
    eventType: 'leave.recorded' | 'leave.cancelled',
    r: {
      id: string;
      userId: string | null;
      typeLabels: Prisma.JsonValue;
      startDate: Date | string;
      endDate: Date | string;
      quantity: number;
      comment?: string | null;
    },
  ) {
    const actor = currentTenantActor();
    const author = await tx.user.findUnique({
      where: { id: actor.userId },
      select: { displayName: true },
    });
    const day = (d: Date | string) => ({ date: typeof d === 'string' ? d : d.toISOString() });
    await this.notifications.notify(tx, {
      eventType,
      recipients: [r.userId],
      exclude: [actor.userId],
      values: {
        leaveType: { labels: r.typeLabels as Record<string, string> },
        startDate: day(r.startDate),
        endDate: day(r.endDate),
        days: r.quantity,
        actorName: author?.displayName ?? null,
        comment: r.comment ?? null,
      },
      link: '/app/leave',
      entity: { type: 'leave_request', id: r.id },
      dedupKey: `${eventType}:${r.id}`,
    });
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
      if (direct) {
        await this.notifyAbsent(tx, 'leave.recorded', {
          id: requestId,
          userId: employment.employee.userId,
          typeLabels: type.labels,
          startDate: input.startDate,
          endDate: input.endDate,
          quantity: computed.quantity,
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
      // Une demande d'annulation en cours devient sans objet : son circuit est arrêté
      if (r.cancellationInstanceId) await this.workflows.cancel(tx, r.cancellationInstanceId);
      await this.applyCancellation(tx, r, comment ?? null);
      await this.notifyAbsent(tx, 'leave.cancelled', {
        id: r.id,
        userId: r.employment.employee.userId,
        typeLabels: r.leaveType.labels,
        startDate: r.startDate,
        endDate: r.endDate,
        quantity: num(r.quantity),
        comment: comment ?? null,
      });
    });
    return this.get(id);
  }

  /** Annulation effective : statut, restitution au solde (écriture tracée), audit */
  private async applyCancellation(
    tx: TenantTransaction,
    r: {
      id: string;
      balanceId: string | null;
      quantity: Prisma.Decimal;
      startDate: Date;
      employment: { employeeId: string };
    },
    comment: string | null,
  ) {
    await tx.leaveRequest.update({
      where: { id: r.id },
      data: { status: 'CANCELLED', decidedAt: new Date() },
    });
    if (r.balanceId) {
      await this.ledger(tx, {
        balanceId: r.balanceId,
        entryType: 'CANCELLED',
        quantity: num(r.quantity),
        effectiveDate: r.startDate,
        leaveRequestId: r.id,
        ...(comment ? { comment } : {}),
      });
    }
    await this.audit(tx, 'leave.cancelled', r.employment.employeeId, { requestId: r.id, comment });
  }

  /**
   * Demande d'annulation par la personne absente, d'une absence validée qui n'a pas commencé :
   * circuit « Annulation d'une absence validée » (demandeur et absent exclus des validateurs) ;
   * les jours ne sont restitués qu'à l'approbation. Sans circuit actif : les RH annulent.
   */
  async requestCancellation(id: string, reason: string): Promise<LeaveRequestDto> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const r = await this.request(tx, id);
      if (r.employment.employee.userId !== actor.userId) {
        // Pour autrui, les RH annulent directement ; la demande d'autrui n'est pas révélée
        if (await this.visible(tx, r)) {
          throw new ForbiddenError('Only the absent employee can request a cancellation.');
        }
        throw new ResourceNotFoundError();
      }
      if (r.status !== 'APPROVED') {
        throw violation('LEAVE_NOT_CANCELLABLE', 'Only an approved absence can be cancelled.');
      }
      if (r.cancellationInstanceId) {
        throw violation('LEAVE_CANCELLATION_PENDING', 'A cancellation request is already pending.');
      }
      if (r.startDate <= utcToday()) {
        throw violation('LEAVE_ALREADY_STARTED', 'The absence has already started: ask HR.');
      }
      const definition = await this.workflows.activeDefinitionFor(tx, 'LEAVE_CANCELLATION');
      if (!definition) {
        throw violation(
          'CANCELLATION_APPROVAL_REQUIRED',
          'No approval workflow is active for cancellations: ask your HR department.',
        );
      }
      const employment = await this.employment(tx, r.employmentId);
      const instanceId = uuidv7();
      await tx.leaveRequest.update({
        where: { id },
        data: {
          cancellationInstanceId: instanceId,
          cancellationRequestedAt: new Date(),
          cancellationReason: reason,
        },
      });
      await this.workflows.start(tx, {
        ...definition,
        instanceId,
        subjectType: 'LEAVE_CANCELLATION',
        subjectId: id,
        initiatorUserId: actor.userId,
        context: {
          days: num(r.quantity),
          leaveTypeCode: r.leaveType.code,
          category: r.leaveType.category,
          daysBeforeStart: Math.round((r.startDate.getTime() - utcToday().getTime()) / 86_400_000),
          companyCode: employment.company.code,
        },
        excludedUserIds: [actor.userId],
      });
      await this.audit(tx, 'leave.cancellation_requested', r.employment.employeeId, {
        requestId: id,
        reason,
      });
    });
    return this.get(id);
  }

  /** Fin du circuit d'annulation : approuvée ⇒ annulation et restitution ; sinon, levée */
  private async onCancellationCompleted(
    tx: TenantTransaction,
    subjectId: string,
    status: CompletionStatus,
  ): Promise<void> {
    const r = await tx.leaveRequest.findUnique({
      where: { id: subjectId },
      include: { employment: { select: { employeeId: true } } },
    });
    if (!r || !r.cancellationInstanceId) return;
    if (status === 'APPROVED' && r.status === 'APPROVED') {
      await this.applyCancellation(tx, r, r.cancellationReason);
      return;
    }
    // Refus, annulation du circuit, ou absence déjà annulée par les RH : la demande est levée
    await tx.leaveRequest.update({
      where: { id: r.id },
      data: {
        cancellationInstanceId: null,
        cancellationRequestedAt: null,
        cancellationReason: null,
      },
    });
    if (r.status === 'APPROVED') {
      await this.audit(tx, 'leave.cancellation_rejected', r.employment.employeeId, {
        requestId: r.id,
        outcome: status,
      });
    }
  }

  /** Demande visible de l'acteur : la sienne, celle qu'il a saisie, ou son périmètre de lecture */
  private async visible(
    tx: TenantTransaction,
    r: {
      requestedBy: string | null;
      employment: { employeeId: string; employee: { userId: string | null } };
    },
  ) {
    const actor = currentTenantActor();
    return (
      r.employment.employee.userId === actor.userId ||
      r.requestedBy === actor.userId ||
      (await accessibleAmong(tx, READ, [r.employment.employeeId])).has(r.employment.employeeId)
    );
  }

  /**
   * Justificatif d'une absence (ex. certificat médical) : document du dossier, confidentialité
   * C3, déposé par la personne absente, l'auteur de la saisie ou un gestionnaire du dossier ;
   * contrôles de la GED (type réel, antivirus, chiffrement) ; lié à la demande dans la même
   * transaction. Un seul justificatif par demande.
   */
  async attachDocument(
    id: string,
    bytes: Buffer,
    rawName: string | undefined,
  ): Promise<LeaveRequestDto> {
    const actor = currentTenantActor();
    const target = await this.db.run(async (tx) => {
      const r = await this.request(tx, id);
      if (!(await this.visible(tx, r))) throw new ResourceNotFoundError();
      if (!r.leaveType.documentTypeId) {
        throw violation(
          'LEAVE_DOCUMENT_NOT_ALLOWED',
          'This leave type takes no supporting document.',
        );
      }
      return {
        employeeId: r.employment.employeeId,
        documentTypeId: r.leaveType.documentTypeId,
        title: `Justificatif ${r.leaveType.code} — ${iso(r.startDate)} → ${iso(r.endDate)}`,
      };
    });
    await this.documents.fileDocument({
      employeeId: target.employeeId,
      documentTypeId: target.documentTypeId,
      title: target.title,
      confidentiality: 'C3',
      bytes,
      rawName,
      authorize: async (tx) => {
        const r = await this.request(tx, id);
        const involved =
          r.employment.employee.userId === actor.userId || r.requestedBy === actor.userId;
        if (
          !involved &&
          !(await accessibleAmong(tx, MANAGE, [target.employeeId])).has(target.employeeId)
        ) {
          throw new ForbiddenError('You cannot attach a document to this request.');
        }
        if (r.status !== 'PENDING_APPROVAL' && r.status !== 'APPROVED') {
          throw violation('LEAVE_NOT_CANCELLABLE', 'This request is closed.');
        }
        if (r.documentId) throw new ConflictError('A supporting document is already attached.');
      },
      onStored: async (tx, documentId) => {
        // Dépôts simultanés : un seul gagne, l'autre est annulé (fichier supprimé)
        const linked = await tx.leaveRequest.updateMany({
          where: { id, documentId: null },
          data: { documentId },
        });
        if (linked.count === 0)
          throw new ConflictError('A supporting document is already attached.');
        await this.audit(tx, 'leave.document_attached', target.employeeId, {
          requestId: id,
          documentId,
        });
      },
    });
    return this.get(id);
  }

  /** Calcul des droits à la demande (RH) : acquisitions dues, clôture annuelle, expirations */
  async runAccruals(): Promise<AccrualRun> {
    const actor = currentTenantActor();
    return this.db.run(
      async (tx) => {
        const summary = await runLeaveAccrualsTx(tx, actor.tenantId);
        await recordUserAudit(tx, actor.tenantId, {
          module: 'leave',
          action: 'leave.accruals_run',
          entityType: 'tenant',
          entityId: actor.tenantId,
          after: summary,
        });
        return summary;
      },
      { timeoutMs: 120_000 },
    );
  }

  // -------------------------------------------------------------------------
  // Lecture
  // -------------------------------------------------------------------------
  private async toDtos(tx: TenantTransaction, rows: RequestRow[]): Promise<LeaveRequestDto[]> {
    const actor = currentTenantActor();
    const employeeIds = [...new Set(rows.map((r) => r.employment.employee.id))];
    const [manageable, restricted] = await Promise.all([
      accessibleAmong(tx, MANAGE, employeeIds),
      accessibleAmong(tx, READ_RESTRICTED, employeeIds),
    ]);
    const today = utcToday();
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
        documentRequired: r.leaveType.requiresDocument,
        hasDocument: r.documentId !== null,
        document:
          r.document && restricted.has(r.employment.employee.id)
            ? { id: r.document.id, title: r.document.title }
            : null,
        cancellation:
          r.status === 'APPROVED' && r.cancellationRequestedAt
            ? {
                requestedAt: r.cancellationRequestedAt.toISOString(),
                reason: r.cancellationReason,
              }
            : null,
        can: {
          withdraw:
            r.status === 'PENDING_APPROVAL' && (self || r.requestedBy === actor.userId || manages),
          cancel: r.status === 'APPROVED' && manages && !self,
          requestCancellation:
            r.status === 'APPROVED' && self && !r.cancellationInstanceId && r.startDate > today,
          attachDocument:
            r.leaveType.documentTypeId !== null &&
            r.documentId === null &&
            (r.status === 'PENDING_APPROVAL' || r.status === 'APPROVED') &&
            (self || r.requestedBy === actor.userId || manages) &&
            restricted.has(r.employment.employee.id),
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
          automatic: e.accrualPeriod !== null,
          accrualPeriod: e.accrualPeriod ? iso(e.accrualPeriod) : null,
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
