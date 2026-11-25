#!/usr/bin/env node
/**
 * Images locales de la plateforme — `pnpm installer:images [cible…]` (ADR-081).
 * Construit ghr/<api|worker|web|migrate|installer>:local depuis infra/docker/Dockerfile, pour
 * tester l'installateur sans registre (registre `local` dans l'assistant) :
 *
 *   docker run --rm -it -p 127.0.0.1:8443:8443 -v //var/run/docker.sock:/var/run/docker.sock \
 *     -v ghr_installer_state:/state ghr/installer:local --mode local
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const all = ['migrate', 'api', 'worker', 'web', 'installer'];
const targets = process.argv.slice(2).length ? process.argv.slice(2) : all;
for (const t of targets) {
  if (!all.includes(t)) {
    console.error(`Cible inconnue : ${t} (${all.join(', ')})`);
    process.exit(2);
  }
}
for (const target of targets) {
  console.log(`\n== ghr/${target}:local`);
  const args = [
    'build',
    '-f',
    'infra/docker/Dockerfile',
    '--target',
    target,
    '-t',
    `ghr/${target}:local`,
  ];
  if (target === 'installer')
    args.push('--build-arg', 'GHR_VERSION=local', '--build-arg', 'GHR_REGISTRY=local');
  const r = spawnSync('docker', [...args, '.'], { cwd: root, stdio: 'inherit', shell: false });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
