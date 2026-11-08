import type { TenantTransaction } from './tenant-context.js';

/**
 * Libre-service du collaborateur (ADR-060) : un compte relié à son dossier reçoit
 * automatiquement le rôle système « Collaborateur » (EMPLOYEE) limité au périmètre « soi-même »
 * — consulter son dossier, demander et suivre ses congés. L'attribution est RÉELLE (visible dans
 * les rôles de l'utilisateur, auditée, révocable), marquée `EMPLOYEE_LINK` ; seule celle-ci prend
 * fin quand le lien est retiré (une attribution manuelle n'est jamais touchée).
 *
 * Partagé par l'API (au moment de la liaison) et par la reprise des comptes déjà reliés.
 * L'audit est écrit par l'appelant (utilisateur ou SYSTEM).
 */
export const SELF_SERVICE_ROLE = 'EMPLOYEE';

const utcToday = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);

/** Attribution EN VIGUEUR du rôle libre-service avec le périmètre « soi-même » (toute origine) */
async function currentSelfService(tx: TenantTransaction, userId: string) {
  const today = utcToday();
  return tx.userRoleAssignment.findFirst({
    where: {
      userId,
      status: 'ACTIVE',
      role: { code: SELF_SERVICE_ROLE },
      validFrom: { lte: today },
      OR: [{ validTo: null }, { validTo: { gt: today } }],
      scopes: { some: { scopeType: 'SELF' } },
    },
    select: { id: true },
  });
}

/**
 * Accorde le libre-service à un compte relié à son dossier, s'il ne l'a pas déjà ; rien pour un
 * compte désactivé ou si le rôle système manque. Renvoie l'attribution créée (ou null).
 */
export async function grantSelfServiceTx(
  tx: TenantTransaction,
  tenantId: string,
  userId: string,
  grantedBy: string | null,
): Promise<{ assignmentId: string } | null> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
  if (!user || user.status === 'DISABLED') return null;
  const role = await tx.role.findFirst({
    where: { code: SELF_SERVICE_ROLE, isSystem: true, isActive: true },
    select: { id: true },
  });
  if (!role || (await currentSelfService(tx, userId))) return null;
  const assignment = await tx.userRoleAssignment.create({
    data: {
      tenantId,
      userId,
      roleId: role.id,
      validFrom: utcToday(),
      grantedBy,
      createdBy: grantedBy,
      status: 'ACTIVE',
      origin: 'EMPLOYEE_LINK',
    },
    select: { id: true },
  });
  await tx.assignmentScope.create({
    data: { tenantId, assignmentId: assignment.id, scopeType: 'SELF', createdBy: grantedBy },
  });
  return { assignmentId: assignment.id };
}

/**
 * Fin du libre-service AUTOMATIQUE d'un compte (lien retiré ou déplacé) : une attribution déjà
 * commencée prend fin aujourd'hui (historique conservé), une attribution future est supprimée.
 * Renvoie les attributions concernées.
 */
export async function endSelfServiceTx(
  tx: TenantTransaction,
  userId: string,
  updatedBy: string | null,
): Promise<string[]> {
  const today = utcToday();
  const rows = await tx.userRoleAssignment.findMany({
    where: {
      userId,
      origin: 'EMPLOYEE_LINK',
      OR: [{ validTo: null }, { validTo: { gt: today } }],
    },
    select: { id: true, validFrom: true },
  });
  for (const row of rows) {
    if (row.validFrom >= today) {
      await tx.assignmentScope.deleteMany({ where: { assignmentId: row.id } });
      await tx.userRoleAssignment.delete({ where: { id: row.id } });
    } else {
      await tx.userRoleAssignment.update({
        where: { id: row.id },
        data: { validTo: today, updatedBy },
      });
    }
  }
  return rows.map((r) => r.id);
}
