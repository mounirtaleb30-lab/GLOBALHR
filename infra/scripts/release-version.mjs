#!/usr/bin/env node
/**
 * Nouvelle version (ADR-080) — `pnpm release:version X.Y.Z` :
 *  - même numéro dans tous les package.json du dépôt (racine, apps, packages) ;
 *  - CHANGELOG.md : section de la version avec les incréments livrés depuis la précédente
 *    (titres « Incrément … » des rapports de phase pas encore cités).
 * Ensuite : relecture, commit, puis `git tag vX.Y.Z && git push --tags` (workflow Release).
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const version = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version ?? '')) {
  console.error('Usage : pnpm release:version X.Y.Z');
  process.exit(2);
}

const manifests = [
  join(root, 'package.json'),
  ...['apps', 'packages'].flatMap((dir) =>
    readdirSync(join(root, dir), { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(root, dir, d.name, 'package.json')))
      .map((d) => join(root, dir, d.name, 'package.json')),
  ),
];
for (const file of manifests) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  json.version = version;
  writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
}

const changelogFile = join(root, 'CHANGELOG.md');
const changelog = existsSync(changelogFile)
  ? readFileSync(changelogFile, 'utf8')
  : '# Journal des versions\n';
if (changelog.includes(`## ${version} `)) {
  console.error(`La version ${version} figure déjà dans CHANGELOG.md.`);
  process.exit(1);
}
const increments = readdirSync(join(root, 'docs'))
  .filter((f) => /^\d+-rapport-phase-\d+\.md$/.test(f))
  .sort()
  .flatMap((f) =>
    readFileSync(join(root, 'docs', f), 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.startsWith('## Incrément '))
      .map((l) => l.replace(/^## /, '').trim()),
  )
  .filter((title) => !changelog.includes(title));
const date = new Date().toISOString().slice(0, 10);
const section = [
  `## ${version} — ${date}`,
  '',
  ...(increments.length ? increments.map((t) => `- ${t}`) : ['- Corrections et maintenance']),
  '',
  'Détail, tests et décisions : docs/15-rapport-phase-6.md, docs/adr/README.md.',
  '',
].join('\n');
const [head, ...rest] = changelog.split(/\n(?=## )/);
writeFileSync(
  changelogFile,
  [head.trimEnd(), '', section, ...rest].join('\n').replace(/\n{3,}/g, '\n\n'),
);
console.log(
  `Version ${version} : ${manifests.length} package.json, ${increments.length} incrément(s) au CHANGELOG.`,
);
