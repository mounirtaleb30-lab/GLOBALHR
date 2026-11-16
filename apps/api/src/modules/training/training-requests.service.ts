import type { TrainingRequest, trainingRequestInputSchema } from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { type CursorPage, cursorArgs, toCursorPage } from '../../core/http/pagination.js';
import { accessibleAmong, employeeWhere } from '../employee/index.js';
import {
  type CompletionStatus,
  type SubjectHandler,
  WorkflowService,
  WorkflowSubjectRegistry,
} from '../workflow/index.js';
import {
  audit,
  companyAllowed,
  displayName,
  labelsOf,
  namesAt,
  num,
  trainingViolation,
  utcToday,
} from './training-common.js';

const CREATE = 'training.request:create' as const;
const READ = 'training.request:read' as const;
const MANAGE = 'training.request:manage' as const;
const SESSIONS = 'training.session:manage' as const;

const include = (today: Date) =>
  ({
    employment: {
      select: {
        id: true,
        companyId: true,
        terminationDate: true,
        company: {
          select: {
            id: true,
            code: true,
            legalName: true,
            tradeName: true,
            currencyCode: true,
            countryCode: true,
          },
        },
        employee: { select: { id: true, userId: true, personalInfo: namesAt(today) } },
      },
    },
    course: { select: { title: true, durationHours: true } },
    reason: true,
  }) as const;
type Row = Prisma.TrainingRequestGetPayload<{ include: ReturnType<typeof include> }>;

/**
 * Demandes de formation (ADR-067) : par la personne elle-même, son manager ou les RH, avec un
 * motif obligatoire (précision exigée selon le motif). Circuit « Demande de formation » ; sans
 * circuit actif, seule la saisie RH directe est possible (jamais pour soi-même). Une demande
 * approuvée entre au plan de l'année et attend une inscription à une session.
 */
@Injectable()
export class TrainingRequestsService implements SubjectHandler, OnModuleInit {
  readonly type = 'TRAINING_REQUEST' as const;

