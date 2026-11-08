import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

export const ROOT = resolve(import.meta.dirname, '../..');

/** Variables du .env racine (sans écraser l'environnement : la CI reste prioritaire) */
export function rootEnv(): Record<string, string> {
  const file = resolve(ROOT, '.env');
  const parsed = existsSync(file)
    ? (parseEnv(readFileSync(file, 'utf8')) as Record<string, string>)
    : {};
  return { ...parsed, ...(process.env as Record<string, string>) };
}

export const E2E_API_PORT = 4400;
export const E2E_WEB_PORT = 3400;
export const E2E_WEB_URL = `http://localhost:${E2E_WEB_PORT}`;
/** Doublures du stockage S3 et de clamd (démarrées par global-setup) */
export const E2E_S3_PORT = 4490;
export const E2E_CLAMD_PORT = 4491;
