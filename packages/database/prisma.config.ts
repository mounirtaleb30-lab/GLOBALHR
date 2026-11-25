/**
 * Configuration Prisma CLI (migrations, génération, seeds).
 *
 * Les migrations s'exécutent avec le rôle PROPRIÉTAIRE (ghr_owner) via DATABASE_MIGRATION_URL.
 * L'application (API / worker) n'utilise jamais ce rôle : elle se connecte avec ghr_app / ghr_worker,
 * soumis à la Row Level Security (cf. docs/04-architecture-multi-tenant.md §4).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { defineConfig } from 'prisma/config';

// Environnement, puis secrets (fichiers `_FILE`, .env, coffre local chiffré — ADR-080), SANS
// écraser les variables déjà définies (ex. tests qui ciblent ghr_test). @ghr/server-kit peut ne
// pas être encore compilé (installation neuve : `prisma generate` passe avant les builds) : le
// .env seul suffit alors (la génération du client n'utilise aucune connexion).
try {
  const { loadWorkspaceEnv } = await import('@ghr/server-kit');
  loadWorkspaceEnv(import.meta.dirname);
} catch {
  const rootEnv = resolve(import.meta.dirname, '../../.env');
  if (existsSync(rootEnv)) {
    for (const [key, value] of Object.entries(parseEnv(readFileSync(rootEnv, 'utf8')))) {
      process.env[key] ??= value;
    }
  }
}

export default defineConfig({
  schema: 'prisma/schema',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env['DATABASE_MIGRATION_URL'] ?? '',
    shadowDatabaseUrl: process.env['DATABASE_SHADOW_URL'],
  },
});
