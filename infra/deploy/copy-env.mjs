#!/usr/bin/env node
/**
 * Variables SECRÈTES de l'API pour Render (ADR-083) — `node infra/render/copy-env.mjs`
 *
 * Copie chaque valeur dans le presse-papiers, l'une après l'autre, SANS L'AFFICHER : on la colle
 * dans Render (Environment → Add Environment Variable), puis Entrée pour la suivante.
 *  - URL de la base : celles du coffre, certificat Aiven pointé vers le fichier secret Render
 *    (/etc/secrets/aiven-ca.pem) ;
 *  - clé maître : LA MÊME que le poste (sinon les données chiffrées sont illisibles) ;
 *  - clé de signature des jetons : NOUVELLE, propre à Render (jamais enregistrée ailleurs) ;
 *  - certificat Aiven (public) : contenu du fichier secret `aiven-ca.pem`.
 * Windows uniquement (presse-papiers via PowerShell).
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
const renderCa = (url) => url.replace(/sslrootcert=[^&]*/, 'sslrootcert=/etc/secrets/aiven-ca.pem');
const need = (name) => {
  if (!vault[name]) {
    console.error(`Absent du coffre : ${name}`);
    process.exit(1);
  }
  return vault[name];
};

const items = [
  ['DATABASE_URL', () => renderCa(need('DATABASE_URL'))],
  ['PLATFORM_DATABASE_URL', () => renderCa(need('PLATFORM_DATABASE_URL'))],
  ['PLATFORM_ENCRYPTION_KEY', () => need('PLATFORM_ENCRYPTION_KEY')],
  [
    'AUTH_JWT_PRIVATE_KEY',
    () =>
      Buffer.from(
        generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
      ).toString('base64'),
  ],
  ['Fichier secret aiven-ca.pem', () => readFileSync(join(root, '.certs/aiven-ca.pem'), 'utf8')],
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
  await rl.question(`✔ ${name} copié (non affiché) — collez-le dans Render, puis Entrée… `);
}
copy(' ');
rl.close();
console.log('Terminé : presse-papiers vidé.');
