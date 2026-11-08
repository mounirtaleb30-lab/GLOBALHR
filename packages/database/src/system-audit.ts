import { randomUUID } from 'node:crypto';
import { auditRowHash, toAuditJson } from './audit-integrity.js';
import type { Prisma } from './generated/prisma/client.js';
import type { TenantTransaction } from './tenant-context.js';

/**
 * Ligne d'audit d'une action SYSTÈME (worker, reprise de données) dans le journal du tenant,
 * avec l'empreinte canonique v2 (ADR-046) : même format que les actions des utilisateurs.
 */
export async function recordSystemAuditTx(
  tx: TenantTransaction,
  tenantId: string,
  entry: {
    module: string;
    action: string;
    entityType: string;
    entityId: string;
    before?: unknown;
    after?: unknown;
  },
): Promise<void> {
  const row = {
    id: randomUUID(),
    tenantId,
    occurredAt: new Date(),
    actorUserId: null,
    actorType: 'SYSTEM',
    sessionId: null,
    requestId: null,
    ip: null,
    module: entry.module,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    outcome: 'SUCCESS',
    beforeData: toAuditJson(entry.before ?? null),
    afterData: toAuditJson(entry.after ?? null),
  };
  await tx.auditLog.createMany({
    data: [
      {
        ...row,
        actorType: 'SYSTEM',
        outcome: 'SUCCESS',
        beforeData: (row.beforeData ?? undefined) as Prisma.InputJsonValue | undefined,
        afterData: (row.afterData ?? undefined) as Prisma.InputJsonValue | undefined,
        rowHash: new Uint8Array(auditRowHash(row)),
      },
    ],
  });
}
