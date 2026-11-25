import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  isSecretName,
  loadSecretFiles,
  loadVaultSecrets,
  readVault,
  vaultPath,
  writeVault,
} from './secrets.js';

const dirs: string[] = [];
const tempRoot = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghr-vault-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env['GHR_VAULT_PASSPHRASE'];
});

describe('secrets hors du .env (ADR-080)', () => {
  it('reconnaît les secrets : mots de passe, clés, URL avec identifiants', () => {
    expect(isSecretName('GHR_APP_PASSWORD')).toBe(true);
    expect(isSecretName('AUTH_JWT_PRIVATE_KEY')).toBe(true);
    expect(isSecretName('PLATFORM_ENCRYPTION_KEY')).toBe(true);
    expect(isSecretName('PLATFORM_ENCRYPTION_PREVIOUS_KEYS')).toBe(true);
    const url = 'postgresql://ghr_app:s3cret@localhost:5432/ghr'; // valeur factice, ghr-allow-secret
    expect(isSecretName('DATABASE_URL', url)).toBe(true);
    expect(isSecretName('WEB_ORIGIN', 'http://localhost:3000')).toBe(false);
    expect(isSecretName('REDIS_URL', 'redis://localhost:6379')).toBe(false);
    expect(isSecretName('AUTH_JWT_PREVIOUS_PUBLIC_KEYS')).toBe(false);
  });

  it('lit les secrets Docker (NOM_FILE) sans écraser une valeur fournie', () => {
    const dir = tempRoot();
    writeFileSync(join(dir, 'pw'), 'from-file\n');
    const env: NodeJS.ProcessEnv = {
      DB_PASSWORD_FILE: join(dir, 'pw'),
      DB_URL_FILE: join(dir, 'pw'),
      DB_URL: 'kept',
      NPM_CONFIG_GLOBAL_IGNORE_FILE: join(dir, 'absent'),
      STORAGE_S3_ACCESS_KEY_FILE: join(dir, 'pw'),
    };
    expect(loadSecretFiles(env)).toEqual(['DB_PASSWORD', 'STORAGE_S3_ACCESS_KEY']);
    expect(env).toMatchObject({ DB_PASSWORD: 'from-file', DB_URL: 'kept' });
    expect(() => loadSecretFiles({ X_PASSWORD_FILE: join(dir, 'absent') })).toThrow(
      /X_PASSWORD_FILE/,
    );
  });

  it('coffre chiffré : relu à l’identique, illisible sans la clé, sans écraser l’environnement', () => {
    process.env['GHR_VAULT_PASSPHRASE'] = 'phrase de test du coffre';
    const root = tempRoot();
    writeVault(root, { DATABASE_URL: 'postgresql://a:b@h/db', SECRET_X: 'valeur' });
    const raw = readFileSync(vaultPath(root), 'utf8');
    expect(raw).not.toContain('valeur');
    expect(raw).not.toContain('postgresql');
    expect(JSON.parse(raw)).toMatchObject({ version: 1, protection: 'passphrase' });
    expect(readVault(root)).toEqual({ DATABASE_URL: 'postgresql://a:b@h/db', SECRET_X: 'valeur' });
    const env: NodeJS.ProcessEnv = { SECRET_X: 'déjà fourni' };
    expect(loadVaultSecrets(root, env)).toEqual(['DATABASE_URL']);
    expect(env).toMatchObject({ SECRET_X: 'déjà fourni', GHR_VAULT_LOADED: '1' });
    // Déjà chargé par le processus parent : non rouvert
    expect(loadVaultSecrets(root, env)).toEqual([]);
    process.env['GHR_VAULT_PASSPHRASE'] = 'mauvaise phrase';
    expect(() => readVault(root)).toThrow();
    expect(readVault(tempRoot())).toBeUndefined();
  });

  it.runIf(process.platform === 'win32')(
    'Windows : clé du coffre protégée par DPAPI (session de l’utilisateur)',
    () => {
      const root = tempRoot();
      writeVault(root, { GHR_APP_PASSWORD: 'dpapi-value' });
      expect(JSON.parse(readFileSync(vaultPath(root), 'utf8')).protection).toBe('dpapi');
      expect(readVault(root)).toEqual({ GHR_APP_PASSWORD: 'dpapi-value' });
    },
    60_000,
  );
});
