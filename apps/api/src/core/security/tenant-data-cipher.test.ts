import { randomBytes } from 'node:crypto';
import type { TenantTransaction } from '@ghr/database';
import { describe, expect, it } from 'vitest';
import { TenantDataCipher } from './tenant-data-cipher.js';

/** Table tenant_data_keys en mémoire (mêmes appels que Prisma) */
function fakeTx() {
  const rows = new Map<string, { tenantId: string; version: number; wrappedKey: string }>();
  const tx = {
    rows,
    tenantDataKey: {
      findUnique: async ({
        where,
      }: {
        where: { tenantId_version: { tenantId: string; version: number } };
      }) =>
        rows.get(`${where.tenantId_version.tenantId}:${where.tenantId_version.version}`) ?? null,
      findFirst: async ({ where }: { where: { tenantId: string } }) => {
        const versions = [...rows.values()].filter((r) => r.tenantId === where.tenantId);
        return versions.sort((a, b) => b.version - a.version)[0] ?? null;
      },
    },
    $executeRaw: async (_sql: TemplateStringsArray, tenantId: string, wrapped: string) => {
      const key = `${tenantId}:1`;
      if (!rows.has(key)) rows.set(key, { tenantId, version: 1, wrappedKey: wrapped });
      return 1;
    },
  };
  return tx as unknown as TenantTransaction & { rows: typeof rows };
}

const TENANT_A = '00000000-0000-4000-8000-00000000000a';
const TENANT_B = '00000000-0000-4000-8000-00000000000b';

describe('TenantDataCipher (enveloppe AES-256-GCM, ADR-053)', () => {
  const master = randomBytes(32);

  it('chiffre avec une clé de données par tenant, jamais stockée en clair', async () => {
    const tx = fakeTx();
    const cipher = new TenantDataCipher(master);
    const payload = await cipher.encrypt(tx, TENANT_A, 'AB123456', 'identity-number:doc1');
    expect(payload).toMatch(/^k1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(payload).not.toContain('AB123456');
    expect(await cipher.decrypt(tx, TENANT_A, payload, 'identity-number:doc1')).toBe('AB123456');
    const stored = [...tx.rows.values()][0]!;
    expect(stored.wrappedKey.split('.')).toHaveLength(3);
    // Deux chiffrements de la même valeur diffèrent (IV aléatoire)
    expect(await cipher.encrypt(tx, TENANT_A, 'AB123456', 'identity-number:doc1')).not.toBe(
      payload,
    );
  });

  it('refuse un chiffré déplacé (autre enregistrement, autre tenant) ou altéré', async () => {
    const tx = fakeTx();
    const cipher = new TenantDataCipher(master);
    const payload = await cipher.encrypt(tx, TENANT_A, 'AB123456', 'identity-number:doc1');
    await expect(cipher.decrypt(tx, TENANT_A, payload, 'identity-number:doc2')).rejects.toThrow();
    await cipher.encrypt(tx, TENANT_B, 'x', 'c'); // clé du tenant B
    await expect(cipher.decrypt(tx, TENANT_B, payload, 'identity-number:doc1')).rejects.toThrow();
    const [v, iv, tag, data] = payload.split('.');
    const tampered = [v, iv, tag, `${data!.slice(0, -2)}AA`].join('.');
    await expect(cipher.decrypt(tx, TENANT_A, tampered, 'identity-number:doc1')).rejects.toThrow();
  });

  it('ne déchiffre rien sans la bonne clé maître', async () => {
    const tx = fakeTx();
    const payload = await new TenantDataCipher(master).encrypt(tx, TENANT_A, 'secret', 'ctx');
    await expect(
      new TenantDataCipher(randomBytes(32)).decrypt(tx, TENANT_A, payload, 'ctx'),
    ).rejects.toThrow();
  });

  it('chiffre un contenu binaire lié à son fichier (ADR-055)', async () => {
    const tx = fakeTx();
    const cipher = new TenantDataCipher(master);
    const content = Buffer.concat([Buffer.from('%PDF-1.4 '), randomBytes(2048)]);
    const { version, payload } = await cipher.encryptBytes(tx, TENANT_A, content, 'file:f1');
    expect(version).toBe(1);
    expect(payload.includes(Buffer.from('%PDF'))).toBe(false);
    expect(await cipher.decryptBytes(tx, TENANT_A, payload, 'file:f1')).toEqual(content);
    // Contenu déplacé vers un autre fichier, altéré ou tronqué : refusé
    await expect(cipher.decryptBytes(tx, TENANT_A, payload, 'file:f2')).rejects.toThrow();
    const tampered = Buffer.from(payload);
    tampered[tampered.length - 1]! ^= 0xff;
    await expect(cipher.decryptBytes(tx, TENANT_A, tampered, 'file:f1')).rejects.toThrow();
    await expect(
      cipher.decryptBytes(tx, TENANT_A, payload.subarray(0, 20), 'file:f1'),
    ).rejects.toThrow();
  });

  it('produit un index aveugle stable, propre au tenant et à l’usage', async () => {
    const tx = fakeTx();
    const cipher = new TenantDataCipher(master);
    const a1 = await cipher.blindIndex(tx, TENANT_A, 'identity-number', 'AB123456');
    expect(a1).toHaveLength(32);
    expect(await cipher.blindIndex(tx, TENANT_A, 'identity-number', 'AB123456')).toEqual(a1);
    expect(await cipher.blindIndex(tx, TENANT_A, 'identity-number', 'AB123457')).not.toEqual(a1);
    expect(await cipher.blindIndex(tx, TENANT_A, 'other-purpose', 'AB123456')).not.toEqual(a1);
    expect(await cipher.blindIndex(tx, TENANT_B, 'identity-number', 'AB123456')).not.toEqual(a1);
  });
});
