import {
  type AuditRowContent,
  type Prisma,
  auditRowHash,
  normalizeIp,
  toAuditJson,
} from '@ghr/database';
import { v7 as uuidv7 } from 'uuid';
import { RequestContext } from '../context/request-context.js';

export { canonicalJson } from '@ghr/database';

type Outcome = 'SUCCESS' | 'DENIED' | 'FAILURE';

export interface UserAuditEntry {
  action: string;
  outcome?: Outcome;
  module?: string;
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  /** Acteur explicite (ex. connexion, avant que le contexte ne soit établi) */
  actorUserId?: string | null;
  /** Opération de l'éditeur dans l'espace du client : SYSTEM (aucun utilisateur du tenant) */
  actorType?: 'USER' | 'SYSTEM';
}

/**
 * Journal d'audit DU TENANT (append-only, docs/07 §7). Appelé dans la transaction de
 * l'opération (contexte tenant positionné). Empreinte canonique (ADR-046) : le vérificateur
 * recalcule chaque ligne ; le worker scelle ensuite les lignes par blocs chaînés.
 */
export async function recordUserAudit(
  tx: Prisma.TransactionClient,
  tenantId: string,
  entry: UserAuditEntry,
): Promise<void> {
  const ctx = RequestContext.get();
  const actorType = entry.actorType ?? 'USER';
  const isUser = actorType === 'USER';
  const outcome: Outcome = entry.outcome ?? 'SUCCESS';
  const row: AuditRowContent = {
    id: uuidv7(),
    tenantId,
    occurredAt: new Date(),
    actorUserId: !isUser
      ? null
      : entry.actorUserId === undefined
        ? (ctx?.userId ?? null)
        : entry.actorUserId,
    actorType,
    sessionId: isUser ? (ctx?.sessionId ?? null) : null,
    requestId: ctx?.requestId ?? null,
    ip: normalizeIp(ctx?.ip),
    module: entry.module ?? 'iam',
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    outcome,
    beforeData: toAuditJson(entry.before),
    afterData: toAuditJson(entry.after),
  };
  const json = (value: unknown) => (value === null ? undefined : (value as Prisma.InputJsonValue));
  await tx.auditLog.createMany({
    data: [
      {
        ...row,
        actorType,
        outcome,
        beforeData: json(row.beforeData),
        afterData: json(row.afterData),
        rowHash: new Uint8Array(auditRowHash(row)),
      },
    ],
  });
}
