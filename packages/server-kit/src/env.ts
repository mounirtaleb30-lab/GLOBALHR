import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { z } from 'zod';
import { loadSecretFiles, loadVaultSecrets } from './secrets.js';

/** Remonte l'arborescence jusqu'à la racine du monorepo (pnpm-workspace.yaml) */
export function findWorkspaceRoot(start: string = process.cwd()): string | undefined {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/**
 * Charge le fichier .env de la racine du monorepo SANS écraser les variables déjà
 * présentes (les variables du système / de la CI / de Docker sont prioritaires).
 * Absent en production conteneurisée : la configuration vient alors de l'environnement.
 */
export function loadWorkspaceEnv(start?: string): string | undefined {
  // Secrets Docker / Kubernetes (`NOM_FILE`) : avant tout, prioritaires sur .env (ADR-080)
  loadSecretFiles();
  const root = findWorkspaceRoot(start);
  if (!root) return undefined;
  const file = join(root, '.env');
  if (existsSync(file)) {
    for (const [key, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
      process.env[key] ??= value;
    }
  }
  // Coffre local chiffré du poste de développement (.secrets/vault.json)
  loadVaultSecrets(root);
  return existsSync(file) ? file : undefined;
}

export class ConfigValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigValidationError';
  }
}

/**
 * Valide l'environnement avec un schéma Zod. Échoue AU DÉMARRAGE avec la liste des
 * variables invalides (sans jamais afficher leurs valeurs : elles peuvent être secrètes).
 */
export function parseConfig<T extends z.ZodType>(
  schema: T,
  source: NodeJS.ProcessEnv = process.env,
): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new ConfigValidationError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return result.data;
}

/** Booléen d'environnement : "true" / "false" / "1" / "0" */
export const envBoolean = (defaultValue: boolean) =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((v) => (v === undefined || v === '' ? defaultValue : v === 'true' || v === '1'));

/** URL PostgreSQL obligatoire */
export const postgresUrl = z
  .string()
  .min(1)
  .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must be a postgresql:// URL');

/** Hôtes considérés comme locaux (poste de développement, conteneurs du docker-compose) */
const LOCAL_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'postgres',
  'host.docker.internal',
]);

/** Hôte d'une URL PostgreSQL local ? (garde-fou contre une base distante utilisée par erreur) */
export function isLocalDatabaseUrl(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** URL optionnelle : chaîne vide = non configuré */
export const optionalUrl = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => v === undefined || URL.canParse(v), 'must be a valid URL');
