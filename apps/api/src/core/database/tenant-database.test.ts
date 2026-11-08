import { describe, expect, it, vi } from 'vitest';
import { RequestContext } from '../context/request-context.js';
import { MissingTenantContextError } from '../errors/domain-error.js';
import type { PrismaService } from './prisma.service.js';
import { TenantDatabase } from './tenant-database.js';

const TENANT = '0195f2a0-0000-7000-8000-000000000001';

function setup() {
  const executeRaw = vi.fn().mockResolvedValue(1);
  const $transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({ $executeRaw: executeRaw }),
  );
  const prisma = { client: { $transaction } } as unknown as PrismaService;
  return { db: new TenantDatabase(prisma), $transaction, executeRaw };
}

describe('TenantDatabase', () => {
  it('refuse tout accès aux données tenant hors contexte tenant', () => {
    const { db, $transaction } = setup();
    expect(() =>
      RequestContext.run({ requestId: 'req-00000001' }, () => db.run(async () => 1)),
    ).toThrow(MissingTenantContextError);
    expect($transaction).not.toHaveBeenCalled();
  });

  it('utilise le tenant du contexte de requête', async () => {
    const { db, executeRaw } = setup();
    const result = await RequestContext.run({ requestId: 'req-00000002', tenantId: TENANT }, () =>
      db.run(async () => 'done'),
    );
    expect(result).toBe('done');
    expect(executeRaw.mock.calls[0]?.[1]).toBe(TENANT);
  });

  it('partage UNE transaction entre les run() imbriqués d’une unité de travail', async () => {
    const { db, $transaction } = setup();
    const seen: unknown[] = [];
    const result = await RequestContext.run({ requestId: 'req-3', tenantId: TENANT }, () =>
      db.unitOfWork(async (outer) => {
        seen.push(outer);
        await db.run(async (tx) => seen.push(tx));
        await db.run(async (tx) => seen.push(tx));
        // Hors unité de travail : une transaction distincte
        await db.detached(() => db.run(async (tx) => seen.push(tx)));
        return 42;
      }),
    );
    expect(result).toBe(42);
    expect(seen[1]).toBe(seen[0]);
    expect(seen[2]).toBe(seen[0]);
    expect(seen[3]).not.toBe(seen[0]);
    expect($transaction).toHaveBeenCalledTimes(2);
  });

  it('annule une simulation (dryRun) sans erreur, et propage les vraies erreurs', async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const committed: string[] = [];
    // Simule Prisma : la transaction n'est validée que si la fonction réussit
    const $transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const value = await fn({ $executeRaw: executeRaw });
      committed.push('commit');
      return value;
    });
    const db = new TenantDatabase({ client: { $transaction } } as unknown as PrismaService);
    const ctx = { requestId: 'req-4', tenantId: TENANT };
    const simulated = await RequestContext.run(ctx, () =>
      db.unitOfWork(async () => 'valid', { dryRun: true }),
    );
    expect(simulated).toBe('valid');
    expect(committed).toEqual([]);
    await expect(
      RequestContext.run(ctx, () =>
        db.unitOfWork(async () => {
          throw new Error('rule broken');
        }),
      ),
    ).rejects.toThrow('rule broken');
  });
});
