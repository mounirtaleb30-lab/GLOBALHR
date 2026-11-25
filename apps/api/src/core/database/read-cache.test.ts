import { describe, expect, it, vi } from 'vitest';
import { readKey, withReadCache, type ReadCacheStats } from './read-cache.js';

/** Faux client transactionnel : comptabilise les lectures réellement exécutées */
function fakeTx() {
  const calls: string[] = [];
  const rows = [{ id: 'b' }, { id: 'a' }];
  const tx = {
    company: {
      findMany: vi.fn(async (args: unknown) => {
        calls.push(`findMany ${JSON.stringify(args)}`);
        return rows.map((r) => ({ ...r }));
      }),
      count: vi.fn(async () => {
        calls.push('count');
        return 2;
      }),
      create: vi.fn(async () => {
        calls.push('create');
        return { id: 'c' };
      }),
      findFirst: vi.fn(async (_args?: unknown) => {
        calls.push('findFirst');
        throw new Error('boom');
      }),
    },
    $queryRaw: vi.fn(async () => {
      calls.push('raw');
      return [];
    }),
  };
  return { tx, calls };
}

describe('per-computation read cache', () => {
  it('sends an identical read only once and different arguments separately', async () => {
    const { tx, calls } = fakeTx();
    const stats: ReadCacheStats = { requested: 0, executed: 0 };
    const cached = withReadCache(tx, stats);
    const [a, b] = await Promise.all([
      cached.company.findMany({ where: { id: { in: ['a'] } } }),
      cached.company.findMany({ where: { id: { in: ['a'] } } }),
    ]);
    await cached.company.findMany({ where: { id: { in: ['b'] } } });
    expect(calls.filter((c) => c.startsWith('findMany'))).toHaveLength(2);
    expect(a).toEqual(b);
    expect(stats).toEqual({ requested: 3, executed: 2 });
  });

  it('gives every caller its own array (in-place sort does not leak)', async () => {
    const { tx } = fakeTx();
    const cached = withReadCache(tx);
    const first = (await cached.company.findMany({})) as { id: string }[];
    first.sort((x, y) => x.id.localeCompare(y.id));
    const second = (await cached.company.findMany({})) as { id: string }[];
    expect(second.map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('never memoizes writes, raw queries or failed reads', async () => {
    const { tx, calls } = fakeTx();
    const cached = withReadCache(tx);
    await cached.company.create();
    await cached.company.create();
    await cached.$queryRaw();
    await cached.$queryRaw();
    await expect(cached.company.findFirst({})).rejects.toThrow('boom');
    await expect(cached.company.findFirst({})).rejects.toThrow('boom');
    expect(calls).toEqual(['create', 'create', 'raw', 'raw', 'findFirst', 'findFirst']);
  });

  it('builds unambiguous keys (BigInt, dates)', () => {
    expect(readKey('m', 'findMany', { n: 1n })).not.toBe(readKey('m', 'findMany', { n: '1' }));
    expect(readKey('m', 'findMany', { d: new Date('2026-01-01') })).toBe(
      readKey('m', 'findMany', { d: new Date('2026-01-01T00:00:00.000Z') }),
    );
    expect(readKey('a', 'count', {})).not.toBe(readKey('b', 'count', {}));
  });
});
