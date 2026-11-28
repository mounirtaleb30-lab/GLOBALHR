#!/usr/bin/env node
/**
 * Base de la DÉMO en ligne (ADR-087) : `ghr_demo`, sur le même serveur que la base de
 * développement mais séparée d'elle (mêmes rôles PostgreSQL). Les URL sont dérivées de celles
 * du coffre (`ghr_dev` → `ghr_demo`) ; aucune valeur secrète n'est affichée.
 *
 *   pnpm demo:db create        crée la base (rôle propriétaire, droit CREATEDB) et ses accès
 *   pnpm demo:db sync          migrations + référentiels (à lancer AVANT de pousser une migration)
 *   pnpm demo:db seed-demo     données de démonstration fictives (Groupe Atlas, Beta Industries)
 *   pnpm demo:db superadmin --email a@b.ma --name "Nom"
 *                              compte SuperAdmin de la démo : mot de passe temporaire affiché
 *                              UNE fois, dans ce terminal seulement
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEV_DB = 'ghr_dev';
const DEMO_DB = 'ghr_demo';
const root = resolve(import.meta.dirname, '../..');
const { readVault } = await import(
  pathToFileURL(join(root, 'packages/server-kit/dist/secrets.js')).href
);
const vault = readVault(root) ?? {};

/** URL du coffre pointant vers la base de démonstration (refus si ce n'est pas ghr_dev) */
function demoUrl(name) {
  const value = vault[name] ?? process.env[name];
  if (!value) {
    console.error(`Absent du coffre : ${name}`);
    process.exit(1);
  }
  const url = new URL(value);
  if (url.pathname !== `/${DEV_DB}`) {
    console.error(`${name} ne vise pas ${DEV_DB} : base de démonstration non dérivable.`);
    process.exit(1);
  }
  url.pathname = `/${DEMO_DB}`;
  return url.toString();
}

const run = (args, env) => {
  const res = spawnSync('pnpm', args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...env },
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
};

const [command, ...rest] = process.argv.slice(2);
switch (command) {
  case 'create': {
    const require = createRequire(join(root, 'packages/database/package.json'));
    const pg = require('pg');
    const url = new URL(vault.DATABASE_MIGRATION_URL);
    const ca = url.searchParams.get('sslrootcert');
    for (const k of [...url.searchParams.keys()])
      if (k.startsWith('ssl')) url.searchParams.delete(k);
    const client = new pg.Client({
      connectionString: url.toString(),
      ...(ca ? { ssl: { ca: readFileSync(ca, 'utf8'), rejectUnauthorized: true } } : {}),
    });
    await client.connect();
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [DEMO_DB]);
    if (exists.rowCount) {
      console.log(`${DEMO_DB} existe déjà.`);
    } else {
      await client.query(
        `CREATE DATABASE ${DEMO_DB} OWNER ghr_owner ENCODING 'UTF8' TEMPLATE template0`,
      );
      console.log(`${DEMO_DB} créée.`);
    }
    // Mêmes accès que les bases applicatives (infra/postgres/setup-roles.sql)
    await client.query(`REVOKE ALL ON DATABASE ${DEMO_DB} FROM PUBLIC`);
    await client.query(
      `GRANT CONNECT, TEMPORARY ON DATABASE ${DEMO_DB} TO ghr_app, ghr_worker, ghr_platform`,
    );
    await client.query(`GRANT CONNECT ON DATABASE ${DEMO_DB} TO ghr_backup`);
    await client.end();
    console.log('Accès accordés : ghr_app, ghr_worker, ghr_platform (connexion), ghr_backup.');
    break;
  }
  case 'sync':
    run(['--filter', '@ghr/database', 'run', 'sync'], {
      DATABASE_MIGRATION_URL: demoUrl('DATABASE_MIGRATION_URL'),
    });
    break;
  case 'seed-demo':
    run(['--filter', '@ghr/database', 'run', 'seed'], {
      DATABASE_MIGRATION_URL: demoUrl('DATABASE_MIGRATION_URL'),
      SEED_DEMO: 'true',
    });
    break;
  case 'superadmin':
    run(['--filter', '@ghr/api', 'run', 'platform:user', 'create', ...rest], {
      PLATFORM_DATABASE_URL: demoUrl('PLATFORM_DATABASE_URL'),
    });
    break;
  default:
    console.error('Usage : pnpm demo:db <create|sync|seed-demo|superadmin --email … --name …>');
    process.exit(1);
}
