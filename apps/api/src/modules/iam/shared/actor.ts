import { ErrorCode, TENANT_ADMIN_ROLE } from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import type { CapabilitySet } from '../../../core/authorization/capabilities.js';
import type { TenantActor } from '../../../core/authorization/tenant-actor.js';
import { BusinessRuleError, ForbiddenError } from '../../../core/errors/domain-error.js';

export { type TenantActor, currentTenantActor } from '../../../core/authorization/tenant-actor.js';

/** Date du jour (UTC) au format des colonnes DATE */
export const todayDate = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);

/**
 * Séparation des tâches : un administrateur n'agit pas sur ses propres droits ou sa
 * propre sécurité (attributions, MFA, désactivation) — un second administrateur le fait.
 */
export function assertNotSelf(actor: TenantActor, targetUserId: string): void {
  if (actor.userId === targetUserId) {
    throw new BusinessRuleError(
      ErrorCode.SOD_VIOLATION,
      'This action cannot be performed on your own account.',
      403,
    );
  }
}

/**
 * Anti-escalade : on ne délègue que des permissions que l'on détient soi-même
 * (création / modification de rôle, attribution).
 */
export function assertCanDelegate(actor: TenantActor, permissions: readonly string[]): void {
  const missing = permissions.filter((p) => !actor.capabilities.has(p));
  if (missing.length > 0) {
    throw new ForbiddenError(
      `You cannot grant permissions you do not hold: ${missing.join(', ')}.`,
    );
  }
}

/**
 * Anti-escalade sur les personnes : on n'agit sur la sécurité d'un compte (désactivation,
 * MFA, sessions) que si l'on détient au moins toutes ses permissions — un gestionnaire
 * délégué ne peut pas neutraliser un administrateur plus puissant que lui.
 */
export function assertOutranks(actor: TenantActor, target: CapabilitySet): void {
  const missing = target.permissions.filter((p) => !actor.capabilities.has(p));
  if (missing.length > 0) {
    throw new ForbiddenError('This user holds permissions you do not have.');
  }
}

/**
 * Nombre d'utilisateurs ACTIFS détenant aujourd'hui le rôle TENANT_ADMIN sur tout le tenant,
 * en excluant éventuellement un utilisateur ou une attribution (simulation de l'opération).
 */
export async function countEffectiveAdmins(
  tx: TenantTransaction,
  exclude: { userId?: string; assignmentId?: string } = {},
): Promise<number> {
  const today = todayDate();
  const users = await tx.user.findMany({
    where: {
      status: 'ACTIVE',
      ...(exclude.userId ? { id: { not: exclude.userId } } : {}),
      roleAssignments: {
        some: {
          ...(exclude.assignmentId ? { id: { not: exclude.assignmentId } } : {}),
          status: 'ACTIVE',
          validFrom: { lte: today },
          OR: [{ validTo: null }, { validTo: { gt: today } }],
          role: { code: TENANT_ADMIN_ROLE, isActive: true },
          scopes: { some: { scopeType: 'TENANT' } },
        },
      },
    },
    select: { id: true },
  });
  return users.length;
}

/** Refuse l'opération si elle retirait le DERNIER administrateur actif du tenant */
export async function assertAdminsRemain(
  tx: TenantTransaction,
  exclude: { userId?: string; assignmentId?: string },
): Promise<void> {
  const [before, after] = [await countEffectiveAdmins(tx), await countEffectiveAdmins(tx, exclude)];
  if (before > 0 && after === 0) {
    throw new BusinessRuleError(
      ErrorCode.LAST_ADMIN,
      'The workspace must keep at least one active administrator.',
    );
  }
}
