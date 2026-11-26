#!/usr/bin/env node
/**
 * Variables SECRÈTES de l'API pour l'hébergeur (Railway, Render…) — ADR-083.
 *
 *   node infra/deploy/copy-env.mjs
 *
 * Copie chaque valeur dans le presse-papiers, l'une après l'autre, SANS L'AFFICHER : on la colle
 * dans l'hébergeur (nouvelle variable du même nom), puis Entrée pour la suivante.
 *  - URL de la base : celles du coffre, SANS paramètres TLS (le certificat passe par la variable
 *    DATABASE_SSL_ROOT_CERT : vérification complète de la chaîne et du nom d'hôte) ;
 *  - DATABASE_SSL_ROOT_CERT : certificat de l'autorité Aiven (public), encodé en base64 ;
 *  - clé maître : LA MÊME que le poste (sinon les données chiffrées sont illisibles) ;
 *  - clé de signature des jetons : NOUVELLE, propre à l'hébergement (jamais enregistrée ailleurs).
 * Windows uniquement (presse-papiers via PowerShell). Le presse-papiers est vidé à la fin.
 */
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../..');
const { readVault } = await import(
  pathToFileURL(join(root, 'packages/server-kit/dist/secrets.js')).href
);
const vault = readVault(root) ?? {};
const need = (name) => {
  if (!vault[name]) {
    console.error(`Absent du coffre : ${name}`);
    process.exit(1);
  }
  return vault[name];
};
const TLS_PARAMS = ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'sslpassword'];
const withoutTls = (value) => {
  const url = new URL(value);
  for (const p of TLS_PARAMS) url.searchParams.delete(p);
  return url.toString();
};

const items = [
  ['DATABASE_URL', () => withoutTls(need('DATABASE_URL'))],
  ['PLATFORM_DATABASE_URL', () => withoutTls(need('PLATFORM_DATABASE_URL'))],
  [
    'DATABASE_SSL_ROOT_CERT',
    () => Buffer.from(readFileSync(join(root, '.certs/aiven-ca.pem'), 'utf8')).toString('base64'),
  ],
  ['PLATFORM_ENCRYPTION_KEY', () => need('PLATFORM_ENCRYPTION_KEY')],
  [
    'AUTH_JWT_PRIVATE_KEY',
    () =>
      Buffer.from(
        generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
      ).toString('base64'),
  ],
];

const copy = (value) =>
  spawnSync('powershell', ['-NoProfile', '-Command', '[Console]::In.ReadToEnd() | Set-Clipboard'], {
    input: value,
  }).status === 0;

