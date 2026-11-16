import type { PermissionCode } from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import type { EffectiveScope } from '../../core/authorization/capabilities.js';
import type { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';

/** Affectation en vigueur à une date (périmètres « à date » : aujourd'hui) */
export const currentAssignment = (day: Date): Prisma.EmployeeAssignmentWhereInput => ({
  validFrom: { lte: day },
  OR: [{ validTo: null }, { validTo: { gt: day } }],
});

export const utcToday = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);

/**
 * Emplois de la ligne hiérarchique COMPLÈTE de l'utilisateur (N-1, N-2…) : CTE récursive sur
 * les affectations en vigueur ; UNION (et profondeur bornée) : terminaison garantie.
 */
async function managedEmploymentIds(tx: TenantTransaction, userId: string): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE mine AS (
      SELECT e.id FROM employments e JOIN employees p ON p.tenant_id = e.tenant_id AND p.id = e.employee_id
       WHERE p.user_id = ${userId}::uuid
    ), cur AS (
      SELECT employment_id, manager_employment_id FROM employee_assignments
       WHERE valid_from <= current_date AND (valid_to IS NULL OR valid_to > current_date)
    ), team (id, depth) AS (
      SELECT c.employment_id, 1 FROM cur c WHERE c.manager_employment_id IN (SELECT id FROM mine)
      UNION
      SELECT c.employment_id, t.depth + 1 FROM cur c JOIN team t ON c.manager_employment_id = t.id
       WHERE t.depth < 30
    )
    SELECT DISTINCT id FROM team`;
  return rows.map((r) => r.id);
}

/**
 * ScopeCompiler du dossier collaborateur (docs/05 §1.2, ADR-053) : chaque périmètre de la
 * permission devient une clause `where` ; leur UNION filtre listes, fiches et écritures.
 * `null` : aucun dossier accessible. Les populations n'accordent rien (échec fermé).
 */
export async function employeeWhere(
  tx: TenantTransaction,
  permission: PermissionCode,
): Promise<Prisma.EmployeeWhereInput | null> {
  const actor = currentTenantActor();
  const scopes: readonly EffectiveScope[] = actor.capabilities.scopesFor(permission);
  if (scopes.some((s) => s.type === 'TENANT')) return {};
  const day = utcToday();
  const ids = (type: EffectiveScope['type']) =>
    scopes.filter((s) => s.type === type && s.refId).map((s) => s.refId!);
  const viaAssignment = (
    where: Prisma.EmployeeAssignmentWhereInput,
  ): Prisma.EmployeeWhereInput => ({
    employments: { some: { assignments: { some: { AND: [currentAssignment(day), where] } } } },
  });
  const clauses: Prisma.EmployeeWhereInput[] = [];

  const countries = scopes.filter((s) => s.type === 'COUNTRY' && s.refCode).map((s) => s.refCode!);
  if (countries.length) {
    clauses.push({ employments: { some: { company: { countryCode: { in: countries } } } } });
  }
  if (ids('COMPANY').length)
    clauses.push({ employments: { some: { companyId: { in: ids('COMPANY') } } } });
  if (ids('ESTABLISHMENT').length) {
    clauses.push(viaAssignment({ establishmentId: { in: ids('ESTABLISHMENT') } }));
  }
  if (ids('ORG_UNIT_TREE').length) {
    // Table de fermeture : l'unité référencée et toute sa descendance
    clauses.push(
      viaAssignment({
        orgUnit: { ancestors: { some: { ancestorId: { in: ids('ORG_UNIT_TREE') } } } },
      }),
    );
  }
  if (scopes.some((s) => s.type === 'MANAGED_DIRECT')) {
    clauses.push(viaAssignment({ manager: { employee: { userId: actor.userId } } }));
  }
  if (scopes.some((s) => s.type === 'MANAGED_ALL')) {
    const team = await managedEmploymentIds(tx, actor.userId);
    if (team.length) clauses.push({ employments: { some: { id: { in: team } } } });
  }
  if (scopes.some((s) => s.type === 'SELF')) clauses.push({ userId: actor.userId });

  return clauses.length ? { OR: clauses } : null;
}

/** Parmi `employeeIds`, ceux accessibles pour la permission (niveau de lecture par dossier) */
export async function accessibleAmong(
  tx: TenantTransaction,
  permission: PermissionCode,
  employeeIds: readonly string[],
): Promise<Set<string>> {
  if (!employeeIds.length || !currentTenantActor().capabilities.has(permission)) return new Set();
  const where = await employeeWhere(tx, permission);
  if (!where) return new Set();
  const rows = await tx.employee.findMany({
    where: { AND: [{ id: { in: [...employeeIds] } }, where] },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

/**
 * Comptes actifs qui détiennent `permission` SUR ce collaborateur (périmètres compris) —
 * destinataires d'une notification « à valider » (ADR-066). Candidats : attributions actives
 * d'un rôle portant la permission ; chacun est ensuite évalué avec SES propres droits.
 */
export async function accessHolders(
  tx: TenantTransaction,
  capabilities: CapabilityService,
  permission: PermissionCode,
  employeeId: string,
  limit = 50,
): Promise<string[]> {
  const context = RequestContext.get();
  if (!context?.tenantId) return [];
  const today = utcToday();
  const rows = await tx.userRoleAssignment.findMany({
    where: {
      status: 'ACTIVE',
      validFrom: { lte: today },
      OR: [{ validTo: null }, { validTo: { gt: today } }],
      user: { status: 'ACTIVE' },
      role: { isActive: true, permissions: { some: { permissionCode: permission } } },
    },
    select: { userId: true },
  });
  const holders: string[] = [];
  for (const userId of [...new Set(rows.map((r) => r.userId))].slice(0, limit)) {
    const caps = await capabilities.load(context.tenantId, userId);
    if (!caps.has(permission)) continue;
    const allowed = await RequestContext.run(
      {
        ...context,
        userId,
        sessionId: context.sessionId ?? userId,
        tenantUser: { email: '', capabilities: caps },
      },
      () => accessibleAmong(tx, permission, [employeeId]),
    );
    if (allowed.has(employeeId)) holders.push(userId);
  }
  return holders;
}
