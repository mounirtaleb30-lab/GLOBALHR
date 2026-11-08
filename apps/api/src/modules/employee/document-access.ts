import type { PermissionCode } from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { employeeWhere } from './employee-scope.js';

/**
 * Lecture d'un document selon SA confidentialité (ADR-055) : même règle que les champs du
 * dossier (ADR-053) — C1 avec `read`, C2 avec `read_sensitive`, C3 avec `read_restricted`,
 * chaque fois dans le périmètre de la permission correspondante.
 */
export const DOCUMENT_READ_PERMISSION = {
  C1: 'employee.record:read',
  C2: 'employee.record:read_sensitive',
  C3: 'employee.record:read_restricted',
} as const satisfies Record<'C1' | 'C2' | 'C3', PermissionCode>;

export type DocumentLevel = keyof typeof DOCUMENT_READ_PERMISSION;

/** Clause des documents lisibles par l'utilisateur ; `null` : aucun */
export async function readableDocumentsWhere(
  tx: TenantTransaction,
): Promise<Prisma.EmployeeDocumentWhereInput | null> {
  const clauses: Prisma.EmployeeDocumentWhereInput[] = [];
  for (const level of ['C1', 'C2', 'C3'] as const) {
    const scope = await employeeWhere(tx, DOCUMENT_READ_PERMISSION[level]);
    if (scope) clauses.push({ confidentiality: level, employee: scope });
  }
  return clauses.length ? { OR: clauses } : null;
}
