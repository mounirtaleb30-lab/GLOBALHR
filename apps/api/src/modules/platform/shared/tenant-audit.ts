import type { Prisma } from '@ghr/database';
import { v7 as uuidv7 } from 'uuid';
import { recordUserAudit } from '../../../core/audit/tenant-audit.js';
import { RequestContext } from '../../../core/context/request-context.js';

/**
 * Trace dans le journal d'audit DU TENANT une opération réalisée par l'éditeur :
 * le client voit ainsi ce que la plateforme a fait dans son espace (transparence).
 * Même écriture canonique que les actions des utilisateurs (empreinte vérifiable).
 * À appeler dans une transaction où le contexte tenant est positionné.
 */
export async function recordTenantAudit(
  tx: Prisma.TransactionClient,
  entry: {
    tenantId: string;
    action: string;
    entityType?: string;
    entityId?: string;
    after?: unknown;
  },
): Promise<void> {
  const ctx = RequestContext.get();
  await recordUserAudit(tx, entry.tenantId, {
    action: entry.action,
    actorType: 'SYSTEM',
    module: 'platform',
    ...(entry.entityType ? { entityType: entry.entityType } : {}),
    ...(entry.entityId ? { entityId: entry.entityId } : {}),
    after: { ...((entry.after as object) ?? {}), platformActor: ctx?.platform?.email ?? null },
  });
}

/** Événement de domaine (Outbox) émis dans la même transaction que la modification */
export async function emitTenantEvent(
  tx: Prisma.TransactionClient,
  event: {
    tenantId: string;
    aggregateType: string;
    aggregateId: string;
    eventType: string;
    payload: object;
  },
): Promise<void> {
  await tx.outboxEvent.createMany({
    data: [{ id: uuidv7(), ...event, payload: event.payload as Prisma.InputJsonValue }],
  });
}
