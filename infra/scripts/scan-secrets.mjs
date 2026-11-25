#!/usr/bin/env node
/**
 * Détection de secrets avant commit (ADR-080, audit GHR-14) — appelé par .githooks/pre-commit.
 * Refuse le commit si un fichier indexé est un fichier de secrets (.env, coffre, certificats)
 * ou contient une valeur ressemblant à un secret (clé privée, URL avec mot de passe, jeton…).
 * La CI garde gitleaks en second rideau. Contournement exceptionnel : une ligne peut être
 * marquée `ghr-allow-secret` si la valeur est un exemple factice.
 *
 *   node infra/scripts/scan-secrets.mjs            fichiers indexés (git diff --cached)
 *   node infra/scripts/scan-secrets.mjs fichier…   fichiers donnés
 *   node infra/scripts/scan-secrets.mjs --all      tout le dépôt suivi
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const FORBIDDEN_FILES = [
  /(^|\/)\.env(\.[^/]*)?$/,
  /\.env$/,
  /(^|\/)\.secrets\//,
  /(^|\/)infra\/secrets\//,
  /(^|\/)\.certs\//,
  /\.(pem|key|p12|pfx)$/i,
];
const ALLOWED_FILES = [/(^|\/)\.env\.example$/];

const PATTERNS = [
  { name: 'clé privée', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  // Mot de passe dans une URL (sauf exemples : x, password, changeme, __PLACEHOLDER__)
  {
    name: 'URL avec mot de passe',
    re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]+:(?!x@|password@|changeme@|__|\$\{)[^\s@/'"]{6,}@/i,
  },
  { name: 'clé AWS', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'jeton GitHub', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: 'jeton Slack', re: /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/ },
  // Affectation d'un secret à une longue valeur (fichiers de configuration)
  {
    name: 'secret affecté',
    re: /\b[A-Z0-9_]*(PASSWORD|SECRET|PRIVATE_KEY|ENCRYPTION_KEY)\s*[=:]\s*['"]?(?!__)[A-Za-z0-9+/=_\-]{24,}/,
  },
];

const args = process.argv.slice(2);
const git = (...gitArgs) =>
  execFileSync('git', gitArgs, { encoding: 'utf8' }).split('\n').filter(Boolean);
const files =
  args[0] === '--all'
    ? git('ls-files')
    : args.length
      ? args
      : git('diff', '--cached', '--name-only', '--diff-filter=ACMR');

const problems = [];
for (const file of files) {
  const path = file.replace(/\\/g, '/');
  if (FORBIDDEN_FILES.some((r) => r.test(path)) && !ALLOWED_FILES.some((r) => r.test(path))) {
    problems.push(`${path} : fichier de secrets (ne jamais versionner)`);
    continue;
  }
  if (!existsSync(file)) continue;
  const buffer = readFileSync(file);
  if (buffer.includes(0)) continue; // binaire
  buffer
    .toString('utf8')
    .split(/\r?\n/)
    .forEach((line, i) => {
      if (line.includes('ghr-allow-secret')) return;
      for (const p of PATTERNS) {
        if (p.re.test(line)) problems.push(`${path}:${i + 1} : ${p.name}`);
      }
    });
}

if (problems.length) {
  console.error('Commit refusé : secrets possibles (aucune valeur affichée).');
  for (const p of problems) console.error(`  - ${p}`);
  console.error('Placez les secrets dans le coffre : pnpm secrets set NOM (ADR-080).');
  process.exit(1);
}
