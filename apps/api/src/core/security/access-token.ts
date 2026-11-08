import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import {
  SignJWT,
  calculateJwkThumbprint,
  decodeProtectedHeader,
  exportJWK,
  jwtVerify,
  type JWTPayload,
} from 'jose';
import { v7 as uuidv7 } from 'uuid';

export const TOKEN_ISSUER = 'ghr';
export const PLATFORM_AUDIENCE = 'ghr-platform';
export const TENANT_AUDIENCE = 'ghr-tenant';

export interface TenantAccessClaims {
  /** Utilisateur du tenant */
  sub: string;
  /** Session (révocable) */
  sid: string;
  /** Tenant : SEULE source du contexte tenant de la requête */
  tid: string;
}

export interface PlatformAccessClaims {
  /** Identifiant du compte SuperAdmin */
  sub: string;
  /** Session (révocable) */
  sid: string;
  role: 'SUPERADMIN' | 'SUPPORT';
}

const decodePem = (base64Pem: string) => Buffer.from(base64Pem, 'base64').toString('utf8');
const thumbprint = async (key: KeyObject) => calculateJwkThumbprint(await exportJWK(key));

/**
 * Jetons d'accès signés EdDSA (Ed25519), de courte durée (10 min par défaut).
 *
 * Rotation des clés (ADR-045) : la clé privée COURANTE signe ; les clés publiques
 * PRÉCÉDENTES restent acceptées en vérification le temps que les jetons émis avec elles
 * expirent. La clé de vérification est choisie par le `kid` (empreinte RFC 7638) : un
 * `kid` inconnu est refusé. Les jetons de rafraîchissement étant opaques, une rotation ne
 * ferme aucune session.
 */
export class AccessTokenService {
  private readonly privateKey: KeyObject;
  private readonly currentPublicKey: KeyObject;
  private readonly previousPublicKeys: KeyObject[];
  private keyring: Promise<{ kid: string; keys: Map<string, KeyObject> }> | undefined;

  constructor(
    privateKeyBase64Pem: string,
    private readonly ttlSeconds: number,
    previousPublicKeysBase64Pem: readonly string[] = [],
  ) {
    this.privateKey = createPrivateKey(decodePem(privateKeyBase64Pem));
    if (this.privateKey.asymmetricKeyType !== 'ed25519') {
      throw new Error('AUTH_JWT_PRIVATE_KEY must be an Ed25519 private key');
    }
    this.currentPublicKey = createPublicKey(this.privateKey);
    this.previousPublicKeys = previousPublicKeysBase64Pem.map((pem) => {
      const key = createPublicKey(decodePem(pem));
      if (key.asymmetricKeyType !== 'ed25519') {
        throw new Error('AUTH_JWT_PREVIOUS_PUBLIC_KEYS must contain Ed25519 public keys');
      }
      return key;
    });
  }

  private loadKeyring() {
    this.keyring ??= (async () => {
      const kid = await thumbprint(this.currentPublicKey);
      const keys = new Map<string, KeyObject>([[kid, this.currentPublicKey]]);
      for (const key of this.previousPublicKeys) keys.set(await thumbprint(key), key);
      return { kid, keys };
    })();
    return this.keyring;
  }

  /** Identifiant de la clé de signature courante */
  async currentKeyId(): Promise<string> {
    return (await this.loadKeyring()).kid;
  }

  private async sign(
    payload: JWTPayload,
    sub: string,
    audience: string,
    nowSeconds: number,
  ): Promise<string> {
    return new SignJWT(payload)
      .setProtectedHeader({ alg: 'EdDSA', kid: await this.currentKeyId(), typ: 'JWT' })
      .setSubject(sub)
      .setIssuer(TOKEN_ISSUER)
      .setAudience(audience)
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + this.ttlSeconds)
      .setJti(uuidv7())
      .sign(this.privateKey);
  }

  /** Lève une erreur si la clé (kid), la signature, l'émetteur, l'audience ou l'expiration est invalide */
  private async verify(token: string, audience: string): Promise<JWTPayload> {
    const { kid } = decodeProtectedHeader(token);
    const key = typeof kid === 'string' ? (await this.loadKeyring()).keys.get(kid) : undefined;
    if (!key) throw new Error('Unknown signing key');
    const { payload } = await jwtVerify(token, key, {
      issuer: TOKEN_ISSUER,
      audience,
      algorithms: ['EdDSA'],
      clockTolerance: 5,
    });
    return payload;
  }

  signPlatform(claims: PlatformAccessClaims, nowSeconds = Math.floor(Date.now() / 1000)) {
    return this.sign(
      { sid: claims.sid, role: claims.role },
      claims.sub,
      PLATFORM_AUDIENCE,
      nowSeconds,
    );
  }

  async verifyPlatform(token: string): Promise<PlatformAccessClaims> {
    const payload = await this.verify(token, PLATFORM_AUDIENCE);
    const role = payload['role'];
    if (
      typeof payload.sub !== 'string' ||
      typeof payload['sid'] !== 'string' ||
      (role !== 'SUPERADMIN' && role !== 'SUPPORT')
    ) {
      throw new Error('Invalid token claims');
    }
    return { sub: payload.sub, sid: payload['sid'], role };
  }

  /** Jeton d'un utilisateur client : audience distincte (un jeton éditeur n'y est jamais accepté) */
  signTenant(claims: TenantAccessClaims, nowSeconds = Math.floor(Date.now() / 1000)) {
    return this.sign({ sid: claims.sid, tid: claims.tid }, claims.sub, TENANT_AUDIENCE, nowSeconds);
  }

  async verifyTenant(token: string): Promise<TenantAccessClaims> {
    const payload = await this.verify(token, TENANT_AUDIENCE);
    if (
      typeof payload.sub !== 'string' ||
      typeof payload['sid'] !== 'string' ||
      typeof payload['tid'] !== 'string'
    ) {
      throw new Error('Invalid token claims');
    }
    return { sub: payload.sub, sid: payload['sid'], tid: payload['tid'] };
  }

  get accessTtlSeconds(): number {
    return this.ttlSeconds;
  }
}
