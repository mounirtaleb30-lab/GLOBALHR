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
