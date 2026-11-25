import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { TenantTransaction } from '@ghr/database';
import { deriveKey } from './crypto.js';

const wrap = (kek: Buffer, dek: Buffer, tenantId: string, version: number) => {
  const box = seal(kek, dek, `dek:${tenantId}:${version}`);
  return [b64(box.iv), b64(box.tag), b64(box.data)].join('.');
};

interface Aead {
  iv: Buffer;
  tag: Buffer;
  data: Buffer;
}

function seal(key: Buffer, plaintext: Buffer, aad: string): Aead {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), data };
}

function open(key: Buffer, box: Aead, aad: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, box.iv);
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(box.tag);
  return Buffer.concat([decipher.update(box.data), decipher.final()]);
}

const b64 = (b: Buffer) => b.toString('base64url');
const unb64 = (s: string) => Buffer.from(s, 'base64url');

/**
 * Chiffrement d'ENVELOPPE des données C3 (docs/07 §5.1, ADR-009 / ADR-053) :
 * - une clé de données (DEK, 256 bits) par tenant et par version, stockée CHIFFRÉE par la
 *   clé maître (KEK) dans `tenant_data_keys` ; la base ne contient jamais de clé en clair ;
 * - valeurs chiffrées AES-256-GCM, format `k<version>.<iv>.<tag>.<chiffré>` : la version
 *   préfixée permet la rotation (nouvelles écritures en vN, anciennes lisibles) ;
 * - AAD = tenant + champ + enregistrement : un chiffré déplacé ailleurs ne se déchiffre pas ;
 * - index aveugle HMAC-SHA256 (clé dérivée de la DEK v1, stable aux rotations) : recherche
 *   exacte sans déchiffrer.
 * KEK V1 : dérivée (HKDF, usage dédié) du secret maître de l'instance ; V2 : KMS / Vault.
 */
export class TenantDataCipher {
  private readonly kek: Buffer;
  /** KEK des clés maîtres PRÉCÉDENTES : déballage seul pendant une rotation (ADR-080) */
  private readonly previousKeks: Buffer[];
  /** DEK déchiffrées en mémoire du processus (jamais journalisées) */
  private readonly keys = new Map<string, Buffer>();

  constructor(masterKey: Buffer, previousMasterKeys: Buffer[] = []) {
    this.kek = deriveKey(masterKey, 'tenant-data-kek');
    this.previousKeks = previousMasterKeys.map((k) => deriveKey(k, 'tenant-data-kek'));
  }

  private unwrapWith(kek: Buffer, tenantId: string, version: number, wrapped: string): Buffer {
    const [iv, tag, data] = wrapped.split('.');
    if (!iv || !tag || !data) throw new Error('Malformed wrapped key');
    return open(
      kek,
      { iv: unb64(iv), tag: unb64(tag), data: unb64(data) },
      `dek:${tenantId}:${version}`,
    );
  }

  private unwrap(tenantId: string, version: number, wrapped: string): Buffer {
    const keks = [this.kek, ...this.previousKeks];
    for (const [i, kek] of keks.entries()) {
      try {
        return this.unwrapWith(kek, tenantId, version, wrapped);
      } catch (error) {
        if (i === keks.length - 1) throw error;
      }
    }
    throw new Error('Malformed wrapped key');
  }

  /**
   * Rotation de la clé maître : clé de données re-scellée par la KEK COURANTE (la DEK, donc
   * les données chiffrées, ne changent pas). `null` : déjà scellée par la clé courante.
   */
  rewrap(tenantId: string, version: number, wrapped: string): string | null {
    try {
      this.unwrapWith(this.kek, tenantId, version, wrapped);
      return null;
    } catch {
      return wrap(this.kek, this.unwrap(tenantId, version, wrapped), tenantId, version);
    }
  }

