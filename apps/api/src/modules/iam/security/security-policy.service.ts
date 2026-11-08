import {
  ErrorCode,
  type AuditIntegrity,
  type SecurityPolicy,
  type TenantAuditEntry,
  type tenantAuditQuerySchema,
  type updateSecurityPolicySchema,
} from '@ghr/contracts';
import { type Prisma, verifyTenantAudit } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../../core/audit/tenant-audit.js';
import { PrismaService } from '../../../core/database/prisma.service.js';
import { TenantDatabase } from '../../../core/database/tenant-database.js';
import { BusinessRuleError } from '../../../core/errors/domain-error.js';
import {
  type CursorPage,
  cursorArgs,
  dayToDate,
  toCursorPage,
} from '../../../core/http/pagination.js';
import { currentTenantActor } from '../shared/actor.js';

const POLICY_FIELDS = [
  'passwordMinLength',
  'passwordHistoryCount',
  'requireMfaForPrivileged',
  'requireMfaForAll',
  'lockoutThreshold',
  'lockoutDurationMinutes',
  'sessionIdleTimeoutMinutes',
  'refreshTokenTtlHours',
] as const satisfies readonly (keyof SecurityPolicy)[];

const pick = (row: SecurityPolicy): SecurityPolicy =>
  Object.fromEntries(POLICY_FIELDS.map((k) => [k, row[k]])) as SecurityPolicy;

/** Politique de sécurité du tenant (créée au provisioning) */
@Injectable()
export class SecurityPolicyService {
  constructor(private readonly db: TenantDatabase) {}

  get(): Promise<SecurityPolicy> {
    const { tenantId } = currentTenantActor();
    return this.db.run(async (tx) =>
      pick(await tx.securityPolicy.findUniqueOrThrow({ where: { tenantId } })),
    );
  }

  async update(input: z.infer<typeof updateSecurityPolicySchema>): Promise<SecurityPolicy> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const before = pick(
        await tx.securityPolicy.findUniqueOrThrow({ where: { tenantId: actor.tenantId } }),
      );
      // Qui impose la MFA à tous doit l'avoir activée lui-même : le parcours d'enrôlement est
      // ainsi éprouvé par l'administrateur avant d'être exigé de l'ensemble des utilisateurs
      if (input.requireMfaForAll && !before.requireMfaForAll) {
        const me = await tx.user.findUniqueOrThrow({
          where: { id: actor.userId },
          select: { mfaEnabledAt: true },
        });
        if (!me.mfaEnabledAt) {
          throw new BusinessRuleError(
            ErrorCode.INVALID_STATE_TRANSITION,
            'Enable two-factor authentication on your own account before requiring it for everyone.',
          );
        }
      }
      const updated = pick(
        await tx.securityPolicy.update({
          where: { tenantId: actor.tenantId },
          data: { ...input, updatedBy: actor.userId, version: { increment: 1 } },
        }),
      );
      await recordUserAudit(tx, actor.tenantId, {
        action: 'security_policy.updated',
        entityType: 'security_policy',
        before,
        after: updated,
      });
      return updated;
    });
  }
}

/** Journal d'audit du tenant (lecture seule, append-only en base) */
@Injectable()
export class TenantAuditService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Vérification complète de l'intégrité du journal (sceaux chaînés + empreintes) ; le
   * résultat est lui-même journalisé.
   */
  async verifyIntegrity(): Promise<AuditIntegrity> {
    const actor = currentTenantActor();
    const report = await verifyTenantAudit(this.prisma.client, actor.tenantId);
    await this.db.run((tx) =>
      recordUserAudit(tx, actor.tenantId, {
        module: 'core',
        action: 'audit.integrity_verified',
        outcome: report.status === 'VERIFIED' ? 'SUCCESS' : 'FAILURE',
        after: { status: report.status, seals: report.seals, issues: report.issues.length },
      }),
    );
    return report;
  }

  async list(query: z.infer<typeof tenantAuditQuerySchema>): Promise<CursorPage<TenantAuditEntry>> {
    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: { startsWith: query.action } } : {}),
      ...(query.outcome ? { outcome: query.outcome } : {}),
      ...(query.from || query.to
        ? {
            occurredAt: {
              ...(query.from ? { gte: dayToDate(query.from) } : {}),
              ...(query.to ? { lt: new Date(dayToDate(query.to).getTime() + 86_400_000) } : {}),
            },
          }
        : {}),
    };
    return this.db.run(async (tx) => {
      const rows = await tx.auditLog.findMany({ ...cursorArgs(query, 'occurredAt'), where });
      const actorIds = [
        ...new Set(rows.map((r) => r.actorUserId).filter((v): v is string => v !== null)),
      ];
      const actors = new Map(
        (
          await tx.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, email: true },
          })
        ).map((u) => [u.id, u.email]),
      );
      return toCursorPage(rows, query.limit, (r) => ({
        id: r.id,
        occurredAt: r.occurredAt.toISOString(),
        actorType: r.actorType,
        // Les actions de l'éditeur (support) n'exposent pas l'identité de l'intervenant
        actorEmail:
          r.actorType === 'USER' && r.actorUserId ? (actors.get(r.actorUserId) ?? null) : null,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        outcome: r.outcome,
        ip: r.ip,
        beforeData: r.beforeData ?? null,
        afterData: r.afterData ?? null,
      }));
    });
  }
}
