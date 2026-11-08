import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export interface DatabaseClientOptions {
  /** Chaîne de connexion PostgreSQL (rôle ghr_app ou ghr_worker en exécution) */
  connectionString: string;
  /** Taille maximale du pool de connexions */
  poolMax?: number;
  /** Durée maximale d'une requête SQL (protection DoS) — docs/07 §6 */
  statementTimeoutMs?: number;
  /** Visible dans pg_stat_activity : facilite le diagnostic */
  applicationName?: string;
}

/**
 * Crée un client Prisma 7 (driver adapter `pg`).
 * Ne JAMAIS l'utiliser directement pour des données tenant : passer par `runInTenantContext`.
 */
export function createPrismaClient(options: DatabaseClientOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    max: options.poolMax ?? 10,
    statement_timeout: options.statementTimeoutMs ?? 15_000,
    application_name: options.applicationName ?? 'ghr',
    // Sessions en UTC, quel que soit le fuseau du serveur PostgreSQL : l'adaptateur transmet
    // les dates sans décalage horaire, qui seraient sinon interprétées dans le fuseau local
    // du serveur (décalage des horodatages par rapport à now()).
    options: '-c TimeZone=UTC',
  });
  return new PrismaClient({ adapter });
}
