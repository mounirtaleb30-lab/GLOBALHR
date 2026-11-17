#!/usr/bin/env node
/**
 * Démarrage de l'API ou du worker chez un hébergeur Node (Render…) : `node infra/deploy/start.mjs api|worker`.
 *
 * Certificat de l'autorité de la base (Aiven) : fourni en base64 par DATABASE_CA_CERT_BASE64 (aucun
 * fichier à déposer sur le serveur), écrit dans le dossier temporaire au démarrage. Les URL de
 * connexion le désignent par `sslrootcert=__DB_CA__` (remplacé ici par le chemin réel), avec
 * `sslmode=verify-full` : serveur authentifié, connexion chiffrée.
 * Port : PORT (fourni par l'hébergeur) sert d'API_PORT s'il n'est pas défini.
 */
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ENTRIES = { api: 'apps/api/dist/main.js', worker: 'apps/worker/dist/main.js' };
const target = process.argv[2];
if (!(target in ENTRIES)) {
  console.error('Usage : node infra/deploy/start.mjs api|worker');
  process.exit(2);
}

const PLACEHOLDER = '__DB_CA__';
const urls = Object.keys(process.env).filter(
  (k) => k.endsWith('DATABASE_URL') && process.env[k]?.includes(PLACEHOLDER),
);
if (urls.length > 0) {
  const ca = process.env['DATABASE_CA_CERT_BASE64'];
  if (!ca) {
    console.error(
      `DATABASE_CA_CERT_BASE64 est requis (certificat de la base pour ${urls.join(', ')}).`,
    );
    process.exit(1);
  }
  const file = join(tmpdir(), 'ghr-db-ca.pem');
  writeFileSync(file, Buffer.from(ca, 'base64'), { mode: 0o600 });
  for (const key of urls) process.env[key] = process.env[key].replaceAll(PLACEHOLDER, file);
}
if (target === 'api' && process.env['PORT'] && !process.env['API_PORT']) {
  process.env['API_PORT'] = process.env['PORT'];
}

const root = resolve(import.meta.dirname, '../..');
await import(pathToFileURL(join(root, ENTRIES[target])).href);