  constructor(
    private readonly db: TenantDatabase,
    private readonly workflows: WorkflowService,
    private readonly registry: WorkflowSubjectRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  private async rights(tx: TenantTransaction, employeeId: string, userId: string | null) {
    const actor = currentTenantActor();
    const create = (await accessibleAmong(tx, CREATE, [employeeId])).has(employeeId);
    const manage = (await accessibleAmong(tx, MANAGE, [employeeId])).has(employeeId);
    const self = userId === actor.userId;
    if (!create && !manage) {
      if ((await accessibleAmong(tx, READ, [employeeId])).has(employeeId))
        throw new ForbiddenError('You cannot request a training for this employee.');
      throw new ResourceNotFoundError();
    }
    return { create, manage, self };
  }

  async create(input: z.output<typeof trainingRequestInputSchema>): Promise<TrainingRequest> {
    const actor = currentTenantActor();
    const id = await this.db.run(async (tx) => {
      const employment = await tx.employment.findUnique({
        where: { id: input.employmentId },
        include: { company: true, employee: { select: { id: true, userId: true } } },
      });
      if (!employment) throw new ResourceNotFoundError();
      const rights = await this.rights(tx, employment.employeeId, employment.employee.userId);
      if (employment.terminationDate && employment.terminationDate < utcToday()) {
        throw trainingViolation('EMPLOYMENT_INACTIVE', 'This employment has ended.');
      }
      const reason = await tx.trainingReason.findUnique({ where: { id: input.reasonId } });
      if (!reason || !reason.isActive) throw new ResourceNotFoundError('Unknown reason.');
      if (reason.requiresDetails && !input.reasonDetails) {
        throw trainingViolation(
          'REASON_DETAILS_REQUIRED',
          'This reason requires a written explanation.',
          400,
        );
      }
      const course = input.courseId
        ? await tx.trainingCourse.findUnique({ where: { id: input.courseId } })
        : null;
      if (input.courseId && (!course || !course.isActive)) {
        throw trainingViolation('COURSE_INACTIVE', 'This course is not available.');
      }
      const title = course?.title ?? input.title;
      if (!title)
        throw trainingViolation('COURSE_OR_TITLE_REQUIRED', 'Choose a course or a title.', 400);
      const currency = employment.company.currencyCode;
      const estimatedCost =
        input.estimatedCost ??
        (course?.indicativeCost && course.currencyCode === currency
          ? Number(course.indicativeCost)
          : null);
      // Saisie RH directe : gestionnaire des demandes, jamais pour sa propre formation
      const direct = rights.manage && !rights.self;
      const origin = rights.self ? 'EMPLOYEE' : direct ? 'HR' : 'MANAGER';
      const definition = direct
        ? null
        : await this.workflows.activeDefinitionFor(tx, 'TRAINING_REQUEST');
      if (!direct && !definition) {
        throw trainingViolation(
          'APPROVAL_REQUIRED',
          'No approval workflow is active for training requests: ask your HR department.',
        );
      }
      const requestId = uuidv7();
      const instanceId = definition ? uuidv7() : null;
      const now = new Date();
      await tx.trainingRequest.create({
        data: {
          id: requestId,
          tenantId: actor.tenantId,
          employmentId: employment.id,
          courseId: course?.id ?? null,
          title,
          reasonId: reason.id,
          reasonDetails: input.reasonDetails,
          desiredPeriod: input.desiredPeriod,
          estimatedCost,
          currencyCode: currency,
          origin,
          status: direct ? 'APPROVED' : 'PENDING_APPROVAL',
          directEntry: direct,
          workflowInstanceId: instanceId,
          planYear: direct ? now.getUTCFullYear() : null,
          requestedBy: actor.userId,
          decidedAt: direct ? now : null,
        },
      });
      if (definition) {
        await this.workflows.start(tx, {
          ...definition,
          instanceId: instanceId!,
          subjectType: 'TRAINING_REQUEST',
          subjectId: requestId,
          initiatorUserId: actor.userId,
          context: {
            estimatedCost: estimatedCost ?? 0,
            durationHours: course ? Number(course.durationHours) : 0,
            reasonCode: reason.code,
            origin,
            inCatalog: !!course,
            companyCode: employment.company.code,
          },
          // Ni le demandeur, ni la personne concernée ne valident
          excludedUserIds: [
            actor.userId,
            ...(employment.employee.userId ? [employment.employee.userId] : []),
          ],
        });
      }
      await audit(
        tx,
        direct ? 'training.request_recorded' : 'training.requested',
        { type: 'employee', id: employment.employeeId },
        { requestId, title, origin, reason: reason.code, estimatedCost },
      );
      return requestId;
    });
    return this.get(id);
  }

  /**
   * Demande issue d'un plan de développement (entretien terminé, ADR-068) : déposée au nom de
   * l'évaluateur (origine « manager ») et soumise au circuit actif ; sans circuit actif, rien
   * n'est créé (`NO_WORKFLOW`) — jamais d'approbation implicite.
   */
  async requestFromDevelopmentPlan(
    tx: TenantTransaction,
    input: {
      employmentId: string;
      courseId: string | null;
      title: string;
      reasonId: string;
      requestedBy: string;
    },
  ): Promise<{ id: string } | 'NO_WORKFLOW'> {
    const actor = currentTenantActor();
    const definition = await this.workflows.activeDefinitionFor(tx, 'TRAINING_REQUEST');
    if (!definition) return 'NO_WORKFLOW';
    const employment = await tx.employment.findUniqueOrThrow({
      where: { id: input.employmentId },
      include: { company: true, employee: { select: { id: true, userId: true } } },
    });
    const reason = await tx.trainingReason.findUniqueOrThrow({ where: { id: input.reasonId } });
    const course = input.courseId
      ? await tx.trainingCourse.findUnique({ where: { id: input.courseId } })
      : null;
    const currency = employment.company.currencyCode;
    const estimatedCost =
      course?.indicativeCost && course.currencyCode === currency
        ? Number(course.indicativeCost)
        : null;
    const id = uuidv7();
    const instanceId = uuidv7();
    await tx.trainingRequest.create({
      data: {
        id,
        tenantId: actor.tenantId,
        employmentId: employment.id,
        courseId: course?.id ?? null,
        title: course?.title ?? input.title,
        reasonId: reason.id,
        reasonDetails: null,
        estimatedCost,
        currencyCode: currency,
        origin: 'MANAGER',
        status: 'PENDING_APPROVAL',
        workflowInstanceId: instanceId,
        requestedBy: input.requestedBy,
      },
    });
    await this.workflows.start(tx, {
      ...definition,
      instanceId,
      subjectType: 'TRAINING_REQUEST',
      subjectId: id,
      initiatorUserId: input.requestedBy,
      context: {
        estimatedCost: estimatedCost ?? 0,
        durationHours: course ? Number(course.durationHours) : 0,
        reasonCode: reason.code,
        origin: 'MANAGER',
        inCatalog: !!course,
        companyCode: employment.company.code,
      },
      excludedUserIds: [
        input.requestedBy,
        ...(employment.employee.userId ? [employment.employee.userId] : []),
      ],
    });
    await audit(
      tx,
      'training.requested',
      { type: 'employee', id: employment.employeeId },
      {
        requestId: id,
        origin: 'DEVELOPMENT_PLAN',
      },
    );
    return { id };
  }

  private async load(tx: TenantTransaction, id: string) {
    const row = await tx.trainingRequest.findUnique({
      where: { id },
      include: include(utcToday()),
    });
    if (!row) throw new ResourceNotFoundError();
    return row;
  }

  /** Visible : demandeur, personne concernée, ou lecture des demandes sur la personne */
  private async visible(tx: TenantTransaction, r: Row) {
    const actor = currentTenantActor();
    if (r.requestedBy === actor.userId || r.employment.employee.userId === actor.userId)
      return true;
    const id = r.employment.employee.id;
    return (
      (await accessibleAmong(tx, READ, [id])).has(id) ||
      (await accessibleAmong(tx, MANAGE, [id])).has(id)
    );
  }

  private async toDtos(tx: TenantTransaction, rows: Row[]): Promise<TrainingRequest[]> {
    const actor = currentTenantActor();
    const employeeIds = [...new Set(rows.map((r) => r.employment.employee.id))];
    const manage = await accessibleAmong(tx, MANAGE, employeeIds);
    const users = new Map(
      (
        await tx.user.findMany({
          where: { id: { in: [...new Set(rows.map((r) => r.requestedBy))] } },
          select: { id: true, displayName: true },
        })
      ).map((u) => [u.id, u.displayName]),
    );
    return rows.map((r) => {
      const company = r.employment.company;
      const self = r.employment.employee.userId === actor.userId;
      return {
        id: r.id,
        employmentId: r.employmentId,
        employeeId: r.employment.employee.id,
        employeeName: displayName(r.employment.employee.personalInfo[0]),
        companyId: company.id,
        companyName: company.tradeName ?? company.legalName,
        courseId: r.courseId,
        courseTitle: r.course?.title ?? null,
        title: r.title,
        reasonId: r.reasonId,
        reasonLabels: labelsOf(r.reason.labels),
        reasonDetails: r.reasonDetails,
        desiredPeriod: r.desiredPeriod,
        estimatedCost: num(r.estimatedCost),
        currencyCode: r.currencyCode,
        origin: r.origin,
        status: r.status,
        directEntry: r.directEntry,
        requestedBy: users.get(r.requestedBy) ?? null,
        requestedAt: r.requestedAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        planYear: r.planYear,
        workflowInstanceId: r.workflowInstanceId,
        can: {
          withdraw: r.status === 'PENDING_APPROVAL' && (r.requestedBy === actor.userId || self),
          enroll: r.status === 'APPROVED' && companyAllowed(SESSIONS, company),
          cancel: r.status === 'APPROVED' && manage.has(r.employment.employee.id) && !self,
        },
      };
    });
  }

  async get(id: string): Promise<TrainingRequest> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      if (!(await this.visible(tx, r))) throw new ResourceNotFoundError();
      return (await this.toDtos(tx, [r]))[0]!;
    });
  }

  /**
   * Demandes visibles : les siennes (demandées ou la concernant), et celles des personnes
   * de son périmètre (lecture ou traitement des demandes).
   */
  async list(query: {
    status?: TrainingRequest['status'] | undefined;
    companyId?: string | undefined;
    employmentId?: string | undefined;
    limit: number;
    cursor?: string | undefined;
  }): Promise<CursorPage<TrainingRequest>> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const scopes: Prisma.TrainingRequestWhereInput[] = [
        { requestedBy: actor.userId },
        { employment: { employee: { userId: actor.userId } } },
      ];
      for (const permission of [READ, MANAGE] as const) {
        const where = actor.capabilities.has(permission)
          ? await employeeWhere(tx, permission)
          : null;
        if (where) scopes.push({ employment: { employee: where } });
      }
      const rows = await tx.trainingRequest.findMany({
        ...cursorArgs(query, 'requestedAt'),
        where: {
          AND: [
            { OR: scopes },
            query.status ? { status: query.status } : {},
            query.companyId ? { employment: { companyId: query.companyId } } : {},
            query.employmentId ? { employmentId: query.employmentId } : {},
          ],
        },
        include: include(utcToday()),
      });
      const page = toCursorPage(rows, query.limit, (r) => r);
      return { data: await this.toDtos(tx, page.data), page: page.page };
    });
  }

  /** Retrait d'une demande en attente : son auteur ou la personne concernée */
  async withdraw(id: string): Promise<TrainingRequest> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      if (!(await this.visible(tx, r))) throw new ResourceNotFoundError();
      if (r.requestedBy !== actor.userId && r.employment.employee.userId !== actor.userId) {
        throw new ForbiddenError('Only the requester or the employee can withdraw this request.');
      }
      if (r.status !== 'PENDING_APPROVAL') {
        throw trainingViolation('REQUEST_NOT_APPROVED', 'Only a pending request can be withdrawn.');
      }
      if (r.workflowInstanceId) await this.workflows.cancel(tx, r.workflowInstanceId);
      await tx.trainingRequest.updateMany({
        where: { id, status: 'PENDING_APPROVAL' },
        data: { status: 'CANCELLED', decidedAt: new Date() },
      });
      await audit(
        tx,
        'training.request_withdrawn',
        { type: 'employee', id: r.employment.employee.id },
        {
          requestId: id,
        },
      );
    });
    return this.get(id);
  }

  /** Annulation d'une demande approuvée non encore satisfaite (RH) */
  async cancel(id: string): Promise<TrainingRequest> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const employeeId = r.employment.employee.id;
      if (!(await accessibleAmong(tx, MANAGE, [employeeId])).has(employeeId)) {
        if (await this.visible(tx, r)) throw new ForbiddenError();
        throw new ResourceNotFoundError();
      }
      if (r.employment.employee.userId === actor.userId) {
        throw trainingViolation(
          'OWN_REQUEST',
          'You cannot cancel your own approved training.',
          403,
        );
      }
      if (r.status !== 'APPROVED') {
        throw trainingViolation(
          'REQUEST_NOT_APPROVED',
          'Only an approved request can be cancelled.',
        );
      }
      await tx.trainingRequest.update({
        where: { id },
        data: { status: 'CANCELLED', decidedAt: new Date() },
      });
      await audit(
        tx,
        'training.request_cancelled',
        { type: 'employee', id: employeeId },
        {
          requestId: id,
        },
      );
    });
    return this.get(id);
  }

  // ---- Circuit de validation (SubjectHandler) ----------------------------------------
  async summarize(tx: TenantTransaction, subjectId: string): Promise<string> {
    const r = await tx.trainingRequest.findUnique({
      where: { id: subjectId },
      include: include(utcToday()),
    });
    if (!r) return subjectId;
    return `${displayName(r.employment.employee.personalInfo[0])} — ${r.title}`;
  }

  async subjectEmployment(tx: TenantTransaction, subjectId: string): Promise<string | null> {
    const r = await tx.trainingRequest.findUnique({
      where: { id: subjectId },
      select: { employmentId: true },
    });
    return r?.employmentId ?? null;
  }

  async onCompleted(tx: TenantTransaction, subjectId: string, status: CompletionStatus) {
    const now = new Date();
    await tx.trainingRequest.updateMany({
      where: { id: subjectId, status: 'PENDING_APPROVAL' },
      data:
        status === 'APPROVED'
          ? { status: 'APPROVED', decidedAt: now, planYear: now.getUTCFullYear() }
          : { status: status === 'REJECTED' ? 'REJECTED' : 'CANCELLED', decidedAt: now },
    });
  }
}
