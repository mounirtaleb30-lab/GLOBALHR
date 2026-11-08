import type { TenantTransaction } from '@ghr/database';

const current = (day: Date) => ({
  validFrom: { lte: day },
  OR: [{ validTo: null }, { validTo: { gt: day } }],
});

/**
 * Validateurs hiérarchiques (ADR-054) : N+1 = manager de l'affectation EN VIGUEUR de l'emploi,
 * N+2 = manager de ce manager ; l'utilisateur retenu est le compte lié au dossier du manager,
 * s'il est actif. Aucun manager trouvé : liste vide (escalade, sinon refus — jamais
 * d'attribution arbitraire).
 */
export async function managersOfEmployment(
  tx: TenantTransaction,
  employmentId: string,
  level: 1 | 2,
  day: Date,
): Promise<string[]> {
  let employment: string | null = employmentId;
  for (let i = 0; i < level && employment; i++) {
    const assignment: { managerEmploymentId: string | null } | null =
      await tx.employeeAssignment.findFirst({
        where: { employmentId: employment, ...current(day) },
        select: { managerEmploymentId: true },
      });
    employment = assignment?.managerEmploymentId ?? null;
  }
  if (!employment) return [];
  const manager = await tx.employment.findUnique({
    where: { id: employment },
    select: { employee: { select: { user: { select: { id: true, status: true } } } } },
  });
  const user = manager?.employee.user;
  return user?.status === 'ACTIVE' ? [user.id] : [];
}

/** Emploi principal en cours du dossier lié à un utilisateur (null : aucun dossier) */
export async function primaryEmploymentOfUser(
  tx: TenantTransaction,
  userId: string,
  day: Date,
): Promise<string | null> {
  const employment = await tx.employment.findFirst({
    where: {
      employee: { userId },
      hireDate: { lte: day },
      OR: [{ terminationDate: null }, { terminationDate: { gt: day } }],
    },
    orderBy: [{ isPrimary: 'desc' }, { hireDate: 'asc' }],
    select: { id: true },
  });
  return employment?.id ?? null;
}
