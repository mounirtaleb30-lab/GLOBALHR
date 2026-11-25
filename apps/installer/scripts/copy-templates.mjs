// Gabarits de la pile copiés depuis infra/ dans le paquet de l'installateur (image autonome) :
// l'installateur les intègre au fichier compose qu'il génère (aucun fichier de l'hôte monté).
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const app = resolve(import.meta.dirname, '..');
const infra = resolve(app, '../../infra');
const out = join(app, 'templates');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [from, to] of [
  ['observability', 'observability'],
  ['postgres', 'postgres'],
  ['backup', 'backup'],
]) {
  cpSync(join(infra, from), join(out, to), { recursive: true });
}
console.log(`Gabarits copiés dans ${out}`);
