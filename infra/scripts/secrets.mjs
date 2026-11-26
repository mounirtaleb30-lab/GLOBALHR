#!/usr/bin/env node
/**
 * Coffre de secrets local (ADR-080, audit GHR-01 / GHR-02) — `pnpm secrets <commande>`.
 *
 *   migrate            déplace les secrets du .env dans le coffre chiffré (.secrets/vault.json)
 *   list               noms des secrets du coffre (jamais les valeurs)
 *   set NOM            enregistre un secret : saisie masquée dans un terminal (lancer la commande, PUIS copier/coller la valeur), ou entrée standard
 *   get NOM            écrit la valeur sur la sortie standard (scripts d'exploitation)
 *   remove NOM         retire un secret
 *   export-docker DIR  écrit un fichier par secret (secrets Docker du docker-compose local)
 *
 * Windows : clé du coffre protégée par DPAPI (session de l'utilisateur). Ailleurs :
 * GHR_VAULT_PASSPHRASE. Aucune valeur n'est jamais affichée, sauf par `get`.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../..');
const kit = await import(
  pathToFileURL(join(root, 'packages/server-kit/dist/secrets.js')).href
).catch(() => {
  console.error('Construisez d’abord @ghr/server-kit : pnpm --filter @ghr/server-kit build');
  process.exit(1);
});
const { isSecretName, readVault, writeVault, vaultPath } = kit;
const envFile = join(root, '.env');
const [command, ...args] = process.argv.slice(2);

const current = () => readVault(root) ?? {};
const readStdin = async () => {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
};

/**
 * Saisie MASQUÉE dans un terminal (aucun caractère affiché) : on lance la commande, PUIS on copie
 * la valeur et on la colle (clic droit ou Ctrl+V) — le presse-papiers n'est pas écrasé par la
 * commande elle-même.
 */
const readHidden = async (label) => {
  const { createInterface } = await import('node:readline');
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let prompted = false;
    rl._writeToOutput = (text) => {
      if (!prompted) {
        process.stdout.write(text);
        prompted = true;
      }
    };
    rl.question(label, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
};
const name = () => {
  const n = args[0];
  if (!n || !/^[A-Z][A-Z0-9_]*$/.test(n)) {
    console.error('Nom de variable attendu (MAJUSCULES, chiffres, _).');
    process.exit(2);
  }
  return n;
};

switch (command) {
  case 'migrate': {
    if (!existsSync(envFile)) {
      console.error('.env introuvable.');
      process.exit(1);
    }
    const text = readFileSync(envFile, 'utf8');
    const values = parseEnv(text);
    const moved = Object.entries(values).filter(([k, v]) => v && isSecretName(k, v));
    if (!moved.length) {
      console.log('Aucun secret dans .env.');
      break;
    }
    const vault = { ...current(), ...Object.fromEntries(moved) };
    writeVault(root, vault);
    // Contrôle : le coffre se relit avant que le .env ne soit modifié
    const check = readVault(root);
    if (moved.some(([k, v]) => check?.[k] !== v)) throw new Error('Vérification du coffre échouée');
    const names = new Set(moved.map(([k]) => k));
    const lines = text.split(/\r?\n/).map((line) => {
      const m = /^\s*([A-Z0-9_]+)\s*=/.exec(line);
      return m && names.has(m[1])
        ? `# ${m[1]} : dans le coffre chiffré .secrets/vault.json (pnpm secrets list)`
        : line;
    });
    writeFileSync(envFile, lines.join('\n'));
    console.log(`${moved.length} secret(s) déplacé(s) dans le coffre : ${[...names].join(', ')}`);
    break;
  }
  case 'list':
    for (const key of Object.keys(current()).sort()) console.log(key);
    break;
  case 'set': {
    const key = name();
    const value = process.stdin.isTTY
      ? await readHidden(`Collez la valeur de ${key} (rien ne s'affiche), puis Entrée : `)
      : await readStdin();
    if (!value) throw new Error('Valeur vide.');
    writeVault(root, { ...current(), [key]: value });
    console.log(`${key} enregistré (${value.length} caractères, non affiché).`);
    break;
  }
  case 'get': {
    const value = current()[name()];
    if (value === undefined) process.exit(3);
    process.stdout.write(value);
    break;
  }
  case 'remove': {
    const key = name();
    const vault = current();
    delete vault[key];
    writeVault(root, vault);
    console.log(`${key} retiré.`);
    break;
  }
  case 'export-docker': {
    const dir = resolve(args[0] ?? join(root, 'infra/secrets'));
    mkdirSync(dir, { recursive: true });
    const vault = current();
    for (const [key, value] of Object.entries(vault)) {
      const file = join(dir, key.toLowerCase());
      writeFileSync(file, value, { mode: 0o600 });
      try {
        chmodSync(file, 0o600);
      } catch {
        // Windows : droits du dossier utilisateur
      }
    }
    console.log(`${Object.keys(vault).length} fichier(s) de secret écrits dans ${dir}`);
    break;
  }
  default:
    console.log(
      'Usage : pnpm secrets <migrate | list | set NOM | get NOM | remove NOM | export-docker [DIR]>',
    );
    console.log(`Coffre : ${vaultPath(root)}`);
    process.exit(command ? 2 : 0);
}
