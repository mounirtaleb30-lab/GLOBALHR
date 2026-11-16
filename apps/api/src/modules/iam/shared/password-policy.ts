import type { TenantTransaction } from '@ghr/database';
import {
  hashPassword,
  passwordPolicyViolations,
  verifyPassword,
} from '../../../core/security/password.js';

/** Politique appliquée tant que le client n'a pas enregistré la sienne (docs/07 §3) */
export const DEFAULT_SECURITY_POLICY = {
  passwordMinLength: 12,
  passwordHistoryCount: 5,
  requireMfaForPrivileged: true,
  requireMfaForAll: false,
  lockoutThreshold: 5,
  lockoutDurationMinutes: 15,
  sessionIdleTimeoutMinutes: 30,
  refreshTokenTtlHours: 8,
};
export type TenantSecurityPolicy = typeof DEFAULT_SECURITY_POLICY;

export async function tenantSecurityPolicy(
  tx: TenantTransaction,
  tenantId: string,
): Promise<TenantSecurityPolicy> {
  const row = await tx.securityPolicy.findUnique({ where: { tenantId } });
  return row ? { ...DEFAULT_SECURITY_POLICY, ...row } : DEFAULT_SECURITY_POLICY;
}

/**
 * Mot de passe CHOISI PAR L'UTILISATEUR : politique du client, différent du mot de passe
 * actuel et des N précédents (historique).
 */
export async function userPasswordViolations(
  tx: TenantTransaction,
  policy: TenantSecurityPolicy,
  p: { password: string; email: string; userId: string; currentHash: string | null },
): Promise<string[]> {
  const violations = passwordPolicyViolations({
    password: p.password,
    email: p.email,
    minLength: policy.passwordMinLength,
  });
  const previous = [
    ...(p.currentHash ? [p.currentHash] : []),
    ...(policy.passwordHistoryCount > 0
      ? (
          await tx.passwordHistory.findMany({
            where: { userId: p.userId },
            orderBy: { createdAt: 'desc' },
            take: policy.passwordHistoryCount,
            select: { passwordHash: true },
          })
        ).map((h) => h.passwordHash)
      : []),
  ];
  for (const hash of previous) {
    if (await verifyPassword(hash, p.password)) {
      violations.push('password was used recently');
      break;
    }
  }
  return violations;
}

/**
 * Enregistre le mot de passe choisi par l'utilisateur (historisé) : tout mot de passe
 * provisoire est levé, ainsi que le verrouillage temporaire.
 */
export async function storeUserPassword(
  tx: TenantTransaction,
  tenantId: string,
  userId: string,
  password: string,
): Promise<void> {
  const passwordHash = await hashPassword(password);
  await tx.user.update({
    where: { tenantId_id: { tenantId, id: userId } },
    data: {
      passwordHash,
      passwordChangedAt: new Date(),
      failedLoginCount: 0,
      lockedUntil: null,
      mustChangePassword: false,
      temporaryPasswordExpiresAt: null,
    },
  });
  await tx.passwordHistory.create({ data: { tenantId, userId, passwordHash } });
}
