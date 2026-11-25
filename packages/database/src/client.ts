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
  /**
   * Certificat de l'autorité de la base (contenu PEM), pour les hébergeurs sans fichier secret
   * (ADR-083). Par défaut : variable `DATABASE_SSL_ROOT_CERT`. Absent : réglages TLS de l'URL.
   */
  sslRootCert?: string;
}

/** Paramètres TLS de l'URL remplacés par la configuration `ssl` du pilote */
const URL_TLS_PARAMS = [
  'sslmode',
  'sslrootcert',
  'sslcert',
  'sslkey',
  'sslpassword',
  'uselibpqcompat',
];

/**
 * Connexion TLS avec un certificat d'autorité fourni EN CONTENU (et non en chemin de fichier) :
 * vérification complète (chaîne ET nom d'hôte, équivalent de `sslmode=verify-full`). Les
 * paramètres TLS de l'URL sont retirés : sinon ceux de l'URL prévaudraient dans le pilote.
 */
export function tlsWithRootCert(
  connectionString: string,
  rootCert: string,
): { connectionString: string; ssl: { ca: string; rejectUnauthorized: true } } {
  // PEM tel quel, ou encodé en base64 (une seule ligne : sûr dans un formulaire web)
  const pem = rootCert.includes('BEGIN CERTIFICATE')
    ? rootCert
    : Buffer.from(rootCert.trim(), 'base64').toString('utf8');
  if (!pem.includes('BEGIN CERTIFICATE'))
    throw new Error('DATABASE_SSL_ROOT_CERT must contain a PEM certificate (or its base64)');
  const url = new URL(connectionString);
  for (const param of URL_TLS_PARAMS) url.searchParams.delete(param);
  return { connectionString: url.toString(), ssl: { ca: pem, rejectUnauthorized: true } };
}

/**
 * Crée un client Prisma 7 (driver adapter `pg`).
 * Ne JAMAIS l'utiliser directement pour des données tenant : passer par `runInTenantContext`.
 */
export function createPrismaClient(options: DatabaseClientOptions): PrismaClient {
  const rootCert = options.sslRootCert ?? process.env['DATABASE_SSL_ROOT_CERT'];
  const connection = rootCert
    ? tlsWithRootCert(options.connectionString, rootCert)
    : { connectionString: options.connectionString };
  const adapter = new PrismaPg({
    ...connection,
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
