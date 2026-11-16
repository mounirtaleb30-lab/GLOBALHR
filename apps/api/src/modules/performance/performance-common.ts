import { ErrorCode, type PerformanceRule } from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { DomainError } from '../../core/errors/domain-error.js';

export const performanceViolation = (rule: PerformanceRule, message: string, status = 422) =>
  new DomainError(ErrorCode.PERFORMANCE_VIOLATION, status, message, [
    { path: '', code: rule, message },
  ]);

export const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const toDay = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const utcToday = () => toDay(new Date().toISOString().slice(0, 10));

export const namesAt = (at: Date) => ({
  where: { OR: [{ validTo: null }, { validTo: { gt: at } }] },
  orderBy: { validFrom: 'asc' as const },
  take: 1,
  select: { firstName: true, lastName: true, preferredName: true },
});
export const displayName = (
  p: { firstName: string; lastName: string; preferredName: string | null } | undefined,
) => (p ? `${p.preferredName ?? p.firstName} ${p.lastName}` : '—');

export function audit(
  tx: TenantTransaction,
  action: string,
  entity: { type: string; id: string },
  after: unknown,
) {
  return recordUserAudit(tx, currentTenantActor().tenantId, {
    module: 'performance',
    action,
    entityType: entity.type,
    entityId: entity.id,
    after,
  });
}
