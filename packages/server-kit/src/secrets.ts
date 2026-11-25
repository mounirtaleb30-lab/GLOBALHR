import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Secrets hors du fichier .env (audit GHR-01 / GHR-02, ADR-080).
 *
 * - Production (conteneurs) : variable `NOM_FILE` = chemin d'un fichier de secret Docker
 *   (`/run/secrets/…`) ; son contenu devient la variable `NOM` (convention Docker / Kubernetes).
 * - Développement : COFFRE local `.secrets/vault.json`, chiffré AES-256-GCM ; la clé du coffre
 *   est protégée par Windows DPAPI (liée à la session Windows de l'utilisateur) ou, ailleurs,
 *   dérivée d'une phrase secrète (`GHR_VAULT_PASSPHRASE`, scrypt). Copié sur une autre machine
 *   ou une autre session, le coffre est illisible.
 *
 * Ordre de priorité : environnement du processus > fichiers `_FILE` > .env > coffre.
 */
export const VAULT_RELATIVE_PATH = join('.secrets', 'vault.json');
const AAD = Buffer.from('ghr-vault:v1');
const DPAPI_ENTROPY = 'ghr-vault';

/** Une variable est-elle un secret (à garder hors du .env) ? */
export function isSecretName(name: string, value = ''): boolean {
  if (/(PASSWORD|SECRET|PRIVATE_KEY|ENCRYPTION_KEY|_TOKEN)$/.test(name)) return true;
  if (/PREVIOUS_KEYS$/.test(name) && /ENCRYPTION/.test(name)) return true;
  // URL portant un mot de passe (postgresql://role:motdepasse@hôte…) — exemple, ghr-allow-secret
  return /_URL$/.test(name) && /:\/\/[^:@/]+:[^@]+@/.test(value);
}

/**
 * `NOM_FILE` → `NOM` pour un secret (contenu du fichier, sans le saut de ligne final), sans
 * écraser `NOM` ; fichier absent : erreur (démarrage refusé)
 */
export function loadSecretFiles(env: NodeJS.ProcessEnv = process.env): string[] {
  const loaded: string[] = [];
  for (const [key, path] of Object.entries(env)) {
    if (!key.endsWith('_FILE') || !path) continue;
    const name = key.slice(0, -'_FILE'.length);
    // Seulement les secrets (mots de passe, clés, URL) : d'autres outils utilisent aussi
    // le suffixe _FILE pour de simples chemins (ex. NPM_CONFIG_GLOBAL_IGNORE_FILE)
    if (!/(PASSWORD|SECRET|_KEY|_KEYS|_TOKEN|_URL|_PASS)$/.test(name)) continue;
    if (env[name] !== undefined && env[name] !== '') continue;
    if (!existsSync(path)) throw new Error(`${key}: secret file not found`);
    env[name] = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
    loaded.push(name);
  }
  return loaded;
}

interface VaultFile {
  version: 1;
  protection: 'dpapi' | 'passphrase';
  /** DPAPI : clé du coffre protégée ; phrase secrète : sel scrypt */
  key: string;
  iv: string;
  tag: string;
  data: string;
}

function powershell(script: string, input: string): string {
  const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
  });
  if (res.status !== 0) throw new Error('Windows DPAPI is unavailable for the secrets vault');
  return res.stdout.trim();
}

const dpapi = (mode: 'Protect' | 'Unprotect', data: Buffer): Buffer =>
  Buffer.from(
    powershell(
      `Add-Type -AssemblyName System.Security; ` +
        `$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); ` +
        `$e=[Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}'); ` +
        `$o=[Security.Cryptography.ProtectedData]::${mode}($b,$e,'CurrentUser'); ` +
        `[Console]::Out.Write([Convert]::ToBase64String($o))`,
      data.toString('base64'),
    ),
    'base64',
  );

function passphraseKey(salt: Buffer): Buffer {
  const passphrase = process.env['GHR_VAULT_PASSPHRASE'];
  if (!passphrase) throw new Error('GHR_VAULT_PASSPHRASE is required to open the secrets vault');
  return scryptSync(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

export function vaultPath(root: string): string {
  return join(root, VAULT_RELATIVE_PATH);
}

/** Secrets du coffre (déchiffrés en mémoire) ; undefined si aucun coffre */
export function readVault(root: string): Record<string, string> | undefined {
  const file = vaultPath(root);
  if (!existsSync(file)) return undefined;
  const vault = JSON.parse(readFileSync(file, 'utf8')) as VaultFile;
  if (vault.version !== 1) throw new Error('Unsupported secrets vault version');
  const key =
    vault.protection === 'dpapi'
      ? dpapi('Unprotect', Buffer.from(vault.key, 'base64'))
      : passphraseKey(Buffer.from(vault.key, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(vault.iv, 'base64'));
  decipher.setAAD(AAD);
  decipher.setAuthTag(Buffer.from(vault.tag, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(vault.data, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(plain.toString('utf8')) as Record<string, string>;
}

/** Écrit le coffre (nouvelle clé à chaque écriture) ; écriture atomique */
export function writeVault(root: string, secrets: Record<string, string>): void {
  const file = vaultPath(root);
  mkdirSync(dirname(file), { recursive: true });
  const useDpapi = process.platform === 'win32' && !process.env['GHR_VAULT_PASSPHRASE'];
  let key: Buffer;
  let protectedKey: Buffer;
  if (useDpapi) {
    key = randomBytes(32);
    protectedKey = dpapi('Protect', key);
  } else {
    protectedKey = randomBytes(16);
    key = passphraseKey(protectedKey);
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AAD);
  const data = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(secrets), 'utf8')),
    cipher.final(),
  ]);
  const vault: VaultFile = {
    version: 1,
    protection: useDpapi ? 'dpapi' : 'passphrase',
    key: protectedKey.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
  writeFileSync(`${file}.tmp`, `${JSON.stringify(vault, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

/** Charge les secrets du coffre dans l'environnement (sans écraser) ; noms chargés */
export function loadVaultSecrets(root: string, env: NodeJS.ProcessEnv = process.env): string[] {
  // Coffre désactivé, ou déjà chargé par un processus parent (variables héritées)
  if (env['GHR_VAULT_DISABLED'] === 'true' || env['GHR_VAULT_LOADED'] === '1') return [];
  const secrets = readVault(root);
  if (!secrets) return [];
  env['GHR_VAULT_LOADED'] = '1';
  const loaded: string[] = [];
  for (const [key, value] of Object.entries(secrets)) {
    if (env[key] === undefined || env[key] === '') {
      env[key] = value;
      loaded.push(key);
    }
  }
  return loaded;
}
