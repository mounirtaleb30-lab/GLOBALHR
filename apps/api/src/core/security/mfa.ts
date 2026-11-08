import { randomInt } from 'node:crypto';
import { randomToken } from './crypto.js';

/** Paramètres communs aux parcours de connexion (éditeur et utilisateurs clients) */
export const CHALLENGE_TTL_MINUTES = 5;
export const CHALLENGE_MAX_ATTEMPTS = 5;
export const RECOVERY_CODE_COUNT = 10;
export const MFA_ISSUER = 'GLOBAL HR PLATFORM';

const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Code de secours à usage unique, format xxxxx-xxxxx (sans caractères ambigus) */
export function generateRecoveryCode(): string {
  const pick = () =>
    Array.from({ length: 5 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join(
      '',
    );
  return `${pick()}-${pick()}`;
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, generateRecoveryCode);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Jeton opaque d'un utilisateur client : « <tenantId>.<aléa 256 bits> ». Le préfixe permet
 * de positionner le contexte RLS du tenant AVANT la recherche (jamais de balayage
 * inter-tenant) ; seul le hash du jeton complet est stocké.
 */
export function newTenantToken(tenantId: string): string {
  return `${tenantId}.${randomToken()}`;
}

export function tenantOfToken(token: string | undefined): string | null {
  if (!token) return null;
  const tenantId = token.split('.', 1)[0] ?? '';
  return UUID.test(tenantId) && token.length > tenantId.length + 20 ? tenantId : null;
}
