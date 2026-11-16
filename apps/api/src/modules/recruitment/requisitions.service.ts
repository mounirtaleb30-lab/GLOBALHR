import { type Requisition, type RequisitionInput } from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { NotificationsService } from '../notifications/index.js';
import {
  type CompletionStatus,
  type SubjectHandler,
  WorkflowService,
  WorkflowSubjectRegistry,
} from '../workflow/index.js';
import {
  MANAGE,
  audit,
  conflictOn,
  isoDay,
  labelsOf,
  nextReference,
  recruitmentViolation,
  toDay,
  utcToday,
} from './recruitment-common.js';

const READ = 'recruitment.requisition:read' as const;
/** Versions et identités à la date du jour (évaluée à chaque requête) */
const include = () =>
  ({
    company: {
      select: { id: true, code: true, legalName: true, tradeName: true, currencyCode: true },
    },
    job: { select: { id: true, code: true, labels: true } },
    orgUnit: {
      select: {
        id: true,
        versions: {
          where: {
            validFrom: { lte: utcToday() },
            OR: [{ validTo: null }, { validTo: { gt: utcToday() } }],
          },
          take: 1,
          select: { labels: true },
        },
      },
    },
    position: { select: { id: true, code: true, labels: true } },
    contractType: { select: { id: true, code: true, labels: true } },
    replaced: {
      select: {
        employee: {
          select: {
            personalInfo: {
              where: { OR: [{ validTo: null }, { validTo: { gt: utcToday() } }] },
              take: 1,
              select: { firstName: true, lastName: true },
            },
          },
        },
      },
    },
    openings: {
      select: { id: true, applications: { where: { status: 'HIRED' }, select: { id: true } } },
    },
  }) satisfies Prisma.JobRequisitionInclude;
type Row = Prisma.JobRequisitionGetPayload<{ include: ReturnType<typeof include> }>;

/**
 * Demandes d'ouverture de poste (ADR-072) : déposées par un manager ou les RH, soumises au
 * circuit « Ouverture de poste » (jamais validées par le demandeur) ; approuvées, elles
 * permettent de créer les offres ; pourvues quand le nombre d'embauches est atteint.
 */
@Injectable()
export class RequisitionsService implements SubjectHandler, OnModuleInit {
  readonly type = 'JOB_REQUISITION' as const;

