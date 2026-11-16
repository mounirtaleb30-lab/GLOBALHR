import { ErrorCode } from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { DomainError } from '../../core/errors/domain-error.js';

/**
 * Pays couverts par une permission de paie : les règles de paie sont celles d'un PAYS.
 * Périmètre tenant : tous ; pays : ce pays ; société, établissement ou unité : le pays de leur
 * société. `null` : aucun (permission absente). Les autres périmètres (équipe, soi) n'ouvrent rien.
 */
export async function allowedCountries(
  tx: TenantTransaction,
  permission: string,
): Promise<'ALL' | Set<string>> {
  const scopes = currentTenantActor().capabilities.scopesFor(permission);
  if (scopes.some((s) => s.type === 'TENANT')) return 'ALL';
  const countries = new Set<string>();
  const companies = new Set<string>();
  for (const s of scopes) {
    if (s.type === 'COUNTRY' && s.refCode) countries.add(s.refCode);
    if (s.type === 'COMPANY' && s.refId) companies.add(s.refId);
    if ((s.type === 'ESTABLISHMENT' || s.type === 'ORG_UNIT_TREE') && s.companyId) {
      companies.add(s.companyId);
    }
  }
  if (companies.size) {
    const rows = await tx.company.findMany({
      where: { id: { in: [...companies] } },
      select: { countryCode: true },
    });
    for (const row of rows) countries.add(row.countryCode);
  }
  return countries;
}

export async function countryAllowed(
  tx: TenantTransaction,
  permission: string,
  countryCode: string,
): Promise<boolean> {
  const allowed = await allowedCountries(tx, permission);
  return allowed === 'ALL' || allowed.has(countryCode);
}

/**
 * Séparation des tâches : personne ne saisit ses propres éléments de paie (salaire, primes,
 * variables du mois) — une autre personne habilitée doit le faire.
 */
export async function assertNotOwnPayroll(tx: TenantTransaction, employeeId: string) {
  const employee = await tx.employee.findUnique({
    where: { id: employeeId },
    select: { userId: true },
  });
  if (employee?.userId && employee.userId === currentTenantActor().userId) {
    throw new DomainError(
      ErrorCode.SOD_VIOLATION,
      403,
      'You cannot change your own pay data: another authorized person must do it.',
    );
  }
}
