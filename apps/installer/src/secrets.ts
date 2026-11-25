import { generateKeyPairSync, randomBytes } from 'node:crypto';

/**
 * Secrets de la pile (ADR-080 / ADR-081), générés une fois par installation, PROPRES à cette
 * installation. Transmis à Docker Compose par l'environnement de la commande (source
 * `environment` des secrets) : aucun fichier de secret sur l'hôte.
 */
export const STACK_SECRET_NAMES = [
  'postgres_password',
  'ghr_owner_password',
  'ghr_app_password',
  'ghr_worker_password',
  'ghr_platform_password',
  'ghr_backup_password',
  'redis_password',
  's3_access_key',
  's3_secret_key',
  'grafana_admin_password',
  'backup_encryption_key',
  'auth_jwt_private_key',
  'platform_encryption_key',
] as const;

/** Secrets dérivés (URL de connexion) et fournis (SMTP, jeton du registre) */
export const DERIVED_SECRET_NAMES = [
  'database_url',
  'worker_database_url',
  'database_migration_url',
  'platform_database_url',
  'backup_database_url',
  'redis_url',
  'redis_exporter_passwords',
  'mail_smtp_password',
] as const;

export type SecretName =
  (typeof STACK_SECRET_NAMES)[number] | (typeof DERIVED_SECRET_NAMES)[number];

const password = () => randomBytes(24).toString('base64url');

const GENERATORS: Record<(typeof STACK_SECRET_NAMES)[number], () => string> = {
  postgres_password: password,
  ghr_owner_password: password,
  ghr_app_password: password,
  ghr_worker_password: password,
  ghr_platform_password: password,
  ghr_backup_password: password,
  redis_password: password,
  s3_access_key: () => `ghr${randomBytes(8).toString('hex')}`,
  s3_secret_key: password,
  grafana_admin_password: password,
  backup_encryption_key: () => randomBytes(32).toString('base64'),
  auth_jwt_private_key: () =>
    Buffer.from(
      generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    ).toString('base64'),
  platform_encryption_key: () => randomBytes(32).toString('base64'),
};

/** Complète les secrets manquants (jamais de remplacement d'un secret existant) */
export function ensureSecrets(existing: Record<string, string>): Record<string, string> {
  const s: Record<string, string> = { ...existing };
  for (const name of STACK_SECRET_NAMES) s[name] ||= GENERATORS[name]();
  const db = (role: string) =>
    `postgresql://ghr_${role}:${encodeURIComponent(s[`ghr_${role}_password`]!)}@postgres:5432/ghr_dev`;
  s['database_url'] = db('app');
  s['worker_database_url'] = db('worker');
  s['database_migration_url'] = db('owner');
  s['platform_database_url'] = db('platform');
  s['backup_database_url'] = db('backup');
  s['redis_url'] = `redis://:${encodeURIComponent(s['redis_password']!)}@redis:6379`;
  s['redis_exporter_passwords'] = JSON.stringify({ 'redis://redis:6379': s['redis_password'] });
  s['mail_smtp_password'] ??= '';
  return s;
}

/** Variable d'environnement qui porte un secret pour Docker Compose */
export const secretEnvName = (name: string) => `GHR_SECRET_${name.toUpperCase()}`;

export function composeEnv(secrets: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(secrets)
      .filter(([k]) => !k.startsWith('registry_'))
      .map(([k, v]) => [secretEnvName(k), v]),
  );
}
