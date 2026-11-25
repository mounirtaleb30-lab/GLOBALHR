#!/usr/bin/env node
/**
 * Lancement du développement — `pnpm dev` (après `pnpm db:sync`).
 *
 * Turbo est utilisé quand il peut démarrer. Sinon (binaire bloqué par Windows Smart App
 * Control : « spawn UNKNOWN », constaté le 21/11/2026), même enchaînement sans Turbo :
 *   1. client Prisma (generate) ;
 *   2. construction des paquets partagés (packages/*), comme la dépendance `^build` de Turbo ;
 *   3. API, worker et web en parallèle (`pnpm --parallel … run dev`).
 * `--no-turbo` force le second chemin.
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const shell = process.platform === 'win32'; // pnpm est un script .cmd sous Windows
const APP_NAMES = ['@ghr/api', '@ghr/worker', '@ghr/web'];
const APPS = APP_NAMES.flatMap((name) => ['--filter', name]);

const run = (args, { quiet = false } = {}) =>
  spawnSync('pnpm', args, { cwd: root, shell, stdio: quiet ? 'ignore' : 'inherit' });

const step = (label, args) => {
  console.log(`\n▶ ${label}`);
  const r = run(args);
  if (r.status !== 0) {
    console.error(`✖ Échec : ${label}`);
    process.exit(r.status ?? 1);
  }
};

const turboUsable =
  !process.argv.includes('--no-turbo') &&
  run(['exec', 'turbo', '--version'], { quiet: true }).status === 0;

if (turboUsable) {
  const r = run(['exec', 'turbo', 'run', 'dev', ...APP_NAMES.map((name) => `--filter=${name}`)]);
  process.exit(r.status ?? 0);
}

console.log(
  '\nTurbo ne peut pas démarrer sur ce poste (Smart App Control) : lancement équivalent par pnpm.',
);
step('Client Prisma', ['db:generate']);
step('Paquets partagés', ['-r', '--filter', './packages/**', 'run', 'build']);
console.log('\n▶ API (4000), worker et web (3000) — Ctrl+C pour arrêter');
const r = run(['--parallel', ...APPS, 'run', 'dev']);
process.exit(r.status ?? 0);
