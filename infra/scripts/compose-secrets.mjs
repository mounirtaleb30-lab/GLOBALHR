#!/usr/bin/env node
/**
 * Secrets de la pile docker-compose (ADR-080) — un fichier par secret dans infra/secrets/
 * (jamais versionné), monté en lecture seule dans /run/secrets des conteneurs ; les
 * applications les lisent par les variables `NOM_FILE`. Valeurs aléatoires, PROPRES à cette
 * pile (distinctes du poste de développement et de toute autre base). Idempotent : un secret
 * existant n'est jamais remplacé (sauf --force NOM). Aucune valeur n'est affichée.
 *
 *   node infra/scripts/compose-secrets.mjs [--force NOM]
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const dir = join(root, 'infra/secrets');
mkdirSync(dir, { recursive: true });
const forced = new Set(process.argv.flatMap((a, i, all) => (all[i - 1] === '--force' ? [a] : [])));

const password = () => randomBytes(24).toString('base64url');
const read = (name) => readFileSync(join(dir, name), 'utf8');
const created = [];
const ensure = (name, generate) => {
  const file = join(dir, name);
  if (existsSync(file) && !forced.has(name)) return;
  writeFileSync(file, generate(), { mode: 0o600 });
  created.push(name);
};

// Mots de passe des rôles (infra/postgres/setup-roles.sql) et des services
for (const role of ['owner', 'app', 'worker', 'platform', 'backup']) {
  ensure(`ghr_${role}_password`, password);
}
ensure('postgres_password', password);
ensure('redis_password', password);
ensure('s3_access_key', () => `ghr${randomBytes(8).toString('hex')}`);
ensure('s3_secret_key', password);
ensure('grafana_admin_password', password);
// Chiffrement des sauvegardes (AES-256, openssl) — à conserver HORS de la machine aussi
ensure('backup_encryption_key', () => randomBytes(32).toString('base64'));
ensure('auth_jwt_private_key', () =>
  Buffer.from(
    generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  ).toString('base64'),
);
ensure('platform_encryption_key', () => randomBytes(32).toString('base64'));

// URL de connexion (composées à partir des mots de passe ci-dessus)
const db = (role) =>
  `postgresql://ghr_${role}:${encodeURIComponent(read(`ghr_${role}_password`))}@postgres:5432/ghr_dev`;
for (const [name, role] of [
  ['database_url', 'app'],
  ['worker_database_url', 'worker'],
  ['database_migration_url', 'owner'],
  ['platform_database_url', 'platform'],
  ['backup_database_url', 'backup'],
]) {
  ensure(name, () => db(role));
  if (forced.has(`ghr_${role}_password`)) {
    writeFileSync(join(dir, name), db(role), { mode: 0o600 });
  }
}
ensure('redis_exporter_passwords', () =>
  JSON.stringify({ 'redis://redis:6379': read('redis_password') }),
);
ensure('redis_url', () => `redis://:${encodeURIComponent(read('redis_password'))}@redis:6379`);

console.log(
  created.length
    ? `Secrets créés dans infra/secrets : ${created.join(', ')}`
    : 'Secrets déjà présents dans infra/secrets (aucun changement).',
);
