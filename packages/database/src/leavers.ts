import { randomUUID } from 'node:crypto';
import { auditRowHash, toAuditJson } from './audit-integrity.js';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { type TenantTransaction, runInTenantContext } from './tenant-context.js';

/**
 * Retrait des accès des collaborateurs SORTIS (T5-08, ADR-054) : à partir de la date de
 * sortie, le compte lié est désactivé, ses sessions fermées et ses invitations révoquées —
 * sauf si la personne a encore un autre emploi en cours. Idempotent (appelé par l'API pour un
 * départ à effet immédiat, et chaque jour par le worker). Une ligne d'audit SYSTEM par compte.
 */
export async function disableLeaversAccessTx(
  tx: TenantTransaction,
  tenantId: string,
): Promise<number> {
  const leavers = await tx.$queryRaw<{ user_id: string; termination_id: string }[]>`
    SELECT DISTINCT ON (u.id) u.id AS user_id, t.id AS termination_id
      FROM users u
      JOIN employees e ON e.tenant_id = u.tenant_id AND e.user_id = u.id
      JOIN employments m ON m.tenant_id = e.tenant_id AND m.employee_id = e.id
      JOIN employee_terminations t ON t.tenant_id = m.tenant_id AND t.employment_id = m.id AND t.status = 'PLANNED'
     WHERE u.status <> 'DISABLED'
       AND t.termination_date <= current_date
       AND NOT EXISTS (
         SELECT 1 FROM employments o
          WHERE o.tenant_id = e.tenant_id AND o.employee_id = e.id
            AND o.hire_date <= current_date
            AND (o.termination_date IS NULL OR o.termination_date > current_date))
     ORDER BY u.id, t.termination_date DESC`;
  const now = new Date();
  for (const { user_id: userId, termination_id: terminationId } of leavers) {
    await tx.user.update({
      where: { id: userId },
      data: { status: 'DISABLED', version: { increment: 1 } },
    });
    const sessions = await tx.userSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now, revokeReason: 'employee_terminated' },
    });
    await tx.userInvitation.updateMany({
      where: { userId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.employeeTermination.updateMany({
      where: { id: terminationId, accessDisabledAt: null },
      data: { accessDisabledAt: now },
    });
    const row = {
      id: randomUUID(),
      tenantId,
      occurredAt: now,
      actorUserId: null,
      actorType: 'SYSTEM',
      sessionId: null,
      requestId: null,
      ip: null,
      module: 'employee',
      action: 'user.deactivated_on_termination',
      entityType: 'user',
      entityId: userId,
      outcome: 'SUCCESS',
      beforeData: null,
      afterData: toAuditJson({ terminationId, sessionsRevoked: sessions.count }),
    };
    await tx.auditLog.createMany({
      data: [
        {
          ...row,
          actorType: 'SYSTEM',
          outcome: 'SUCCESS',
          beforeData: undefined,
          afterData: row.afterData as Prisma.InputJsonValue,
          rowHash: new Uint8Array(auditRowHash(row)),
        },
      ],
    });
  }
  return leavers.length;
}

export function disableLeaversAccess(client: PrismaClient, tenantId: string): Promise<number> {
  return runInTenantContext(client, { tenantId }, (tx) => disableLeaversAccessTx(tx, tenantId));
}
