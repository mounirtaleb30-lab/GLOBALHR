import { AsyncLocalStorage } from 'node:async_hooks';
import {
  runInTenantContext,
  type TenantTransaction,
  type TenantTransactionOptions,
} from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { RequestContext } from '../context/request-context.js';
import { MissingTenantContextError } from '../errors/domain-error.js';
import { PrismaService } from './prisma.service.js';

/** Transaction englobante en cours (unité de travail), partagée par les `run()` imbriqués */
const ambient = new AsyncLocalStorage<TenantTransaction>();

/** Signal interne : annule la transaction d'une simulation sans la traiter comme une erreur */
class DryRunRollback extends Error {}

/**
 * Unique point d'accès aux données tenant pour les modules métier (Unit of Work).
 * Le tenant provient du RequestContext, lui-même alimenté par le jeton authentifié.
 * Sans contexte tenant : erreur de programmation (500), jamais d'accès « global ».
 */
@Injectable()
export class TenantDatabase {
  constructor(private readonly prisma: PrismaService) {}

  private context() {
    const context = RequestContext.get();
    if (!context?.tenantId) {
      throw new MissingTenantContextError();
    }
    return { tenantId: context.tenantId, userId: context.userId ?? null };
  }

  run<T>(
    fn: (tx: TenantTransaction) => Promise<T>,
    options?: TenantTransactionOptions,
  ): Promise<T> {
    const context = this.context();
    // Dans une unité de travail englobante : même transaction (atomicité de l'ensemble)
    const current = ambient.getStore();
    if (current) return fn(current);
    return runInTenantContext(this.prisma.client, context, fn, options);
  }

  /**
   * Unité de travail englobante (imports, ADR-056) : tous les `run()` appelés par `fn` — y
   * compris dans les services métier — partagent UNE transaction, validée à la fin ; en
   * simulation (`dryRun`), elle est annulée : les vraies règles s'appliquent, rien ne reste.
   */
  async unitOfWork<T>(
    fn: (tx: TenantTransaction) => Promise<T>,
    options: { dryRun?: boolean; timeoutMs?: number } = {},
  ): Promise<T> {
    const context = this.context();
    let result: T | undefined;
    try {
      await runInTenantContext(
        this.prisma.client,
        context,
        async (tx) => {
          result = await ambient.run(tx, () => fn(tx));
          if (options.dryRun) throw new DryRunRollback();
        },
        { timeoutMs: options.timeoutMs ?? 30_000 },
      );
    } catch (error) {
      if (!(error instanceof DryRunRollback)) throw error;
    }
    return result as T;
  }

  /** Hors de toute unité de travail englobante (ex. écrire une progression qui doit rester) */
  detached<T>(fn: () => Promise<T>): Promise<T> {
    return ambient.exit(fn);
  }
}
