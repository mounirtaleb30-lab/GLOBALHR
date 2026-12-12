#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/*
 * Édition de test Cloudflare (ADR-088) : base Neon + secrets du Worker `ghr-test`.
 * Tout vient du coffre local (`pnpm secrets set NOM`) ; aucune valeur secrète n'est affichée.
 *
 *   pnpm test-env db-setup     rôles ghr_*, base `ghr` et accès sur Neon (NEON_ADMIN_URL)
 *   pnpm test-env sync         migrations + référentiels (AVANT de déployer une migration)
 *   pnpm test-env seed-demo    données de démonstration fictives
 *   pnpm test-env superadmin --email a@b.ma --name "Nom"
 *                              compte SuperAdmin : mot de passe temporaire affiché UNE fois ici
 *   pnpm test-env secrets      secrets du Worker (bases, clés, adresse publique, stockage R2)
 *   pnpm test-env status       adresse publique et santé de l'application
 *
 * Coffre : NEON_ADMIN_URL (chaîne de connexion du propriétaire Neon), CLOUDFLARE_API_TOKEN,
 * CLOUDFLARE_ACCOUNT_ID. Les mots de passe des rôles et les clés de l'édition de test sont
 * générés une fois et rangés dans le coffre (préfixe CF_TEST_).
 */

// ── Constantes ──
const DB_NAME = 'ghr';
const WORKER_NAME = 'ghr-test';
const BUCKET = 'ghr-test-files';
const ROLES = {
  ghr_owner: 'CREATEDB',
  ghr_app: 'NOCREATEDB',
  ghr_worker: 'NOCREATEDB',
  ghr_platform: 'NOCREATEDB',
};
const CF_API = 'https://api.cloudflare.com/client/v4';

const root = resolve(import.meta.dirname, '../..');
const { readVault, writeVault } = await import(
  pathToFileURL(join(root, 'packages/server-kit/dist/secrets.js')).href
);
const vault = readVault(root) ?? {};

// ── Coffre ──
function need(name) {
  const value = (vault[name] ?? '').trim();
  if (!value) {
    console.error(`Absent du coffre : ${name} (pnpm secrets set ${name})`);
    process.exit(1);
  }
  return value;
}

/** Valeur générée une seule fois puis conservée dans le coffre */
function generated(name, make) {
  if (!vault[name]) {
    vault[name] = make();
    writeVault(root, vault);
  }
  return vault[name];
}

const rolePassword = (role) =>
  generated(`CF_TEST_PG_${role.slice(4).toUpperCase()}_PASSWORD`, () =>
    randomBytes(24).toString('base64url'),
  );

/** Hôte Neon DIRECT (sans « -pooler ») : migrations et options de session l'exigent */
function neonUrl(role, password, database = DB_NAME) {
  const url = new URL(need('NEON_ADMIN_URL'));
  url.hostname = url.hostname.replace('-pooler', '');
  url.username = role;
  url.password = password;
  url.pathname = `/${database}`;
  url.search = '?sslmode=verify-full';
  return url.toString();
}

const urlFor = (role) => neonUrl(role, rolePassword(role));

const run = (args, env) => {
  const res = spawnSync('pnpm', args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...env },
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
};

