import { SetMetadata } from '@nestjs/common';

export const AUTH_RATE_LIMIT_METADATA = 'ghr:auth-rate-limit';

/**
 * Applique la limite de débit stricte des routes d'authentification (par IP) :
 * AUTH_RATE_LIMIT_MAX requêtes / minute (10 par défaut) — protection contre le brute force,
 * en complément du verrouillage de compte.
 */
export const AuthRateLimited = () => SetMetadata(AUTH_RATE_LIMIT_METADATA, true);
