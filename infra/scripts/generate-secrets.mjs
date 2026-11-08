#!/usr/bin/env node
/**
 * Complète un fichier .env avec les secrets applicatifs manquants (ou vides) :
 *  - AUTH_JWT_PRIVATE_KEY   : clé privée Ed25519, PKCS#8 PEM encodée en base64 (une ligne)
 *  - PLATFORM_ENCRYPTION_KEY : 32 octets aléatoires en base64 (AES-256-GCM)
 * Les valeurs existantes ne sont JAMAIS remplacées (rotation : procédure dédiée).
 *
 * Usage : node infra/scripts/generate-secrets.mjs [chemin/.env]
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const envPath = resolve(process.argv[2] ?? '.env');
if (!existsSync(envPath)) {
  console.error(`Fichier introuvable : ${envPath}`);
  process.exit(1);
}

const generators = {
  AUTH_JWT_PRIVATE_KEY: () => {
    const { privateKey } = generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    return Buffer.from(pem, 'utf8').toString('base64');
  },
  PLATFORM_ENCRYPTION_KEY: () => randomBytes(32).toString('base64'),
};

let content = readFileSync(envPath, 'utf8');
const generated = [];
for (const [key, generate] of Object.entries(generators)) {
  const line = new RegExp(`^${key}=(.*)$`, 'm');
  const match = content.match(line);
  if (match && match[1].trim() !== '') continue;
  const value = generate();
  content = match
    ? content.replace(line, `${key}=${value}`)
    : `${content.replace(/\n?$/, '\n')}${key}=${value}\n`;
  generated.push(key);
}

if (generated.length) {
  writeFileSync(envPath, content, { encoding: 'utf8', mode: 0o600 });
  console.log(`Secrets générés : ${generated.join(', ')}`);
} else {
  console.log('Secrets applicatifs déjà présents : inchangés.');
}
