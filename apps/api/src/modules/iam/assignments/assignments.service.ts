import { ErrorCode, type Assignment, type CreateAssignment, type ScopeInput } from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { recordUserAudit } from '../../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../../core/authorization/capability.service.js';
import { TenantDatabase } from '../../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../../core/errors/domain-error.js';
import { dayToDate } from '../../../core/http/pagination.js';
import {
  assertAdminsRemain,
  assertCanDelegate,
  assertNotSelf,
  currentTenantActor,
  todayDate,
} from '../shared/actor.js';
import { WorkflowService } from '../../workflow/index.js';
import { assignmentInclude, toAssignment } from '../users/users.service.js';

const invalidScope = (index: number, message: string) =>
  new ValidationFailedError([{ path: `scopes.${index}`, code: 'invalid', message }]);

const scopeKey = (s: ScopeInput) =>
  `${s.type}|${'refId' in s ? s.refId : ''}|${'refCode' in s ? s.refCode : ''}`;

/**
 * Attributions de rôles datées et limitées par des périmètres.
 * Règles : séparation des tâches (pas sur soi), anti-escalade (on ne délègue que ce que l'on
 * détient), au moins un administrateur actif, pas d'attribution rétroactive.
 */
@Injectable()
export class AssignmentsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
    private readonly workflow: WorkflowService,
  ) {}

  list(userId: string): Promise<Assignment[]> {
    return this.db.run(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true } });
      if (!user) throw new ResourceNotFoundError();
      const rows = await tx.userRoleAssignment.findMany({
        where: { userId },
        include: assignmentInclude,
        orderBy: [{ validFrom: 'desc' }, { id: 'desc' }],
      });
      return rows.map(toAssignment);
    });
  }

  /** Vérifie que chaque référence de périmètre existe DANS le tenant (lecture sous RLS) */
  private async validateScopes(tx: TenantTransaction, scopes: ScopeInput[]): Promise<ScopeInput[]> {
    const unique = [...new Map(scopes.map((s) => [scopeKey(s), s])).values()];
    if (unique.some((s) => s.type === 'TENANT') && unique.length > 1) {
      throw invalidScope(
        0,
        'The TENANT scope already covers everything: it cannot be combined with other scopes.',
      );
    }
    for (const [index, scope] of unique.entries()) {
      switch (scope.type) {
        case 'COUNTRY': {
          const country = await tx.country.findUnique({
            where: { code: scope.refCode },
            select: { isActive: true },
          });
          if (!country?.isActive) throw invalidScope(index, `Unknown country: ${scope.refCode}.`);
          break;
        }
        case 'COMPANY':
          if (
            !(await tx.company.findUnique({ where: { id: scope.refId }, select: { id: true } }))
          ) {
            throw invalidScope(index, 'Unknown company.');
          }
          break;
        case 'ESTABLISHMENT':
          if (
            !(await tx.establishment.findUnique({
              where: { id: scope.refId },
              select: { id: true },
            }))
          ) {
            throw invalidScope(index, 'Unknown establishment.');
          }
          break;
        case 'ORG_UNIT_TREE':
          if (
            !(await tx.organizationalUnit.findUnique({
              where: { id: scope.refId },
              select: { id: true },
            }))
          ) {
            throw invalidScope(index, 'Unknown organizational unit.');
          }
          break;
        case 'POPULATION':
          // Les populations (règles de sélection de collaborateurs) arrivent avec le module RH
          throw invalidScope(index, 'Population scopes are not available yet.');
        default:
          break;
      }
    }
    return unique;
  }

  async create(userId: string, input: CreateAssignment): Promise<Assignment> {
    const actor = currentTenantActor();
    assertNotSelf(actor, userId);
    if (dayToDate(input.validFrom) < todayDate()) {
      throw new ValidationFailedError([
        { path: 'validFrom', code: 'invalid', message: 'An assignment cannot start in the past.' },
      ]);
    }
    const result = await this.db.run(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
      if (!user) throw new ResourceNotFoundError();
      if (user.status === 'DISABLED') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'Reactivate the user before assigning roles.',
        );
      }
      const role = await tx.role.findUnique({
        where: { id: input.roleId },
        select: {
          id: true,
          code: true,
          isActive: true,
          isPrivileged: true,
          permissions: { select: { permissionCode: true } },
        },
      });
      if (!role || !role.isActive) throw new ResourceNotFoundError('Unknown role.');
      assertCanDelegate(
        actor,
        role.permissions.map((p) => p.permissionCode),
      );
      const scopes = await this.validateScopes(tx, input.scopes);

      const id = uuidv7();
      // Double validation : si un workflow est actif pour les attributions, l'attribution
      // reste EN ATTENTE (aucun droit) jusqu'à son approbation
      const workflow = await this.workflow.activeDefinitionFor(tx, 'ROLE_ASSIGNMENT');
      const instanceId = workflow ? uuidv7() : null;
      await tx.userRoleAssignment.create({
        data: {
          id,
          tenantId: actor.tenantId,
          userId,
          roleId: role.id,
          validFrom: dayToDate(input.validFrom),
          validTo: input.validTo ? dayToDate(input.validTo) : null,
          grantedBy: actor.userId,
          createdBy: actor.userId,
          status: workflow ? 'PENDING_APPROVAL' : 'ACTIVE',
          workflowInstanceId: instanceId,
        },
        select: { id: true },
      });
      await tx.assignmentScope.createMany({
        data: scopes.map((s) => ({
          tenantId: actor.tenantId,
          assignmentId: id,
          scopeType: s.type,
          refId: 'refId' in s ? s.refId : null,
          refCode: 'refCode' in s ? s.refCode : null,
          createdBy: actor.userId,
        })),
      });
      await recordUserAudit(tx, actor.tenantId, {
        action: 'assignment.created',
        entityType: 'user',
        entityId: userId,
        after: {
          assignmentId: id,
          role: role.code,
          validFrom: input.validFrom,
          validTo: input.validTo,
          scopes,
          workflow: Boolean(workflow),
        },
      });
      if (workflow && instanceId) {
        await this.workflow.start(tx, {
          ...workflow,
          instanceId,
          subjectType: 'ROLE_ASSIGNMENT',
          subjectId: id,
          initiatorUserId: actor.userId,
          context: {
            roleCode: role.code,
            rolePrivileged: role.isPrivileged,
            tenantWide: scopes.some((s) => s.type === 'TENANT'),
            permissionCount: role.permissions.length,
          },
          // Séparation des tâches : ni le demandeur ni le bénéficiaire ne valident
          excludedUserIds: [actor.userId, userId],
        });
      }
      return toAssignment(
        await tx.userRoleAssignment.findUniqueOrThrow({
          where: { id },
          include: assignmentInclude,
        }),
      );
    });
    this.capabilities.invalidateTenant(actor.tenantId);
    return result;
  }
  /**
   * Retrait : une attribution déjà commencée prend fin aujourd'hui (l'historique est conservé) ;
   * une attribution future est supprimée.
   */
  async revoke(userId: string, assignmentId: string): Promise<void> {
    const actor = currentTenantActor();
    assertNotSelf(actor, userId);
    await this.db.run(async (tx) => {
      const assignment = await tx.userRoleAssignment.findFirst({
        where: { id: assignmentId, userId },
        include: {
          role: { select: { code: true, permissions: { select: { permissionCode: true } } } },
        },
      });
      if (!assignment) throw new ResourceNotFoundError();
      // On ne retire que ce que l'on pourrait attribuer (symétrie de l'anti-escalade)
      assertCanDelegate(
        actor,
        assignment.role.permissions.map((p) => p.permissionCode),
      );
      if (assignment.status !== 'ACTIVE') {
        // En attente ou refusée : jamais active — le workflow en cours est annulé
        if (assignment.status === 'PENDING_APPROVAL' && assignment.workflowInstanceId) {
          await this.workflow.cancel(tx, assignment.workflowInstanceId);
        }
        await tx.userRoleAssignment.delete({ where: { id: assignmentId } });
        await recordUserAudit(tx, actor.tenantId, {
          action: 'assignment.withdrawn',
          entityType: 'user',
          entityId: userId,
          before: { assignmentId, role: assignment.role.code, status: assignment.status },
        });
        return;
      }
      const today = todayDate();
      if (assignment.validTo && assignment.validTo <= today) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'This assignment has already ended.',
        );
      }
      await assertAdminsRemain(tx, { assignmentId });
      if (assignment.validFrom >= today) {
        await tx.userRoleAssignment.delete({ where: { id: assignmentId } });
      } else {
        await tx.userRoleAssignment.update({
          where: { id: assignmentId },
          data: { validTo: today, updatedBy: actor.userId },
        });
      }
      await recordUserAudit(tx, actor.tenantId, {
        action: 'assignment.revoked',
        entityType: 'user',
        entityId: userId,
        before: { assignmentId, role: assignment.role.code },
      });
    });
    this.capabilities.invalidateTenant(actor.tenantId);
  }
}
