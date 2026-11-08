import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

/** Charge le .env racine sans écraser les variables déjà définies (CI). */
export function loadRootEnv(): void {
  const file = resolve(import.meta.dirname, '../../../.env');
  if (!existsSync(file)) return;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
    process.env[key] ??= value;
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not defined — run infra/scripts/db-setup.(ps1|sh) first`);
  }
  return value;
}
