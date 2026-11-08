import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from './generated/prisma/client.js';
import { InvalidTenantContextError, runInTenantContext } from './tenant-context.js';

const fakePrisma = () => {
  const $transaction = vi.fn();
  return { client: { $transaction } as unknown as PrismaClient, $transaction };
};

describe('runInTenantContext — validation du contexte', () => {
  it.each([
    ['vide', ''],
    ['injection SQL', "00000000-0000-0000-0000-000000000000' OR '1'='1"],
    ['non UUID', 'tenant-a'],
  ])('rejette un tenantId %s sans ouvrir de transaction', async (_label, tenantId) => {
    const { client, $transaction } = fakePrisma();
    await expect(runInTenantContext(client, { tenantId }, async () => 1)).rejects.toBeInstanceOf(
      InvalidTenantContextError,
    );
    expect($transaction).not.toHaveBeenCalled();
  });

  it('rejette un userId invalide', async () => {
    const { client } = fakePrisma();
    await expect(
      runInTenantContext(
        client,
        { tenantId: '0195f2a0-0000-7000-8000-000000000001', userId: 'admin' },
        async () => 1,
      ),
    ).rejects.toBeInstanceOf(InvalidTenantContextError);
  });

  it('positionne le contexte puis exécute la fonction dans la transaction', async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const tx = { $executeRaw: executeRaw };
    const $transaction = vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx));
    const client = { $transaction } as unknown as PrismaClient;

    const result = await runInTenantContext(
      client,
      { tenantId: '0195f2a0-0000-7000-8000-000000000001' },
      async () => 'ok',
    );

    expect(result).toBe('ok');
    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [, tenantArg, userArg] = executeRaw.mock.calls[0] as unknown[];
    expect(tenantArg).toBe('0195f2a0-0000-7000-8000-000000000001');
    expect(userArg).toBe('');
  });
});
