import { type Prisma, canonicalJson } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { RequestContext } from '../../../core/context/request-context.js';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import { sha256 } from '../../../core/security/crypto.js';

export interface PlatformAuditEntry {
  action: string;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILURE';
  entityType?: string;
  entityId?: string;
  tenantId?: string;
  before?: unknown;
  after?: unknown;
  /** Acteur explicite (ex. tentative de connexion avant authentification) */
  actor?: { userId?: string; email?: string };
}

export { canonicalJson };

const toJson = (value: unknown) =>
  value === undefined ? undefined : (JSON.parse(canonicalJson(value)) as Prisma.InputJsonValue);

/**
 * Journal d'administration de la plateforme (append-only, docs/07 §7).
 * Passer `tx` pour écrire l'entrée dans la MÊME transaction que l'opération auditée.
 */
@Injectable()
export class PlatformAuditService {
  constructor(private readonly db: PlatformPrismaService) {}

  async record(entry: PlatformAuditEntry, tx?: Prisma.TransactionClient): Promise<void> {
    const ctx = RequestContext.get();
    const row = {
      id: uuidv7(),
      occurredAt: new Date(),
      actorUserId: entry.actor?.userId ?? ctx?.platform?.userId ?? null,
      actorEmail: entry.actor?.email ?? ctx?.platform?.email ?? null,
      ip: ctx?.ip ?? null,
      requestId: ctx?.requestId ?? null,
      action: entry.action,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      tenantId: entry.tenantId ?? null,
      outcome: entry.outcome,
      beforeData: toJson(entry.before),
      afterData: toJson(entry.after),
    };
    const rowHash = sha256(canonicalJson(row));
    // createMany : INSERT sans RETURNING (le rôle n'a pas besoin de relire le journal ici)
    await (tx ?? this.db.client).platformAuditLog.createMany({
      data: [{ ...row, rowHash: new Uint8Array(rowHash) }],
    });
  }
}