  private async key(tx: TenantTransaction, tenantId: string, version: number): Promise<Buffer> {
    const cacheKey = `${tenantId}:${version}`;
    const cached = this.keys.get(cacheKey);
    if (cached) return cached;
    const row = await tx.tenantDataKey.findUnique({
      where: { tenantId_version: { tenantId, version } },
    });
    if (!row) throw new Error(`Unknown data key version ${version}`);
    const dek = this.unwrap(tenantId, version, row.wrappedKey);
    this.keys.set(cacheKey, dek);
    return dek;
  }

  /** Version active (la plus récente) ; la première est créée à la première écriture */
  private async activeVersion(tx: TenantTransaction, tenantId: string): Promise<number> {
    const latest = await tx.tenantDataKey.findFirst({
      where: { tenantId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    if (latest) return latest.version;
    const dek = randomBytes(32);
    const box = seal(this.kek, dek, `dek:${tenantId}:1`);
    // Création concurrente possible : la clé primaire départage, le perdant relit
    await tx.$executeRaw`
      INSERT INTO tenant_data_keys (tenant_id, version, wrapped_key)
      VALUES (${tenantId}::uuid, 1, ${[b64(box.iv), b64(box.tag), b64(box.data)].join('.')})
      ON CONFLICT DO NOTHING`;
    return 1;
  }

  async encrypt(tx: TenantTransaction, tenantId: string, plaintext: string, context: string) {
    const version = await this.activeVersion(tx, tenantId);
    const box = seal(
      await this.key(tx, tenantId, version),
      Buffer.from(plaintext, 'utf8'),
      `${tenantId}:${context}`,
    );
    return `k${version}.${b64(box.iv)}.${b64(box.tag)}.${b64(box.data)}`;
  }

  async decrypt(tx: TenantTransaction, tenantId: string, payload: string, context: string) {
    const [prefix, iv, tag, data] = payload.split('.');
    const version = Number(prefix?.slice(1));
    if (!prefix?.startsWith('k') || !Number.isInteger(version) || !iv || !tag || !data) {
      throw new Error('Unsupported encrypted payload');
    }
    return open(
      await this.key(tx, tenantId, version),
      { iv: unb64(iv), tag: unb64(tag), data: unb64(data) },
      `${tenantId}:${context}`,
    ).toString('utf8');
  }

  /**
   * Chiffrement d'un contenu BINAIRE (fichiers, ADR-055) : `[1][version u16][iv 12][tag 16]
   * [chiffré]`. Même DEK et même liaison au contexte (AAD) que les champs.
   */
  async encryptBytes(tx: TenantTransaction, tenantId: string, plaintext: Buffer, context: string) {
    const version = await this.activeVersion(tx, tenantId);
    const box = seal(await this.key(tx, tenantId, version), plaintext, `${tenantId}:${context}`);
    const header = Buffer.alloc(3);
    header.writeUInt8(1, 0);
    header.writeUInt16BE(version, 1);
    return { version, payload: Buffer.concat([header, box.iv, box.tag, box.data]) };
  }

  async decryptBytes(tx: TenantTransaction, tenantId: string, payload: Buffer, context: string) {
    if (payload.length < 31 || payload.readUInt8(0) !== 1) {
      throw new Error('Unsupported encrypted payload');
    }
    const version = payload.readUInt16BE(1);
    return open(
      await this.key(tx, tenantId, version),
      { iv: payload.subarray(3, 15), tag: payload.subarray(15, 31), data: payload.subarray(31) },
      `${tenantId}:${context}`,
    );
  }

  /** Index aveugle (32 octets) d'une valeur NORMALISÉE pour un usage donné */
  async blindIndex(tx: TenantTransaction, tenantId: string, purpose: string, value: string) {
    await this.activeVersion(tx, tenantId);
    const base = await this.key(tx, tenantId, 1);
    const key = deriveKey(base, `bidx:${purpose}`);
    return createHmac('sha256', key).update(value, 'utf8').digest();
  }
}