// ── Cloudflare ──
async function cf(path, init = {}) {
  const res = await fetch(`${CF_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${need('CLOUDFLARE_API_TOKEN')}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok && body.success !== false, status: res.status, body };
}

const cfErrors = (r) => (r.body.errors ?? []).map((e) => `${e.code} ${e.message}`).join('; ');

async function publicOrigin() {
  const r = await cf(`/accounts/${need('CLOUDFLARE_ACCOUNT_ID')}/workers/subdomain`);
  if (!r.ok || !r.body.result?.subdomain) {
    console.error(`Sous-domaine workers.dev introuvable (${r.status} ${cfErrors(r)}).`);
    process.exit(1);
  }
  return `https://${WORKER_NAME}.${r.body.result.subdomain}.workers.dev`;
}

/** Stockage R2 : seau créé si besoin ; identifiants S3 dérivés du jeton (doc. Cloudflare R2) */
async function r2Settings() {
  const account = need('CLOUDFLARE_ACCOUNT_ID');
  let bucket = await cf(`/accounts/${account}/r2/buckets/${BUCKET}`);
  if (!bucket.ok) {
    bucket = await cf(`/accounts/${account}/r2/buckets`, {
      method: 'POST',
      body: JSON.stringify({ name: BUCKET, locationHint: 'weur' }),
    });
  }
  if (!bucket.ok) {
    console.warn(
      `  R2 indisponible (${bucket.status} ${cfErrors(bucket)}) : stockage de fichiers désactivé.`,
    );
    return null;
  }
  let verify = await cf('/user/tokens/verify');
  if (!verify.ok) verify = await cf(`/accounts/${account}/tokens/verify`);
  if (!verify.ok || !verify.body.result?.id) {
    console.warn('  Identifiant du jeton illisible : stockage de fichiers désactivé.');
    return null;
  }
  return {
    STORAGE_S3_ENDPOINT: `https://${account}.r2.cloudflarestorage.com`,
    STORAGE_S3_REGION: 'auto',
    STORAGE_S3_BUCKET: BUCKET,
    STORAGE_S3_FORCE_PATH_STYLE: 'true',
    STORAGE_S3_ACCESS_KEY: verify.body.result.id,
    STORAGE_S3_SECRET_KEY: createHash('sha256').update(need('CLOUDFLARE_API_TOKEN')).digest('hex'),
  };
}

// ── Commandes ──
const [command, ...rest] = process.argv.slice(2).filter((arg, i) => i > 0 || arg !== '--');
switch (command) {
  case 'db-setup': {
    const require = createRequire(join(root, 'packages/database/package.json'));
    const pg = require('pg');
    const admin = new URL(need('NEON_ADMIN_URL'));
    admin.hostname = admin.hostname.replace('-pooler', '');
    admin.search = '?sslmode=verify-full';
    const client = new pg.Client({ connectionString: admin.toString() });
    await client.connect();
    const me = (await client.query('SELECT current_user AS u, version() AS v')).rows[0];
    console.log(`Connecté à Neon (${me.v.split(' on ')[0]}).`);
    for (const [role, createdb] of Object.entries(ROLES)) {
      const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
      if (!exists.rowCount) await client.query(`CREATE ROLE ${role}`);
      await client.query(
        `ALTER ROLE ${role} WITH LOGIN ${createdb} NOCREATEROLE NOBYPASSRLS PASSWORD ${client.escapeLiteral(rolePassword(role))}`,
      );
    }
    console.log(`Rôles : ${Object.keys(ROLES).join(', ')}.`);
    // L'administrateur doit pouvoir agir EN TANT QUE ghr_owner pour lui attribuer la base
    const canSet = await client.query("SELECT pg_has_role(current_user, 'ghr_owner', 'SET') AS ok");
    if (!canSet.rows[0].ok)
      await client.query(
        `GRANT ghr_owner TO ${client.escapeIdentifier(me.u)} WITH INHERIT FALSE, SET TRUE`,
      );
    const db = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);
    if (db.rowCount) {
      console.log(`Base ${DB_NAME} : existe déjà.`);
    } else {
      await client.query(
        `CREATE DATABASE ${DB_NAME} OWNER ghr_owner ENCODING 'UTF8' TEMPLATE template0`,
      );
      console.log(`Base ${DB_NAME} : créée.`);
    }
    await client.query(`REVOKE ALL ON DATABASE ${DB_NAME} FROM PUBLIC`);
    await client.query(
      `GRANT CONNECT, TEMPORARY ON DATABASE ${DB_NAME} TO ghr_app, ghr_worker, ghr_platform`,
    );
    await client.query(`GRANT ALL ON DATABASE ${DB_NAME} TO ghr_owner`);
    const su = await client.query(
      "SELECT count(*)::int AS n FROM pg_roles WHERE rolname LIKE 'ghr\\_%' AND rolsuper",
    );
    await client.end();
    if (su.rows[0].n) {
      console.error('Un rôle ghr_* est SUPERUSER : refusé.');
      process.exit(1);
    }
    console.log('Accès accordés. Étape suivante : pnpm test-env sync');
    break;
  }
  case 'sync':
    run(['--filter', '@ghr/database', 'run', 'sync'], {
      DATABASE_MIGRATION_URL: urlFor('ghr_owner'),
      ALLOW_REMOTE_DATABASE: 'true',
    });
    break;
  case 'seed-demo':
    run(['--filter', '@ghr/database', 'run', 'seed'], {
      DATABASE_MIGRATION_URL: urlFor('ghr_owner'),
      ALLOW_REMOTE_DATABASE: 'true',
      SEED_DEMO: 'true',
    });
    break;
  case 'superadmin':
    run(['--filter', '@ghr/api', 'run', 'platform:user', 'create', ...rest], {
      PLATFORM_DATABASE_URL: urlFor('ghr_platform'),
      ALLOW_REMOTE_DATABASE: 'true',
    });
    break;
  case 'secrets': {
    const origin = await publicOrigin();
    const secrets = {
      WEB_ORIGIN: origin,
      DATABASE_URL: urlFor('ghr_app'),
      WORKER_DATABASE_URL: urlFor('ghr_worker'),
      PLATFORM_DATABASE_URL: urlFor('ghr_platform'),
      AUTH_JWT_PRIVATE_KEY: generated('CF_TEST_AUTH_JWT_PRIVATE_KEY', () => {
        const { privateKey } = generateKeyPairSync('ed25519');
        return Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()).toString(
          'base64',
        );
      }),
      PLATFORM_ENCRYPTION_KEY: generated('CF_TEST_PLATFORM_ENCRYPTION_KEY', () =>
        randomBytes(32).toString('base64'),
      ),
      ...((await r2Settings()) ?? {}),
    };
    const account = need('CLOUDFLARE_ACCOUNT_ID');
    for (const [name, text] of Object.entries(secrets)) {
      const r = await cf(`/accounts/${account}/workers/scripts/${WORKER_NAME}/secrets`, {
        method: 'PUT',
        body: JSON.stringify({ name, text, type: 'secret_text' }),
      });
      if (!r.ok) {
        console.error(`  ${name} : refusé (${r.status} ${cfErrors(r)})`);
        if (r.status === 404)
          console.error(
            '  Le Worker ghr-test n’existe pas encore : lancez d’abord le déploiement.',
          );
        process.exit(1);
      }
      console.log(`  ${name} : posé`);
    }
    console.log(
      `Secrets posés. Adresse : ${origin} (prise en compte au prochain démarrage du conteneur).`,
    );
    break;
  }
  case 'status': {
    const origin = await publicOrigin();
    console.log(`Adresse : ${origin}/fr/login`);
    const res = await fetch(`${origin}/api/health/ready`).catch((error) => ({
      ok: false,
      status: String(error),
    }));
    console.log(`Santé : ${res.status}`);
    if (res.ok || res.status === 503) {
      const body = await res.json().catch(() => null);
      if (body?.checks)
        for (const [name, check] of Object.entries(body.checks))
          console.log(`  ${name} : ${check.status ?? JSON.stringify(check)}`);
    }
    break;
  }
  default:
    console.error(
      'Usage : pnpm test-env <db-setup|sync|seed-demo|superadmin --email … --name …|secrets|status>',
    );
    process.exit(1);
}
