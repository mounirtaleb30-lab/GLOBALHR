import { createPrismaClient, type PrismaClient } from '@ghr/database';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';

/**
 * Client Prisma de l'espace SuperAdmin (rôle ghr_platform).
 * Ce rôle n'a AUCUN droit sur les données RH : même un bug applicatif ne permettrait pas
 * au module plateforme de lire des collaborateurs, des contrats ou de la paie.
 * Utilisé exclusivement par le module `platform`.
 */
@Injectable()
export class PlatformPrismaService implements OnApplicationShutdown {
  readonly client: PrismaClient;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = createPrismaClient({
      connectionString: config.PLATFORM_DATABASE_URL,
      poolMax: Math.max(2, Math.floor(config.DATABASE_POOL_MAX / 2)),
      statementTimeoutMs: config.DATABASE_STATEMENT_TIMEOUT_MS,
      applicationName: 'ghr-api-platform',
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.$disconnect();
  }
}
