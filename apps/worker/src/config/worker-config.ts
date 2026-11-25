import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  envBoolean,
  isLocalDatabaseUrl,
  loadWorkspaceEnv,
  optionalUrl,
  parseConfig,
  postgresUrl,
} from '@ghr/server-kit';
import { z } from 'zod';

export const workerEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    /** Rôle ghr_worker : RLS + politique de relais outbox (docs/04 §4) */
    WORKER_DATABASE_URL: postgresUrl,
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(5),
    DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).default(600_000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    LOG_PRETTY: envBoolean(false),
    WORKER_OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(2000),
    WORKER_OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
    /** Au-delà, l'événement n'est plus retenté et une alerte est journalisée */
    WORKER_OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(10),
    /** Intervalle de scellement du journal d'audit des tenants (ADR-046) */
    WORKER_AUDIT_SEAL_INTERVAL_MS: z.coerce.number().int().min(10_000).default(300_000),
    /** Contrôle de fraîcheur de la table de fermeture de la structure (ADR-052) */
    WORKER_ORG_CLOSURE_INTERVAL_MS: z.coerce.number().int().min(10_000).default(600_000),
    /** Retrait des accès des collaborateurs sortis (ADR-054) */
    WORKER_LEAVERS_INTERVAL_MS: z.coerce.number().int().min(10_000).default(3_600_000),
    /** Acquisition des congés, clôture annuelle et expiration des reports (ADR-059) */
    WORKER_LEAVE_ACCRUAL_INTERVAL_MS: z.coerce.number().int().min(10_000).default(3_600_000),
    REDIS_URL: optionalUrl,
    /** Développement : base non locale autorisée explicitement (audit GHR-03) */
    ALLOW_REMOTE_DATABASE: envBoolean(false),
  })
  .superRefine((env, ctx) => {
    if (
      env.NODE_ENV === 'development' &&
      !env.ALLOW_REMOTE_DATABASE &&
      !isLocalDatabaseUrl(env.WORKER_DATABASE_URL)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['WORKER_DATABASE_URL'],
        message: 'remote database in development: set ALLOW_REMOTE_DATABASE=true to confirm',
      });
    }
  });

export type WorkerEnv = z.infer<typeof workerEnvSchema>;
export interface WorkerConfig extends WorkerEnv {
  version: string;
}

export const WORKER_CONFIG = Symbol('WORKER_CONFIG');

export function loadWorkerConfig(
  overrides: Partial<Record<keyof WorkerEnv, string>> = {},
): WorkerConfig {
  loadWorkspaceEnv(import.meta.dirname);
  const env = parseConfig(workerEnvSchema, { ...process.env, ...overrides });
  const pkg = JSON.parse(
    readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8'),
  ) as {
    version: string;
  };
  return { ...env, version: pkg.version };
}