/** `--get NOM` : copie UNE variable secrète dans le presse-papiers (non affichée), puis quitte */
if (process.argv.includes('--get')) {
  const wanted = process.argv[process.argv.indexOf('--get') + 1];
  // REDIS_URL : extraite de ce qui a été copié depuis Upstash (URL seule, commande redis-cli ou
  // code ioredis), enregistré dans le coffre sous UPSTASH_REDIS_URL, puis vérifiée
  const redisItem = [
    'REDIS_URL',
    () => {
      const raw = vault['UPSTASH_REDIS_URL'];
      if (!raw) {
        console.error(
          'Enregistrez d’abord ce qui a été copié depuis Upstash : Get-Clipboard | pnpm secrets set UPSTASH_REDIS_URL',
        );
        process.exit(1);
      }
      const found = /rediss?:\/\/[^\s"'`<>]+/.exec(raw)?.[0] ?? '';
      let url;
      try {
        url = new URL(found);
      } catch {
        url = null;
      }
      if (
        !url ||
        url.protocol !== 'rediss:' ||
        !url.password ||
        !url.hostname.endsWith('upstash.io')
      ) {
        console.error(
          'Aucune URL Upstash chiffrée (rediss://…upstash.io) trouvée dans ce qui a été copié.',
        );
        process.exit(1);
      }
      return url.toString().replace(/\/$/, '');
    },
  ];
  const item = [...items, redisItem].find(([name]) => name === wanted);
  if (!item) {
    console.error(`Variable inconnue. Possibles : ${items.map(([n]) => n).join(', ')}`);
    process.exit(2);
  }
  if (!copy(item[1]())) {
    console.error('Presse-papiers inaccessible.');
    process.exit(1);
  }
  console.log(`✔ ${wanted} copiée dans le presse-papiers (non affichée) : collez-la avec Ctrl+V.`);
  process.exit(0);
}

/** Variables non secrètes de l'API (mêmes valeurs sur tout hébergeur de démonstration) */
const PLAIN = {
  NODE_ENV: 'production',
  PORT: '10000',
  API_PORT: '10000',
  API_HOST: '0.0.0.0',
  TRUST_PROXY: 'uniquelocal',
  LOG_LEVEL: 'info',
  GHR_VAULT_DISABLED: 'true',
  DATABASE_POOL_MAX: '3',
  MAIL_TRANSPORT: 'disabled',
  ANTIVIRUS_MODE: 'disabled',
  ALLOW_PRODUCTION_WITHOUT_ANTIVIRUS: 'true',
};

/**
 * `--raw --web https://projet.vercel.app` : TOUTES les variables en un bloc (format .env) pour
 * l'éditeur brut de l'hébergeur (Railway : Variables → Raw Editor), copié sans affichage.
 * REDIS_URL vient du coffre (UPSTASH_REDIS_URL) s'il y est, après contrôle de son format ;
 * sinon la ligne `REDIS_URL=` est à compléter dans l'éditeur.
 */
if (process.argv.includes('--raw')) {
  const web = process.argv[process.argv.indexOf('--web') + 1];
  if (!process.argv.includes('--web') || !/^https:\/\/[a-z0-9.-]+$/i.test(web ?? '')) {
    console.error('Précisez l’adresse du site : --web https://votre-projet.vercel.app');
    process.exit(2);
  }
  let redis = vault['UPSTASH_REDIS_URL'] ?? '';
  if (redis) {
    let ok = false;
    try {
      const u = new URL(redis.trim());
      ok = u.protocol === 'rediss:' && !!u.password && !!u.port && u.pathname.length <= 1;
      redis = u.toString().replace(/\/$/, '');
    } catch {
      ok = false;
    }
    if (!ok) {
      console.error(
        'UPSTASH_REDIS_URL du coffre mal formée (attendu : rediss://default:MOT_DE_PASSE@NOM.upstash.io:6379).', // exemple de format, ghr-allow-secret
      );
      process.exit(1);
    }
  }
  const all = { ...PLAIN, WEB_ORIGIN: web, REDIS_URL: redis };
  for (const [name, value] of items) all[name] = value();
  if (
    !copy(
      `${Object.entries(all)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n')}\n`,
    )
  ) {
    console.error('Presse-papiers inaccessible.');
    process.exit(1);
  }
  console.log(`✔ ${Object.keys(all).length} variables copiées (non affichées) :`);
  console.log(`  ${Object.keys(all).join(', ')}`);
  if (!redis)
    console.log('  ⚠ REDIS_URL vide : collez votre URL Upstash rediss://… après « REDIS_URL= »');
  console.log(
    'Collez le bloc dans Variables → Raw Editor, enregistrez, puis appliquez les changements.',
  );
  const rlRaw = createInterface({ input: process.stdin, output: process.stdout });
  await rlRaw.question('Entrée une fois collé (le presse-papiers sera vidé)… ');
  rlRaw.close();
  copy(' ');
  console.log('Presse-papiers vidé.');
  process.exit(0);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
for (const [name, value] of items) {
  if (!copy(value())) {
    console.error('Presse-papiers inaccessible.');
    process.exit(1);
  }
  await rl.question(
    `✔ ${name} copié (non affiché) — créez la variable ${name}, collez, puis Entrée… `,
  );
}
copy(' ');
rl.close();
console.log('Terminé : presse-papiers vidé.');
