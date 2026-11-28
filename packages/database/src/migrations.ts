import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/** Dossier des migrations versionnées livré avec le package */
export const MIGRATIONS_DIR = resolve(import.meta.dirname, '..', 'prisma', 'migrations');

/** Noms des migrations attendues (triés), lus depuis le dossier versionné */
export function listExpectedMigrations(dir: string = MIGRATIONS_DIR): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{14}_/.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

export interface SchemaVersion {
  latestMigration: string | null;
  appliedCount: number;
}

export interface MigrationStatus {
  upToDate: boolean;
  expectedLatest: string | null;
  appliedLatest: string | null;
  pending: number;
  /**
   * Migrations appliquées que cette version ne connaît pas encore : la base a été migrée
   * AVANT le déploiement du code (pratique normale, migrations additives) — pas une panne.
   */
  ahead: number;
}

export function compareMigrations(applied: SchemaVersion, expected: string[]): MigrationStatus {
  const expectedLatest = expected.at(-1) ?? null;
  const pending = Math.max(0, expected.length - applied.appliedCount);
  const ahead =
    applied.latestMigration !== null &&
    expectedLatest !== null &&
    applied.latestMigration > expectedLatest
      ? Math.max(0, applied.appliedCount - expected.length)
      : 0;
  return {
    upToDate: pending === 0 && applied.latestMigration === expectedLatest,
    expectedLatest,
    appliedLatest: applied.latestMigration,
    pending,
    ahead,
  };
}
