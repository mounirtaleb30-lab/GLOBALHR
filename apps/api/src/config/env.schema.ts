import { envBoolean, isLocalDatabaseUrl, optionalUrl, postgresUrl } from '@ghr/server-kit';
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
    /**
     * Développement : une base NON locale (ex. instance cloud de développement) doit être
     * autorisée explicitement — garde-fou contre l'usage d'une base distante par erreur
     * (audit GHR-03). Sans effet en test et en production.
     */
    ALLOW_REMOTE_DATABASE: envBoolean(false),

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
    /**
     * Clés maîtres PRÉCÉDENTES (base64, séparées par des virgules) : encore lues pendant une
     * rotation (`pnpm secrets:rotate-master-key`, ADR-080), jamais utilisées pour écrire
     */
    PLATFORM_ENCRYPTION_PREVIOUS_KEYS: z
      .string()
      .default('')
      .refine(
        (v) =>
          v
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean)
            .every((k) => Buffer.from(k, 'base64').length === 32),
        'each key must be 32 bytes encoded in base64',
      ),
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
    /** Requêtes / fenêtre / CLIENT (tenant), toutes instances confondues (ADR-080) */
    TENANT_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(3000),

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
    /**
     * Exception EXPLICITE (ADR-083) : autorise `ANTIVIRUS_MODE=disabled` en production, pour une
     * démonstration sur données de test (hébergement gratuit sans la mémoire nécessaire à
     * ClamAV). Refusée par défaut ; signalée au démarrage et par la sonde de santé.
     */
    ALLOW_PRODUCTION_WITHOUT_ANTIVIRUS: envBoolean(false),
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

    // --- Paie : calculs par lots (ADR-063) ------------------------------------
    /** Traitement des calculs de paie par cette instance (file d'attente PostgreSQL) */
    PAYROLL_RUNNER_ENABLED: envBoolean(true),
    /** Recherche des calculs à reprendre (redémarrage, autre instance) */
    PAYROLL_SWEEP_INTERVAL_MS: z.coerce.number().int().min(200).default(30_000),

    // --- Notifications et e-mails (ADR-066) ------------------------------------
    /**
     * `smtp` : envoi par le serveur SMTP configuré ; `file` : e-mails écrits en fichiers .eml
     * dans MAIL_FILE_DIR (développement, aucune installation) ; `disabled` : aucun e-mail
     * (notifications dans l'application seulement ; liens d'activation à transmettre).
     * Par défaut : `file` en développement, `disabled` sinon.
     */
    MAIL_TRANSPORT: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.enum(['smtp', 'file', 'disabled']).optional(),
    ),
    /** Dossier des fichiers .eml (relatif à la racine du dépôt) */
    MAIL_FILE_DIR: z.string().min(1).default('.mail'),
    MAIL_FROM: z.email().default('no-reply@localhost.localdomain'),
    /** Nom d'expéditeur par défaut (le nom du client le remplace dans ses e-mails) */
    MAIL_FROM_NAME: z.string().min(1).max(100).default('GLOBAL HR PLATFORM'),
    MAIL_SMTP_HOST: z.string().default(''),
    MAIL_SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
    /** true : TLS dès la connexion (port 465) ; false : STARTTLS (port 587) */
    MAIL_SMTP_SECURE: envBoolean(false),
    /** STARTTLS obligatoire (refus d'un envoi en clair) */
    MAIL_SMTP_REQUIRE_TLS: envBoolean(true),
    MAIL_SMTP_USER: z.string().default(''),
    MAIL_SMTP_PASSWORD: z.string().default(''),
    /** Envoi des e-mails par cette instance (file d'attente PostgreSQL) */
    MAIL_RUNNER_ENABLED: envBoolean(true),
    MAIL_POLL_INTERVAL_MS: z.coerce.number().int().min(200).default(10_000),
    /** Tentatives avant abandon (e-mail marqué « échec » au journal) */
    MAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    /** Conservation du journal des envois (métadonnées) */
    MAIL_LOG_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
    /** Serveur d'envoi propre à chaque client (ADR-084) ; false : serveur de l'installation seul */
    MAIL_TENANT_SERVERS_ENABLED: envBoolean(true),
    /**
     * Autorise un serveur client sur une adresse interne (relais d'une installation sur site,
     * tests). Par défaut refusé : un client ne peut pas faire joindre le réseau interne.
     */
    MAIL_TENANT_SMTP_ALLOW_PRIVATE: envBoolean(false),
    /** Autorité de certification supplémentaire (PEM ou base64) acceptée pour ces serveurs */
    MAIL_TENANT_SMTP_EXTRA_CA: z.string().default(''),
    /** Temps et présences (ADR-071) : interrogation des connecteurs et calcul quotidien */
    TIME_RUNNER_ENABLED: envBoolean(true),
    TIME_RUNNER_INTERVAL_MS: z.coerce.number().int().min(1000).default(60_000),
    /** Autorise l'interrogation en HTTP et vers des réseaux internes (tests, poste local) */
    TIME_PULL_ALLOW_PRIVATE: envBoolean(false),
    /** Recrutement (ADR-072) : anonymisation quotidienne des candidats arrivés à échéance */
    RECRUITMENT_RUNNER_ENABLED: envBoolean(true),
    /** Évaluations (ADR-086) : ouverture datée de l'auto-évaluation, chaque heure */
    PERFORMANCE_RUNNER_ENABLED: envBoolean(true),
    /** Tableau de bord RH (ADR-077) : évaluation quotidienne des objectifs avec alerte */
    ANALYTICS_RUNNER_ENABLED: envBoolean(true),
    /** Rapports personnalisés (ADR-078) : envois programmés */
    REPORTS_RUNNER_ENABLED: envBoolean(true),
    /** Conservation des notifications dans l'application */
    NOTIFICATIONS_RETENTION_DAYS: z.coerce.number().int().min(7).max(3650).default(180),
    /** Relances des validations par cette instance */
    NOTIFICATIONS_REMINDERS_ENABLED: envBoolean(true),
    NOTIFICATIONS_REMINDER_INTERVAL_MS: z.coerce.number().int().min(1000).default(3_600_000),
  })
  .superRefine((env, ctx) => {
    if (env.MAIL_TRANSPORT === 'smtp' && !env.MAIL_SMTP_HOST) {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_SMTP_HOST'],
        message: 'MAIL_SMTP_HOST is required when MAIL_TRANSPORT=smtp',
      });
    }
    if (env.NODE_ENV === 'production' && env.MAIL_TRANSPORT === 'file') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_TRANSPORT'],
        message: 'e-mails cannot be written to files in production',
      });
    }
    if (env.NODE_ENV === 'development' && !env.ALLOW_REMOTE_DATABASE) {
      for (const key of ['DATABASE_URL', 'PLATFORM_DATABASE_URL'] as const) {
        if (!isLocalDatabaseUrl(env[key])) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'remote database in development: set ALLOW_REMOTE_DATABASE=true to confirm',
          });
        }
      }
    }
    if (env.NODE_ENV === 'production' && !env.REDIS_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['REDIS_URL'],
        message: 'rate limits must be shared between instances in production (Redis)',
      });
    }
    if (env.NODE_ENV === 'production' && !env.AUTH_COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_COOKIE_SECURE'],
        message: 'session cookies must be Secure in production',
      });
    }
    if (env.NODE_ENV === 'production' && env.SWAGGER_ENABLED) {
      ctx.addIssue({
        code: 'custom',
        path: ['SWAGGER_ENABLED'],
        message: 'the API documentation cannot be exposed in production',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      env.ANTIVIRUS_MODE === 'disabled' &&
      !env.ALLOW_PRODUCTION_WITHOUT_ANTIVIRUS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTIVIRUS_MODE'],
        message:
          'the antivirus cannot be disabled in production (explicit exception: ALLOW_PRODUCTION_WITHOUT_ANTIVIRUS=true)',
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
