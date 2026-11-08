import { ErrorCode, type OrgRule, type PermissionCode } from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { companyFilter } from '../../core/authorization/capabilities.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import {
  ConflictError,
  DomainError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../core/errors/domain-error.js';

/** Date ISO `YYYY-MM-DD` ↔ colonne `date` (minuit UTC ; sessions PostgreSQL en UTC) */
export const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
export const toIso = (d: Date) => d.toISOString().slice(0, 10);
export const toIsoOrNull = (d: Date | null) => (d ? toIso(d) : null);
export const todayIso = () => new Date().toISOString().slice(0, 10);

/** Règle de structure enfreinte : code stable traduit par le client web */
export const orgViolation = (rule: OrgRule, message: string) =>
  new DomainError(ErrorCode.ORG_STRUCTURE_VIOLATION, 422, message, [
    { path: '', code: rule, message },
  ]);

/** Fuseau horaire IANA réellement connu du moteur */
export function assertTimezone(timezone: string | undefined): void {
  if (timezone === undefined) return;
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw orgViolation('INVALID_TIMEZONE', `Unknown time zone: ${timezone}`);
  }
}

/** Fin de période postérieure au début (contrainte CHECK traduite en erreur lisible) */
export function assertPeriod(validFrom: Date, validTo: string | null | undefined): void {
  if (validTo && toDate(validTo) <= validFrom) {
    throw new ValidationFailedError([
      { path: 'validTo', code: 'too_small', message: 'The end date must follow the start date.' },
    ]);
  }
}

/**
 * Filtre des sociétés visibles pour une permission SOUMISE AU PÉRIMÈTRE (ABAC) ;
 * `null` : aucune société visible.
 */
export function visibleCompaniesWhere(permission: PermissionCode): Prisma.CompanyWhereInput | null {
  const filter = companyFilter(currentTenantActor().capabilities.scopesFor(permission));
  if (filter.kind === 'none') return null;
  if (filter.kind === 'all') return {};
  return {
    OR: [
      ...(filter.countryCodes.length ? [{ countryCode: { in: filter.countryCodes } }] : []),
      ...(filter.companyIds.length ? [{ id: { in: filter.companyIds } }] : []),
    ],
  };
}

/** Société visible (sinon 404 : son existence n'est pas révélée) */
export async function visibleCompany(
  tx: TenantTransaction,
  companyId: string,
  permission: PermissionCode | null,
) {
  const where = permission ? visibleCompaniesWhere(permission) : {};
  const company = where
    ? await tx.company.findFirst({ where: { AND: [{ id: companyId }, where] } })
    : null;
  if (!company) throw new ResourceNotFoundError();
  return company;
}

/** Société en vigueur sur toute la période demandée (création d'un objet rattaché) */
export function assertCompanyActive(
  company: { validFrom: Date; validTo: Date | null },
  from: Date,
): void {
  if (from < company.validFrom || (company.validTo && from >= company.validTo)) {
    throw orgViolation('COMPANY_INACTIVE', 'The company is not active at this date.');
  }
}

/** Code déjà utilisé (contrainte d'unicité) → 409 */
export async function uniqueCode<T>(fn: () => Promise<T>, what: string): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError(`${what} with this code already exists.`);
    }
    throw error;
  }
}
