import { ErrorCode, type TrainingRule } from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { companyFilter } from '../../core/authorization/capabilities.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { ConflictError, DomainError } from '../../core/errors/domain-error.js';

/** Règle de formation non respectée (règle dans errors[0].code) */
export const trainingViolation = (rule: TrainingRule, message: string, status = 422) =>
  new DomainError(ErrorCode.TRAINING_VIOLATION, status, message, [
    { path: '', code: rule, message },
  ]);

export const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;
export const num = (d: Prisma.Decimal | null | undefined) =>
  d === null || d === undefined ? null : Number(d);
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const toDay = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const utcToday = () => toDay(new Date().toISOString().slice(0, 10));

/** Sociétés couvertes par une permission (périmètre tenant, pays, société…) ; null : aucune */
export function companyWhere(permission: string): Prisma.CompanyWhereInput | null {
  const filter = companyFilter(currentTenantActor().capabilities.scopesFor(permission));
  if (filter.kind === 'all') return {};
  if (filter.kind === 'none') return null;
  return {
    OR: [{ countryCode: { in: filter.countryCodes } }, { id: { in: filter.companyIds } }],
  };
}

export function companyAllowed(permission: string, company: { id: string; countryCode: string }) {
  const filter = companyFilter(currentTenantActor().capabilities.scopesFor(permission));
  return (
    filter.kind === 'all' ||
    (filter.kind === 'some' &&
      (filter.countryCodes.includes(company.countryCode) || filter.companyIds.includes(company.id)))
  );
}

/** Nom affiché à date (version d'identité en vigueur ou prochaine) */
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
    module: 'training',
    action,
    entityType: entity.type,
    entityId: entity.id,
    after,
  });
}

/** Code déjà utilisé : conflit explicite */
export async function uniqueCode<T>(run: () => Promise<T>, message: string): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError(message);
    }
    throw error;
  }
}

/** Élément encore utilisé (clé étrangère) : suppression refusée */
export async function notInUse<T>(run: () => Promise<T>, message: string): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      throw new ConflictError(message);
    }
    throw error;
  }
}
