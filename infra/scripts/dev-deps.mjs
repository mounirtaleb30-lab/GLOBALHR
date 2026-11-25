#!/usr/bin/env node
/**
 * Dépendances Docker du poste de développement (ADR-080) — `pnpm dev:deps [--configure] [--down]`
 *  - identifiants MinIO et mot de passe Redis générés une fois dans le coffre (.secrets) ;
 *  - `docker compose -f infra/compose/docker-compose.dev.yml up -d` (identifiants passés par
 *    l'environnement du processus, jamais sur la ligne de commande ni dans un fichier) ;
 *  - `--configure` : branche l'application dessus (.env : stockage, antivirus, e-mails ;
 *    coffre : REDIS_URL et identifiants S3) ;
 *  - `--db` (ADR-081) : démarre AUSSI le PostgreSQL du poste (profil `db`, port 5433), avec
 *    les mots de passe GHR_*_PASSWORD du coffre (POSTGRES_SUPERUSER_PASSWORD généré une fois).
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../..');
const { readVault, writeVault } = await import(
  pathToFileURL(join(root, 'packages/server-kit/dist/secrets.js')).href
);
const args = new Set(process.argv.slice(2));
const file = join(root, 'infra/compose/docker-compose.dev.yml');

const vault = readVault(root) ?? {};
const next = { ...vault };
next.STORAGE_S3_ACCESS_KEY ??= `ghrdev${randomBytes(6).toString('hex')}`;
next.STORAGE_S3_SECRET_KEY ??= randomBytes(24).toString('base64url');
next.REDIS_PASSWORD ??= randomBytes(24).toString('base64url');
if (args.has('--db')) {
  for (const k of [
    'GHR_OWNER_PASSWORD',
    'GHR_APP_PASSWORD',
    'GHR_WORKER_PASSWORD',
    'GHR_BACKUP_PASSWORD',
    'GHR_PLATFORM_PASSWORD',
    'POSTGRES_SUPERUSER_PASSWORD',
  ])
    next[k] ??= randomBytes(24).toString('base64url');
}
if (args.has('--configure')) {
  next.REDIS_URL = `redis://:${encodeURIComponent(next.REDIS_PASSWORD)}@127.0.0.1:6379`;
}
if (JSON.stringify(next) !== JSON.stringify(vault)) writeVault(root, next);

const env = {
  ...process.env,
  STORAGE_S3_ACCESS_KEY: next.STORAGE_S3_ACCESS_KEY,
  STORAGE_S3_SECRET_KEY: next.STORAGE_S3_SECRET_KEY,
  REDIS_PASSWORD: next.REDIS_PASSWORD,
  ...(args.has('--db')
    ? Object.fromEntries(
        Object.entries(next).filter(([k]) =>
          /^(GHR_w+_PASSWORD|POSTGRES_SUPERUSER_PASSWORD)$/.test(k),
        ),
      )
    : {}),
};
const compose = (...a) =>
  spawnSync('docker', ['compose', '-f', file, ...a], { env, stdio: 'inherit', shell: false });
const profile = args.has('--db') ? ['--profile', 'db'] : [];
const res = args.has('--down') ? compose(...profile, 'down') : compose(...profile, 'up', '-d');
if (res.status !== 0) process.exit(res.status ?? 1);

if (args.has('--configure')) {
  const envFile = join(root, '.env');
  let text = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  const set = (key, value) => {
    const line = new RegExp(`^${key}=.*$`, 'm');
    text = line.test(text)
      ? text.replace(line, `${key}=${value}`)
      : `${text.replace(/\n?$/, '\n')}${key}=${value}\n`;
  };
  set('STORAGE_S3_ENDPOINT', 'http://127.0.0.1:9000');
  set('STORAGE_S3_FORCE_PATH_STYLE', 'true');
  set('ANTIVIRUS_MODE', 'clamav');
  set('CLAMAV_HOST', '127.0.0.1');
  set('CLAMAV_PORT', '3310');
  set('MAIL_TRANSPORT', 'smtp');
  set('MAIL_SMTP_HOST', '127.0.0.1');
  set('MAIL_SMTP_PORT', '1025');
  set('MAIL_SMTP_REQUIRE_TLS', 'false');
  // Les variables vides du .env masqueraient celles du coffre
  text = text.replace(
    /^REDIS_URL=\s*$/m,
    '# REDIS_URL : dans le coffre chiffré (pnpm secrets list)',
  );
  writeFileSync(envFile, text);
  console.log('Application branchée sur MinIO, ClamAV, Redis et Mailpit (redémarrez pnpm dev).');
}
