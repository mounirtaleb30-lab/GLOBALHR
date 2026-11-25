#!/usr/bin/env node
/**
 * Rotation de la clé de signature des jetons d'accès (ADR-045).
 *
 *  1. la clé publique de la clé COURANTE est ajoutée en tête de AUTH_JWT_PREVIOUS_PUBLIC_KEYS
 *     (seules les 2 plus récentes sont conservées) ;
 *  2. une nouvelle clé privée Ed25519 remplace AUTH_JWT_PRIVATE_KEY.
 *
 * Redémarrer ensuite l'API (et toutes ses instances). Aucune session n'est fermée : les
 * jetons d'accès déjà émis restent valides jusqu'à leur expiration (10 min par défaut),
 * puis sont renouvelés avec la nouvelle clé. `--prune` retire les anciennes clés une fois
 * ce délai écoulé.
 *
 * La clé privée est lue et écrite dans le coffre local chiffré s'il la contient (ADR-080),
 * sinon dans le .env ; les clés PUBLIQUES précédentes (non secrètes) restent dans le .env.
 *
 * Usage : node infra/scripts/rotate-jwt-key.mjs [--prune] [chemin/.env]
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../..');
const kit = await import(
  pathToFileURL(join(root, 'packages/server-kit/dist/secrets.js')).href
).catch(() => null);
const vault = kit?.readVault(root);
const inVault = Boolean(vault?.AUTH_JWT_PRIVATE_KEY);

const args = process.argv.slice(2);
const prune = args.includes('--prune');
const envPath = resolve(args.find((a) => !a.startsWith('--')) ?? '.env');
if (!existsSync(envPath)) {
  console.error(`Fichier introuvable : ${envPath}`);
  process.exit(1);
}

const KEEP_PREVIOUS = 2;
let content = readFileSync(envPath, 'utf8');
const read = (key) => content.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1]?.trim() ?? '';
const write = (key, value) => {
  const line = new RegExp(`^${key}=.*$`, 'm');
  content = line.test(content)
    ? content.replace(line, `${key}=${value}`)
    : `${content.replace(/\n?$/, '\n')}${key}=${value}\n`;
};
const b64 = (pem) => Buffer.from(pem, 'utf8').toString('base64');

if (prune) {
  write('AUTH_JWT_PREVIOUS_PUBLIC_KEYS', '');
  writeFileSync(envPath, content, { encoding: 'utf8', mode: 0o600 });
  console.log('Anciennes clés de vérification retirées. Redémarrez l’API.');
  process.exit(0);
}

const current = inVault ? vault.AUTH_JWT_PRIVATE_KEY : read('AUTH_JWT_PRIVATE_KEY');
if (!current) {
  console.error('AUTH_JWT_PRIVATE_KEY absente : lancez d’abord infra/scripts/generate-secrets.mjs');
  process.exit(1);
}
const currentPublic = createPublicKey(
  createPrivateKey(Buffer.from(current, 'base64').toString('utf8')),
)
  .export({ type: 'spki', format: 'pem' })
  .toString();
const previous = read('AUTH_JWT_PREVIOUS_PUBLIC_KEYS')
  .split(',')
  .map((k) => k.trim())
  .filter(Boolean);
write(
  'AUTH_JWT_PREVIOUS_PUBLIC_KEYS',
  [b64(currentPublic), ...previous].slice(0, KEEP_PREVIOUS).join(','),
);

const { privateKey } = generateKeyPairSync('ed25519');
const nextKey = b64(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
if (inVault) {
  kit.writeVault(root, { ...vault, AUTH_JWT_PRIVATE_KEY: nextKey });
} else {
  write('AUTH_JWT_PRIVATE_KEY', nextKey);
}

writeFileSync(envPath, content, { encoding: 'utf8', mode: 0o600 });
console.log('Nouvelle clé de signature générée ; l’ancienne reste acceptée en vérification.');
console.log('→ Redémarrez l’API. Après 10 minutes : node infra/scripts/rotate-jwt-key.mjs --prune');
