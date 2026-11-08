import type { CreateMovement, EmployeeDetail } from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import {
  type CompletionStatus,
  type SubjectHandler,
  WorkflowService,
  WorkflowSubjectRegistry,
} from '../workflow/index.js';
import { violation } from './contract-rules.js';
import { accessibleAmong } from './employee-scope.js';
import { EmployeesService } from './employees.service.js';

const REQUEST = 'employee.movement:request' as const;
const MANAGE = 'employee.record:manage' as const;
const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/**
 * Mouvements (T5-07, ADR-054) : une demande DATÉE de changement d'affectation est contrôlée au
 * dépôt, soumise au workflow « Mouvement de collaborateur » s'il est actif (validateurs :
 * rôle, manager du collaborateur…), puis appliquée à l'approbation — à nouveau contrôlée, la
 * situation ayant pu changer (sinon : FAILED, avec le motif). Sans circuit actif, seul un
 * détenteur de la gestion du dossier peut l'appliquer directement.
 */
@Injectable()
export class MovementsService implements SubjectHandler, OnModuleInit {
  readonly type = 'EMPLOYEE_MOVEMENT' as const;

  constructor(
    private readonly db: TenantDatabase,
    private readonly employees: EmployeesService,
    private readonly workflows: WorkflowService,
    private readonly registry: WorkflowSubjectRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  private async audit(tx: TenantTransaction, action: string, employeeId: string, after: unknown) {
    await recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'employee',
      action,
      entityType: 'employee',
      entityId: employeeId,
      after,
    });
  }

  async create(employmentId: string, input: CreateMovement): Promise<EmployeeDetail> {
    const actor = currentTenantActor();
    const employeeId = await this.db.run(async (tx) => {
      const employment = await tx.employment.findUnique({
        where: { id: employmentId },
        include: { company: { select: { code: true } }, employee: { select: { userId: true } } },
      });
      if (!employment) throw new ResourceNotFoundError();
      const [canRequest, canManage] = await Promise.all([
        accessibleAmong(tx, REQUEST, [employment.employeeId]),
        accessibleAmong(tx, MANAGE, [employment.employeeId]),
      ]);
      const manages = canManage.has(employment.employeeId);
      if (!manages && !canRequest.has(employment.employeeId)) {
        if ((await accessibleAmong(tx, 'employee.record:read', [employment.employeeId])).size) {
          throw new ForbiddenError('This employee is outside the scope of your movement rights.');
        }
        throw new ResourceNotFoundError();
      }
      // Personne ne demande son propre mouvement (séparation des tâches)
      if (employment.employee.userId === actor.userId) {
        throw new DomainError('SOD_VIOLATION', 403, 'You cannot request a movement for yourself.');
      }
      // Contrôle au dépôt (période, références, ligne hiérarchique)
      const preview = await this.employees.applyAssignmentChange(
        tx,
        employmentId,
        input.changes,
        input.effectiveDate,
        { dryRun: true },
      );
      const definition = await this.workflows.activeDefinitionFor(tx, 'EMPLOYEE_MOVEMENT');
      if (!definition && !manages) {
        throw violation(
          'MOVEMENT_APPROVAL_REQUIRED',
          'No approval workflow is active for movements: only an HR manager can apply them directly.',
        );
      }
      const id = uuidv7();
      const instanceId = definition ? uuidv7() : null;
      await tx.employeeMovement.create({
        data: {
          id,
          tenantId: actor.tenantId,
          employmentId,
          kind: input.kind,
          effectiveDate: toDate(input.effectiveDate),
          reason: input.reason ?? null,
          changeSet: input.changes as Prisma.InputJsonValue,
          status: definition ? 'PENDING_APPROVAL' : 'APPLIED',
          workflowInstanceId: instanceId,
          requestedBy: actor.userId,
          appliedAt: definition ? null : new Date(),
        },
      });
      if (definition) {
        await this.workflows.start(tx, {
          ...definition,
          instanceId: instanceId!,
          subjectType: 'EMPLOYEE_MOVEMENT',
          subjectId: id,
          initiatorUserId: actor.userId,
          context: {
            kind: input.kind,
            changesOrgUnit: input.changes.orgUnitId !== undefined,
            changesManager: input.changes.managerEmploymentId !== undefined,
            changesJob: input.changes.jobId !== undefined,
            fte: preview.fte,
            companyCode: employment.company.code,
          },
          // Ni le demandeur, ni le collaborateur concerné ne valident
          excludedUserIds: [
            actor.userId,
            ...(employment.employee.userId ? [employment.employee.userId] : []),
          ],
        });
      } else {
        await this.employees.applyAssignmentChange(
          tx,
          employmentId,
          input.changes,
          input.effectiveDate,
          {
            movementId: id,
          },
        );
      }
      await this.audit(
        tx,
        definition ? 'employee.movement_requested' : 'employee.movement_applied',
        employment.employeeId,
        {
          movementId: id,
          kind: input.kind,
          effectiveDate: input.effectiveDate,
          changes: input.changes,
        },
      );
      return employment.employeeId;
    });
    return this.employees.detail(employeeId);
  }

  /** Retrait d'une demande en attente (demandeur ou gestionnaire du dossier) */
  async cancel(movementId: string): Promise<EmployeeDetail> {
    const actor = currentTenantActor();
    const employeeId = await this.db.run(async (tx) => {
      const movement = await tx.employeeMovement.findUnique({
        where: { id: movementId },
        include: { employment: { select: { employeeId: true } } },
      });
      if (!movement) throw new ResourceNotFoundError();
      const employee = movement.employment.employeeId;
      const allowed =
        movement.requestedBy === actor.userId ||
        (await accessibleAmong(tx, MANAGE, [employee])).has(employee);
      if (!allowed) throw new ResourceNotFoundError();
      if (movement.status !== 'PENDING_APPROVAL' || !movement.workflowInstanceId) {
        throw violation('PLANNED_CHANGES', 'Only a pending request can be withdrawn.');
      }
      await this.workflows.cancel(tx, movement.workflowInstanceId);
      return employee;
    });
    return this.employees.detail(employeeId);
  }

  // -------------------------------------------------------------------------
  // SubjectHandler (workflow)
  // -------------------------------------------------------------------------
  async summarize(tx: TenantTransaction, subjectId: string): Promise<string> {
    const m = await tx.employeeMovement.findUnique({
      where: { id: subjectId },
      include: {
        employment: {
          select: {
            employeeNumber: true,
            employee: {
              select: {
                personalInfo: {
                  orderBy: { validFrom: 'desc' },
                  take: 1,
                  select: { firstName: true, lastName: true },
                },
              },
            },
          },
        },
      },
    });
    if (!m) return subjectId;
    const p = m.employment.employee.personalInfo[0];
    return `${m.kind} — ${p ? `${p.firstName} ${p.lastName}` : ''} (${m.employment.employeeNumber}) — ${m.effectiveDate.toISOString().slice(0, 10)}`;
  }

  async subjectEmployment(tx: TenantTransaction, subjectId: string): Promise<string | null> {
    return (
      (
        await tx.employeeMovement.findUnique({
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
    const m = await tx.employeeMovement.findUnique({
      where: { id: subjectId },
      include: { employment: { select: { employeeId: true } } },
    });
    if (!m || m.status !== 'PENDING_APPROVAL') return;
    if (status !== 'APPROVED') {
      await tx.employeeMovement.update({
        where: { id: m.id },
        data: { status: status === 'CANCELLED' ? 'CANCELLED' : 'REJECTED' },
      });
      await this.audit(
        tx,
        status === 'CANCELLED' ? 'employee.movement_cancelled' : 'employee.movement_rejected',
        m.employment.employeeId,
        { movementId: m.id, workflowStatus: status },
      );
      return;
    }
    try {
      // Nouveau contrôle à l'application : la situation a pu changer depuis la demande
      await this.employees.applyAssignmentChange(
        tx,
        m.employmentId,
        m.changeSet as Record<string, never>,
        m.effectiveDate.toISOString().slice(0, 10),
        { movementId: m.id },
      );
      await tx.employeeMovement.update({
        where: { id: m.id },
        data: { status: 'APPLIED', appliedAt: new Date() },
      });
      await this.audit(tx, 'employee.movement_applied', m.employment.employeeId, {
        movementId: m.id,
      });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      await tx.employeeMovement.update({
        where: { id: m.id },
        data: { status: 'FAILED', failureReason: error.fieldErrors?.[0]?.code ?? error.code },
      });
      await this.audit(tx, 'employee.movement_failed', m.employment.employeeId, {
        movementId: m.id,
        reason: error.fieldErrors?.[0]?.code ?? error.code,
      });
    }
  }
}
