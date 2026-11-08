import { envBoolean, optionalUrl, postgresUrl } from '@ghr/server-kit';
import { z } from 'zod';

/**
 * Configuration de l'API, validée au démarrage : une variable invalide empêche le
 * lancement (fail fast) — docs/07-strategie-securite.md §10 (A05).
 */
export const apiEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

    API_HOST: z.string().default('0.0.0.0'),
    API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    /** Valeur Express "trust proxy" : adresse(s) des reverse proxies autorisés */
    TRUST_PROXY: z.string().default('loopback'),
    /** Taille maximale d'un corps de requête JSON (hors upload de fichiers) */
    BODY_LIMIT: z
      .string()
      .regex(/^\d+(kb|mb)$/)
      .default('1mb'),
    WEB_ORIGIN: z.url(),

    DATABASE_URL: postgresUrl,
    /** Rôle ghr_platform : espace SuperAdmin (aucun accès aux données RH) */
    PLATFORM_DATABASE_URL: postgresUrl,

    /** Clé privée Ed25519 (PKCS#8 PEM en base64) — infra/scripts/generate-secrets.mjs */
    AUTH_JWT_PRIVATE_KEY: z
      .string()
      .min(80, 'missing or invalid (run infra/scripts/generate-secrets.mjs)'),
    /**
     * Clés publiques Ed25519 PRÉCÉDENTES (PEM en base64, séparées par des virgules), encore
     * acceptées en vérification après une rotation — infra/scripts/rotate-jwt-key.mjs
     */
    AUTH_JWT_PREVIOUS_PUBLIC_KEYS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
      ),
    /** 32 octets en base64 — chiffrement des secrets, dérivation des clés CSRF */
    PLATFORM_ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes encoded in base64'),
    AUTH_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
    AUTH_PLATFORM_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24).default(8),
    AUTH_PLATFORM_IDLE_MINUTES: z.coerce.number().int().min(5).max(240).default(30),
    AUTH_COOKIE_SECURE: envBoolean(true),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
    DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).default(15_000),

    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    LOG_PRETTY: envBoolean(false),

    SWAGGER_ENABLED: envBoolean(false),

    RATE_LIMIT_TTL_SECONDS: z.coerce.number().int().min(1).default(60),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(600),
    /** Requêtes / minute / IP sur les routes d'authentification */
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),

    REDIS_URL: optionalUrl,

    // --- Fichiers (ADR-055) ----------------------------------------------------
    /** Point d'accès S3 (MinIO local, AWS S3…) ; vide : documents et photos indisponibles */
    STORAGE_S3_ENDPOINT: optionalUrl,
    STORAGE_S3_REGION: z.string().min(1).default('us-east-1'),
    STORAGE_S3_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
      .default('ghr-files'),
    STORAGE_S3_ACCESS_KEY: z.string().default(''),
    STORAGE_S3_SECRET_KEY: z.string().default(''),
    /** Adressage « chemin » (MinIO) plutôt que sous-domaine */
    STORAGE_S3_FORCE_PATH_STYLE: envBoolean(true),
    /** Taille maximale d'un fichier déposé */
    FILE_MAX_SIZE_MB: z.coerce.number().int().min(1).max(50).default(10),
    /** `disabled` : fichiers acceptés sans analyse (marqués « non analysé ») — interdit en production */
    ANTIVIRUS_MODE: z.enum(['clamav', 'disabled']).default('clamav'),
    CLAMAV_HOST: z.string().default('127.0.0.1'),
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).default(3310),
    CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30_000),

    // --- Imports de masse (ADR-056) ------------------------------------------
    /** Traitement des imports par cette instance (désactivable sur une instance dédiée) */
    IMPORTS_RUNNER_ENABLED: envBoolean(true),
    /** Recherche des imports à reprendre (redémarrage, autre instance) */
    IMPORTS_SWEEP_INTERVAL_MS: z.coerce.number().int().min(200).default(30_000),
    /** Durée maximale d'une simulation (transaction annulée à la fin) */
    IMPORTS_SIMULATION_TIMEOUT_MS: z.coerce.number().int().min(10_000).default(900_000),
    /** Conservation des valeurs importées (minimisation : effacées ensuite) */
    IMPORTS_ROW_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.ANTIVIRUS_MODE === 'disabled') {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTIVIRUS_MODE'],
        message: 'the antivirus cannot be disabled in production',
      });
    }
    if (env.STORAGE_S3_ENDPOINT && (!env.STORAGE_S3_ACCESS_KEY || !env.STORAGE_S3_SECRET_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_S3_ACCESS_KEY'],
        message: 'S3 credentials are required when STORAGE_S3_ENDPOINT is set',
      });
    }
  });

export type ApiEnv = z.infer<typeof apiEnvSchema>;
