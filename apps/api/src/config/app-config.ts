import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadWorkspaceEnv, parseConfig } from '@ghr/server-kit';
import { apiEnvSchema, type ApiEnv } from './env.schema.js';

export const APP_CONFIG = Symbol('APP_CONFIG');

export interface AppConfig extends ApiEnv {
  /** Version applicative (package.json) */
  version: string;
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
  return { ...env, version: readAppVersion() };
}
