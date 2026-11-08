import type { TenantTransaction } from '@ghr/database';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { recordUserAudit } from '../../../core/audit/tenant-audit.js';
import {
  type CompletionStatus,
  type SubjectHandler,
  WorkflowSubjectRegistry,
} from '../../workflow/index.js';

/**
 * Double validation des attributions de rôles (objet ROLE_ASSIGNMENT) : à la fin du
 * workflow, l'attribution devient ACTIVE (approuvée) ou REJECTED (refusée, annulée, ou
 * aucun validateur disponible). Une attribution retirée entre-temps n'existe plus : rien à faire.
 */
@Injectable()
export class AssignmentWorkflowHandler implements SubjectHandler, OnModuleInit {
  readonly type = 'ROLE_ASSIGNMENT' as const;

  constructor(private readonly registry: WorkflowSubjectRegistry) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async summarize(tx: TenantTransaction, subjectId: string): Promise<string> {
    const assignment = await tx.userRoleAssignment.findUnique({
      where: { id: subjectId },
      select: {
        role: { select: { code: true } },
        user: { select: { displayName: true, email: true } },
      },
    });
    return assignment
      ? `${assignment.role.code} → ${assignment.user.displayName} (${assignment.user.email})`
      : subjectId;
  }

  /** Collaborateur concerné : le bénéficiaire, via le dossier lié à son compte (emploi en cours) */
  async subjectEmployment(tx: TenantTransaction, subjectId: string): Promise<string | null> {
    const assignment = await tx.userRoleAssignment.findUnique({
      where: { id: subjectId },
      select: { userId: true },
    });
    if (!assignment) return null;
    const day = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    const employment = await tx.employment.findFirst({
      where: {
        employee: { userId: assignment.userId },
        hireDate: { lte: day },
        OR: [{ terminationDate: null }, { terminationDate: { gt: day } }],
      },
      orderBy: [{ isPrimary: 'desc' }, { hireDate: 'asc' }],
      select: { id: true },
    });
    return employment?.id ?? null;
  }

  async onCompleted(
    tx: TenantTransaction,
    subjectId: string,
    status: CompletionStatus,
  ): Promise<void> {
    const assignment = await tx.userRoleAssignment.findUnique({
      where: { id: subjectId },
      select: { tenantId: true, userId: true, status: true, role: { select: { code: true } } },
    });
    if (!assignment || assignment.status !== 'PENDING_APPROVAL') return;
    const approved = status === 'APPROVED';
    await tx.userRoleAssignment.update({
      where: { id: subjectId },
      data: { status: approved ? 'ACTIVE' : 'REJECTED' },
    });
    await recordUserAudit(tx, assignment.tenantId, {
      action: approved ? 'assignment.approved' : 'assignment.rejected',
      entityType: 'user',
      entityId: assignment.userId,
      after: { assignmentId: subjectId, role: assignment.role.code, workflowStatus: status },
    });
  }
}
