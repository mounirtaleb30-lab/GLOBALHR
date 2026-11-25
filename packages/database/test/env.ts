import { loadWorkspaceEnv } from '@ghr/server-kit';

/** Charge le .env racine et le coffre de secrets sans écraser les variables définies (CI). */
export function loadRootEnv(): void {
  loadWorkspaceEnv(import.meta.dirname);
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not defined — run infra/scripts/db-setup.(ps1|sh) first`);
  }
  return value;
}
