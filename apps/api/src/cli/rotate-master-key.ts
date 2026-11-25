/**
 * Rotation de la clé maître PLATFORM_ENCRYPTION_KEY (ADR-080, audit GHR-01).
 *
 *   Poste de développement (coffre local) :
 *     pnpm secrets:rotate-master-key -- --generate   nouvelle clé dans le coffre (l'ancienne
 *                                                    devient « précédente »), puis rechiffrement
 *   Production (secrets fournis par l'hébergement) : placer la nouvelle clé dans
 *   PLATFORM_ENCRYPTION_KEY et l'ancienne dans PLATFORM_ENCRYPTION_PREVIOUS_KEYS, redémarrer
 *   les instances, puis :
 *     pnpm --filter @ghr/api secrets:rotate-master-key            rechiffrement (reprenable)
 *     pnpm --filter @ghr/api secrets:rotate-master-key -- --check  reste-t-il des données
 *                                                                  sous une clé précédente ?
 *
 * Ce qui est rechiffré : clés de données des clients (re-scellées, les données C3 elles-mêmes
 * ne changent pas), secrets TOTP (clients et SuperAdmin), contenus d'e-mails en attente,
 * secrets des connecteurs de pointeuses. Idempotent : une valeur déjà sous la clé courante
 * est laissée telle quelle. Aucune valeur n'est affichée.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { findWorkspaceRoot, loadWorkspaceEnv, readVault, writeVault } from '@ghr/server-kit';
import { decodeMasterKey, decodePreviousKeys } from '../core/security/crypto.js';
import { rotateMasterKey } from '../core/security/master-key-rotation.js';

function generate(): void {
  const root = findWorkspaceRoot(import.meta.dirname);
  const vault = root ? readVault(root) : undefined;
  if (!root || !vault?.['PLATFORM_ENCRYPTION_KEY']) {
    throw new Error('--generate needs the local vault (pnpm secrets migrate) holding the key');
  }
  const previous = [vault['PLATFORM_ENCRYPTION_KEY'], vault['PLATFORM_ENCRYPTION_PREVIOUS_KEYS']]
    .filter(Boolean)
    .join(',');
  writeVault(root, {
    ...vault,
    PLATFORM_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PLATFORM_ENCRYPTION_PREVIOUS_KEYS: previous,
  });
  // Ce processus utilise désormais la nouvelle clé
  process.env['PLATFORM_ENCRYPTION_KEY'] = readVault(root)!['PLATFORM_ENCRYPTION_KEY'];
  process.env['PLATFORM_ENCRYPTION_PREVIOUS_KEYS'] = previous;
  console.log('Nouvelle clé maître enregistrée dans le coffre ; l’ancienne reste lisible.');
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { generate: { type: 'boolean' }, check: { type: 'boolean' } },
  });
  loadWorkspaceEnv(import.meta.dirname);
  if (values.generate) generate();
  const current = decodeMasterKey(process.env['PLATFORM_ENCRYPTION_KEY'] ?? '');
  const previous = decodePreviousKeys(process.env['PLATFORM_ENCRYPTION_PREVIOUS_KEYS'] ?? '');
  const ownerUrl = process.env['DATABASE_MIGRATION_URL'];
  const platformUrl = process.env['PLATFORM_DATABASE_URL'];
  if (!ownerUrl || !platformUrl) {
    throw new Error('DATABASE_MIGRATION_URL and PLATFORM_DATABASE_URL are required');
  }
  const check = values.check === true;
  const counts = await rotateMasterKey({ ownerUrl, platformUrl, current, previous, check });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(
    `${check ? 'Sous une clé précédente' : 'Rechiffré'} : clés de données ${counts.dataKeys}, ` +
      `TOTP clients ${counts.tenantTotp}, e-mails ${counts.emails}, connecteurs ${counts.connectors}, ` +
      `TOTP SuperAdmin ${counts.platformTotp}.`,
  );
  if (check && total > 0) process.exit(1);
  if (!check) {
    console.log(
      'Redémarrez l’API. Quand `--check` ne trouve plus rien, l’ancienne clé peut être retirée ' +
        '(PLATFORM_ENCRYPTION_PREVIOUS_KEYS).',
    );
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
