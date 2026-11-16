import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { findWorkspaceRoot, loadWorkspaceEnv, parseConfig } from '@ghr/server-kit';
import { apiEnvSchema, type ApiEnv } from './env.schema.js';

export const APP_CONFIG = Symbol('APP_CONFIG');

export interface AppConfig extends ApiEnv {
  /** Version applicative (package.json) */
  version: string;
  /** Mode d'envoi effectif des e-mails (défaut selon l'environnement, ADR-066) */
  mailTransport: 'smtp' | 'file' | 'disabled';
  /** Dossier absolu des fichiers .eml (mode `file`) */
  mailFileDir: string;
}

export function readAppVersion(): string {
  const pkg = JSON.parse(
    readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8'),
  ) as {
    version: string;
  };
  return pkg.version;
}

/** Charge .env (si présent, sans écraser l'environnement) puis valide la configuration */
export function loadAppConfig(overrides: Partial<Record<keyof ApiEnv, string>> = {}): AppConfig {
  loadWorkspaceEnv(import.meta.dirname);
  const env = parseConfig(apiEnvSchema, { ...process.env, ...overrides });
  const root = findWorkspaceRoot(import.meta.dirname) ?? process.cwd();
  return {
    ...env,
    version: readAppVersion(),
    mailTransport: env.MAIL_TRANSPORT ?? (env.NODE_ENV === 'development' ? 'file' : 'disabled'),
    mailFileDir: isAbsolute(env.MAIL_FILE_DIR)
      ? env.MAIL_FILE_DIR
      : resolve(root, env.MAIL_FILE_DIR),
  };
}