  constructor(
    private readonly db: TenantDatabase,
    private readonly workflows: WorkflowService,
    private readonly registry: WorkflowSubjectRegistry,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  private async toDto(tx: TenantTransaction, r: Row): Promise<Requisition> {
    const actor = currentTenantActor();
    const requester = await tx.user.findUnique({
      where: { id: r.requestedBy },
      select: { id: true, displayName: true },
    });
    const p = r.replaced?.employee.personalInfo[0];
    return {
      id: r.id,
      reference: r.reference,
      title: r.title,
      company: {
        id: r.company.id,
        code: r.company.code,
        name: r.company.tradeName ?? r.company.legalName,
        currencyCode: r.company.currencyCode,
      },
      job: r.job ? { id: r.job.id, code: r.job.code, labels: labelsOf(r.job.labels) } : null,
      orgUnit: r.orgUnit
        ? { id: r.orgUnit.id, labels: labelsOf(r.orgUnit.versions[0]?.labels ?? { fr: '—' }) }
        : null,
      position: r.position
        ? { id: r.position.id, code: r.position.code, labels: labelsOf(r.position.labels) }
        : null,
      reason: r.reason,
      replacedName: p ? `${p.firstName} ${p.lastName}` : null,
      headcount: r.headcount,
      hired: r.openings.reduce((a, o) => a + o.applications.length, 0),
      contractType: r.contractType
        ? {
            id: r.contractType.id,
            code: r.contractType.code,
            labels: labelsOf(r.contractType.labels),
          }
        : null,
      salaryMin: r.salaryMin === null ? null : Number(r.salaryMin),
      salaryMax: r.salaryMax === null ? null : Number(r.salaryMax),
      targetDate: r.targetDate ? isoDay(r.targetDate) : null,
      justification: r.justification,
      status: r.status,
      requestedBy: requester ?? { id: r.requestedBy, displayName: '—' },
      createdAt: r.createdAt.toISOString(),
      decidedAt: r.decidedAt?.toISOString() ?? null,
      openings: r.openings.length,
      canCancel: r.status === 'PENDING_APPROVAL' && r.requestedBy === actor.userId,
      canOpen: r.status === 'APPROVED' && actor.capabilities.has(MANAGE),
    };
  }

  /** Visible : RH (lecture de toutes les demandes ou recrutement), sinon le demandeur */
  private visible(r: { requestedBy: string }) {
    const actor = currentTenantActor();
    return (
      r.requestedBy === actor.userId ||
      actor.capabilities.has(READ) ||
      actor.capabilities.has(MANAGE)
    );
  }

  list(scope: 'mine' | 'all'): Promise<Requisition[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const all =
        scope === 'all' && (actor.capabilities.has(READ) || actor.capabilities.has(MANAGE));
      const rows = await tx.jobRequisition.findMany({
        where: all ? {} : { requestedBy: actor.userId },
        include: include(),
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      const out: Requisition[] = [];
      for (const r of rows) out.push(await this.toDto(tx, r));
      return out;
    });
  }

  async load(tx: TenantTransaction, id: string): Promise<Row> {
    const r = await tx.jobRequisition.findUnique({ where: { id }, include: include() });
    if (!r || !this.visible(r)) throw new ResourceNotFoundError();
    return r;
  }

  get(id: string): Promise<Requisition> {
    return this.db.run(async (tx) => this.toDto(tx, await this.load(tx, id)));
  }

  create(input: RequisitionInput): Promise<Requisition> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const company = await tx.company.findUnique({
        where: { id: input.companyId },
        select: { id: true, code: true, currencyCode: true },
      });
      if (!company) throw new ResourceNotFoundError('Unknown company.');
      if (
        input.jobId &&
        !(await tx.job.findUnique({ where: { id: input.jobId }, select: { id: true } }))
      )
        throw new ResourceNotFoundError('Unknown job.');
      if (input.orgUnitId) {
        const unit = await tx.organizationalUnit.findUnique({
          where: { id: input.orgUnitId },
          select: { companyId: true },
        });
        if (unit?.companyId !== company.id) throw new ResourceNotFoundError('Unknown unit.');
      }
      if (input.positionId) {
        const position = await tx.position.findUnique({
          where: { id: input.positionId },
          select: { companyId: true },
        });
        if (position?.companyId !== company.id)
          throw new ResourceNotFoundError('Unknown position.');
      }
      if (
        input.contractTypeId &&
        !(await tx.contractType.findUnique({
          where: { id: input.contractTypeId },
          select: { id: true },
        }))
      )
        throw new ResourceNotFoundError('Unknown contract type.');
      const definition = await this.workflows.activeDefinitionFor(tx, 'JOB_REQUISITION');
      if (!definition)
        throw recruitmentViolation(
          'APPROVAL_REQUIRED',
          'No approval workflow is active for job requisitions: ask your HR department.',
        );
      const id = uuidv7();
      const instanceId = uuidv7();
      let reference = await nextReference(tx, 'REQ');
      for (let attempt = 0; ; attempt++) {
        try {
          await tx.jobRequisition.create({
            data: {
              id,
              tenantId: actor.tenantId,
              reference,
              title: input.title,
              companyId: company.id,
              jobId: input.jobId,
              orgUnitId: input.orgUnitId,
              positionId: input.positionId,
              reason: input.reason,
              replacedEmploymentId: input.replacedEmploymentId,
              headcount: input.headcount,
              contractTypeId: input.contractTypeId,
              salaryMin: input.salaryMin,
              salaryMax: input.salaryMax,
              currencyCode: company.currencyCode,
              targetDate: input.targetDate ? toDay(input.targetDate) : null,
              justification: input.justification,
              workflowInstanceId: instanceId,
              requestedBy: actor.userId,
            },
          });
          break;
        } catch (e) {
          if (!conflictOn(e) || attempt > 3) throw e;
          reference = await nextReference(tx, 'REQ');
        }
      }
      await this.workflows.start(tx, {
        ...definition,
        instanceId,
        subjectType: 'JOB_REQUISITION',
        subjectId: id,
        initiatorUserId: actor.userId,
        context: {
          reason: input.reason,
          headcount: input.headcount,
          salaryMax: input.salaryMax ?? 0,
          companyCode: company.code,
        },
        // Le demandeur ne valide jamais sa propre demande
        excludedUserIds: [actor.userId],
      });
      await audit(
        tx,
        'recruitment.requisition_requested',
        { type: 'job_requisition', id },
        {
          reference,
          title: input.title,
          headcount: input.headcount,
        },
      );
      return this.toDto(tx, await this.load(tx, id));
    });
  }

  /** Retrait par le demandeur tant que la demande est en validation */
  cancel(id: string): Promise<Requisition> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      if (r.requestedBy !== actor.userId) throw new ForbiddenError();
      if (r.status !== 'PENDING_APPROVAL')
        throw recruitmentViolation(
          'REQUISITION_CLOSED',
          'This requisition is no longer pending.',
          409,
        );
      if (r.workflowInstanceId) await this.workflows.cancel(tx, r.workflowInstanceId);
      await tx.jobRequisition.updateMany({
        where: { id, status: 'PENDING_APPROVAL' },
        data: { status: 'CANCELLED', decidedAt: new Date() },
      });
      await audit(tx, 'recruitment.requisition_cancelled', { type: 'job_requisition', id }, {});
      return this.toDto(tx, await this.load(tx, id));
    });
  }

  /** Clôture manuelle (recrutement abandonné ou pourvu autrement) */
  close(id: string): Promise<Requisition> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      if (!currentTenantActor().capabilities.has(MANAGE)) throw new ForbiddenError();
      if (r.status !== 'APPROVED')
        throw recruitmentViolation(
          'REQUISITION_NOT_APPROVED',
          'Only an approved requisition can be closed.',
          409,
        );
      await tx.jobRequisition.update({ where: { id }, data: { status: 'FILLED' } });
      await tx.jobOpening.updateMany({
        where: { requisitionId: id, status: { not: 'CLOSED' } },
        data: { status: 'CLOSED', closedAt: new Date() },
      });
      await audit(tx, 'recruitment.requisition_closed', { type: 'job_requisition', id }, {});
      return this.toDto(tx, await this.load(tx, id));
    });
  }

  // ---- Circuit de validation (SubjectHandler) -----------------------------------------
  async summarize(tx: TenantTransaction, subjectId: string): Promise<string> {
    const r = await tx.jobRequisition.findUnique({
      where: { id: subjectId },
      select: { reference: true, title: true, headcount: true },
    });
    return r ? `${r.reference} — ${r.title} (${r.headcount})` : subjectId;
  }

  async onCompleted(tx: TenantTransaction, subjectId: string, status: CompletionStatus) {
    const r = await tx.jobRequisition.findUnique({
      where: { id: subjectId },
      select: { status: true, title: true, requestedBy: true },
    });
    if (!r || r.status !== 'PENDING_APPROVAL') return;
    const next =
      status === 'APPROVED' ? 'APPROVED' : status === 'REJECTED' ? 'REJECTED' : 'CANCELLED';
    await tx.jobRequisition.update({
      where: { id: subjectId },
      data: { status: next, decidedAt: new Date() },
    });
    if (next !== 'CANCELLED')
      await this.notifications.notify(tx, {
        eventType: 'recruitment.requisition_decided',
        recipients: [r.requestedBy],
        values: {
          title: r.title,
          decision: {
            labels:
              next === 'APPROVED'
                ? { fr: 'approuvée', en: 'approved', ar: 'معتمد' }
                : { fr: 'refusée', en: 'rejected', ar: 'مرفوض' },
          },
        },
        link: `/app/recruitment?tab=requisitions`,
        entity: { type: 'job_requisition', id: subjectId },
        dedupKey: `recruitment.requisition_decided:${subjectId}`,
      });
  }
}
