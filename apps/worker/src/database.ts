import { createPrismaClient, type PrismaClient } from '@ghr/database';
import type { FactoryProvider } from '@nestjs/common';
import { WORKER_CONFIG, type WorkerConfig } from './config/worker-config.js';

export const WORKER_PRISMA = Symbol('WORKER_PRISMA');

export const workerPrismaProvider: FactoryProvider<PrismaClient> = {
  provide: WORKER_PRISMA,
  inject: [WORKER_CONFIG],
  useFactory: (config: WorkerConfig) =>
    createPrismaClient({
      connectionString: config.WORKER_DATABASE_URL,
      poolMax: config.DATABASE_POOL_MAX,
      statementTimeoutMs: config.DATABASE_STATEMENT_TIMEOUT_MS,
      applicationName: 'ghr-worker',
    }),
};
