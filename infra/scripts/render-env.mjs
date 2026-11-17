#!/usr/bin/env node
/**
 * Prépare les variables SECRÈTES des services Render (API, worker) à partir du .env du poste :
 *   node infra/scripts/render-env.mjs
 * Écrit `.env.render` à la racine (non versionné : .gitignore exclut `.env.*`) ; aucune valeur
 * n'est affichée. Les URL de base gardent les comptes restreints (ghr_app, ghr_platform,
 * ghr_worker) et la base ghr_dev ; le certificat local (sslrootcert=C:/…) est remplacé par
 * `__DB_CA__`, que infra/deploy/start.mjs résout au démarrage à partir de
 * DATABASE_CA_CERT_BASE64 (contenu du certificat de l'autorité Aiven, encodé en base64).
 * Les clés (JWT, chiffrement) sont celles du poste : la même base doit rester déchiffrable.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '../..');
const env = parseEnv(readFileSync(resolve(root, '.env'), 'utf8'));

const remote = (key) => {
  const value = env[key];
  if (!value) throw new Error(`${key} est absent du .env`);
  const url = new URL(value);
  if (['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error(`${key} vise une base locale : l'API hébergée doit utiliser la base Aiven`);
  }
  if (url.username === 'avnadmin' || url.username === 'postgres') {
    throw new Error(`${key} utilise un compte administrateur : comptes restreints seulement`);
  }
  url.searchParams.set('sslmode', 'verify-full');
  url.searchParams.set('sslrootcert', '__DB_CA__');
  return url.toString().replace(encodeURIComponent('__DB_CA__'), '__DB_CA__');
};

const caFile = resolve(root, '.certs/aiven-ca.pem');
if (!existsSync(caFile)) throw new Error('Certificat .certs/aiven-ca.pem introuvable');

const values = {
  DATABASE_CA_CERT_BASE64: readFileSync(caFile).toString('base64'),
  DATABASE_URL: remote('DATABASE_URL'),
  PLATFORM_DATABASE_URL: remote('PLATFORM_DATABASE_URL'),
  WORKER_DATABASE_URL: remote('WORKER_DATABASE_URL'),
  AUTH_JWT_PRIVATE_KEY: env['AUTH_JWT_PRIVATE_KEY'],
  PLATFORM_ENCRYPTION_KEY: env['PLATFORM_ENCRYPTION_KEY'],
};
for (const [key, value] of Object.entries(values)) {
  if (!value) throw new Error(`${key} est absent du .env`);
}

const out = [
  '# Variables SECRETES des services Render (ghr-api, ghr-worker) - NE PAS VERSIONNER.',
  '# ghr-api    : DATABASE_CA_CERT_BASE64, DATABASE_URL, PLATFORM_DATABASE_URL,',
  '#              AUTH_JWT_PRIVATE_KEY, PLATFORM_ENCRYPTION_KEY',
  '# ghr-worker : DATABASE_CA_CERT_BASE64, WORKER_DATABASE_URL',
  ...Object.entries(values).map(([k, v]) => `${k}=${v}`),
  '',
].join('\n');
writeFileSync(resolve(root, '.env.render'), out, { mode: 0o600 });
console.log(`.env.render écrit (${Object.keys(values).length} variables, valeurs non affichées).`);
