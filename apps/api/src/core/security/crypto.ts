import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/** Jeton aléatoire opaque (256 bits par défaut), encodé base64url */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value: string | Buffer): Buffer {
  return createHash('sha256').update(value).digest();
}

/** Comparaison en temps constant (évite les attaques temporelles) */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Dérive une sous-clé dédiée à un usage (HKDF-SHA256) : une clé maître, des usages isolés */
export function deriveKey(masterKey: Buffer, purpose: string, length = 32): Buffer {
  return Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), `ghr:${purpose}`, length));
}

/** Clés maîtres précédentes (rotation) : liste de clés base64 séparées par des virgules */
export function decodePreviousKeys(list: string): Buffer[] {
  return list
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
    .map(decodeMasterKey);
}

export function decodeMasterKey(base64: string): Buffer {
  const key = Buffer.from(base64, 'base64');
  if (key.length !== 32) {
    throw new Error('Encryption key must be 32 bytes (base64-encoded)');
  }
  return key;
}

const VERSION = 'v1';

/**
 * Chiffrement authentifié AES-256-GCM des secrets stockés en base (secret TOTP…).
 * Format : v1.<iv>.<tag>.<chiffré> (base64url). Le préfixe de version permet la rotation.
 * `context` (AAD) lie le chiffré à son usage : un secret ne peut pas être déplacé vers un
 * autre enregistrement sans que le déchiffrement échoue.
 */
export class SecretBox {
  private readonly key: Buffer;
  /** Clés des clés maîtres PRÉCÉDENTES : lecture seule pendant une rotation (ADR-080) */
  private readonly previous: Buffer[];

  constructor(masterKey: Buffer, previousMasterKeys: Buffer[] = []) {
    this.key = deriveKey(masterKey, 'secret-box');
    this.previous = previousMasterKeys.map((k) => deriveKey(k, 'secret-box'));
  }

  encrypt(plaintext: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context));
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      VERSION,
      iv.toString('base64url'),
      tag.toString('base64url'),
      encrypted.toString('base64url'),
    ].join('.');
  }

  /** Chiffré avec la clé COURANTE ? (rotation : reste-t-il à rechiffrer ?) */
  isCurrent(payload: string, context: string): boolean {
    try {
      this.open(this.key, payload, context);
      return true;
    } catch {
      return false;
    }
  }

  decrypt(payload: string, context: string): string {
    const keys = [this.key, ...this.previous];
    for (const [i, key] of keys.entries()) {
      try {
        return this.open(key, payload, context);
      } catch (error) {
        if (i === keys.length - 1) throw error;
      }
    }
    throw new Error('Unsupported encrypted payload');
  }

  private open(key: Buffer, payload: string, context: string): string {
    const [version, iv, tag, data] = payload.split('.');
    if (version !== VERSION || !iv || !tag || !data) {
      throw new Error('Unsupported encrypted payload');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }
}
