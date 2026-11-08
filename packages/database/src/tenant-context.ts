import type { Prisma, PrismaClient } from './generated/prisma/client.js';

/** Client de transaction exposé aux repositories : toutes ses requêtes sont soumises à la RLS du tenant */
export type TenantTransaction = Prisma.TransactionClient;

export interface TenantContext {
  /** Tenant courant — provient EXCLUSIVEMENT du jeton d'authentification signé */
  tenantId: string;
  /** Utilisateur courant (NULL pour un traitement système) */
  userId?: string | null;
}

export interface TenantTransactionOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  /** Durée maximale de la transaction (ms) */
  timeoutMs?: number;
  /** Attente maximale d'une connexion du pool (ms) */
  maxWaitMs?: number;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvalidTenantContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTenantContextError';
  }
}

function assertUuid(value: string | null | undefined, label: string): void {
  if (value != null && !UUID_PATTERN.test(value)) {
    throw new InvalidTenantContextError(`${label} must be a UUID`);
  }
}

/**
 * Positionne le contexte tenant dans une transaction DÉJÀ OUVERTE (local à la transaction).
 * Réservé aux opérations qui doivent écrire dans plusieurs schémas atomiquement
 * (ex. provisioning d'un tenant par l'espace SuperAdmin).
 */
export async function setTenantContext(
  tx: TenantTransaction,
  context: TenantContext,
): Promise<void> {
  if (!context.tenantId) throw new InvalidTenantContextError('tenantId is required');
  assertUuid(context.tenantId, 'tenantId');
  assertUuid(context.userId, 'userId');
  await tx.$executeRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true),
                              set_config('app.user_id', ${context.userId ?? ''}, true)`;
}

/**
 * Exécute `fn` dans une transaction où `app.tenant_id` / `app.user_id` sont positionnés
 * avec `set_config(..., true)` : LOCAL à la transaction, donc aucune fuite de contexte
 * entre requêtes partageant une connexion du pool (compatible PgBouncer mode transaction).
 *
 * Si le contexte n'est pas positionné, les politiques RLS ne renvoient aucune ligne.
 */
export async function runInTenantContext<T>(
  prisma: PrismaClient,
  context: TenantContext,
  fn: (tx: TenantTransaction) => Promise<T>,
  options: TenantTransactionOptions = {},
): Promise<T> {
  if (!context.tenantId) {
    throw new InvalidTenantContextError('tenantId is required');
  }
  assertUuid(context.tenantId, 'tenantId');
  assertUuid(context.userId, 'userId');

  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true),
                                  set_config('app.user_id', ${context.userId ?? ''}, true)`;
      return fn(tx);
    },
    {
      isolationLevel: options.isolationLevel,
      timeout: options.timeoutMs ?? 10_000,
      maxWait: options.maxWaitMs ?? 5_000,
    },
  );
}
