import { resolve } from 'node:path';
import { loadWorkspaceEnv } from '@ghr/server-kit';

export const ROOT = resolve(import.meta.dirname, '../..');

/**
 * Variables du .env racine et du coffre de secrets (ADR-080), sans écraser l'environnement :
 * la CI reste prioritaire
 */
export function rootEnv(): Record<string, string> {
  loadWorkspaceEnv(ROOT);
  return { ...(process.env as Record<string, string>) };
}

export const E2E_API_PORT = 4400;
export const E2E_WEB_PORT = 3400;
export const E2E_WEB_URL = `http://localhost:${E2E_WEB_PORT}`;
/** Doublures du stockage S3 et de clamd (démarrées par global-setup) */
export const E2E_S3_PORT = 4490;
export const E2E_CLAMD_PORT = 4491;
