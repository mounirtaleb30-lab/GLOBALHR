import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { ConfigValidationError, parseConfig } from '@ghr/server-kit';
import { describe, expect, it } from 'vitest';
import { apiEnvSchema } from './env.schema.js';

const base = {
  DATABASE_URL: 'postgresql://ghr_app:x@localhost:5432/ghr_dev',
  PLATFORM_DATABASE_URL: 'postgresql://ghr_platform:x@localhost:5432/ghr_dev',
  WEB_ORIGIN: 'http://localhost:3000',
  AUTH_JWT_PRIVATE_KEY: Buffer.from(
    generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  ).toString('base64'),
  PLATFORM_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
};

describe('apiEnvSchema', () => {
  it('applique des valeurs par défaut sûres', () => {
    const env = parseConfig(apiEnvSchema, base);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      API_PORT: 4000,
      SWAGGER_ENABLED: false,
      BODY_LIMIT: '1mb',
      RATE_LIMIT_MAX: 600,
    });
    expect(env.REDIS_URL).toBeUndefined();
  });

  it('refuse le démarrage sans base de données', () => {
    expect(() => parseConfig(apiEnvSchema, { WEB_ORIGIN: base.WEB_ORIGIN })).toThrow(
      ConfigValidationError,
    );
  });

  it('refuse un port invalide', () => {
    expect(() => parseConfig(apiEnvSchema, { ...base, API_PORT: '70000' })).toThrow(/API_PORT/);
  });

  it('refuse une clé de chiffrement de mauvaise taille', () => {
    expect(() =>
      parseConfig(apiEnvSchema, {
        ...base,
        PLATFORM_ENCRYPTION_KEY: randomBytes(16).toString('base64'),
      }),
    ).toThrow(/PLATFORM_ENCRYPTION_KEY/);
  });

  it('impose des cookies Secure par défaut', () => {
    expect(parseConfig(apiEnvSchema, base).AUTH_COOKIE_SECURE).toBe(true);
  });

  it('analyse les fichiers par défaut et interdit de désactiver l’antivirus en production', () => {
    const env = parseConfig(apiEnvSchema, base);
    expect(env).toMatchObject({ ANTIVIRUS_MODE: 'clamav', FILE_MAX_SIZE_MB: 10 });
    expect(env.STORAGE_S3_ENDPOINT).toBeUndefined();
    expect(parseConfig(apiEnvSchema, { ...base, ANTIVIRUS_MODE: 'disabled' }).ANTIVIRUS_MODE).toBe(
      'disabled',
    );
    expect(() =>
      parseConfig(apiEnvSchema, { ...base, NODE_ENV: 'production', ANTIVIRUS_MODE: 'disabled' }),
    ).toThrow(/ANTIVIRUS_MODE/);
  });

  it('exige les identifiants S3 quand un stockage est configuré', () => {
    expect(() =>
      parseConfig(apiEnvSchema, { ...base, STORAGE_S3_ENDPOINT: 'http://127.0.0.1:9000' }),
    ).toThrow(/STORAGE_S3_ACCESS_KEY/);
  });

  it('refuse une limite de corps non bornée', () => {
    expect(() => parseConfig(apiEnvSchema, { ...base, BODY_LIMIT: 'unlimited' })).toThrow(
      /BODY_LIMIT/,
    );
  });
});
