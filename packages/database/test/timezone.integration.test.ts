/**
 * Régression : les horodatages écrits par Prisma doivent être exacts quel que soit le
 * fuseau horaire du serveur PostgreSQL (ici Europe/Paris sur le poste de développement).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../src/client.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { testDatabaseUrl } from './helpers.js';

let prisma: PrismaClient;

beforeAll(() => {
  prisma = createPrismaClient({ connectionString: testDatabaseUrl('owner'), poolMax: 1 });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('Horodatages', () => {
  it('écrit les dates JavaScript sans décalage par rapport à l’horloge de la base', async () => {
    const written = new Date();
    const [row] = await prisma.$queryRaw<{ drift_seconds: number }[]>`
      SELECT abs(extract(epoch FROM (${written}::timestamptz - now())))::float AS drift_seconds`;
    expect(row!.drift_seconds).toBeLessThan(5);
  });

  it('relit une date à l’identique (aller-retour)', async () => {
    const code = `ZZ${Date.now() % 1000}`;
    try {
      const created = await prisma.currency.create({
        data: { code: code.slice(0, 3).toUpperCase().replace(/\d/g, 'Q'), labels: { fr: 'Test' } },
      });
      const reread = await prisma.currency.findUniqueOrThrow({ where: { code: created.code } });
      expect(reread.updatedAt.getTime()).toBe(created.updatedAt.getTime());
      const [db] = await prisma.$queryRaw<{ drift_seconds: number }[]>`
        SELECT abs(extract(epoch FROM (updated_at - now())))::float AS drift_seconds FROM platform.currencies WHERE code = ${created.code}`;
      expect(db!.drift_seconds).toBeLessThan(60);
      await prisma.currency.delete({ where: { code: created.code } });
    } catch (error) {
      await prisma.currency.deleteMany({ where: { labels: { equals: { fr: 'Test' } } } });
      throw error;
    }
  });
});
