import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { SignJWT, decodeProtectedHeader } from 'jose';
import { describe, expect, it } from 'vitest';
import { AccessTokenService } from './access-token.js';
import { SecretBox, safeEqual } from './crypto.js';
import {
  generateTemporaryPassword,
  hashPassword,
  passwordPolicyViolations,
  verifyAgainstDummy,
  verifyPassword,
} from './password.js';
import { base32Decode, base32Encode, hotp, otpauthUri, totp, verifyTotp } from './totp.js';

describe('TOTP (RFC 6238 / RFC 4226)', () => {
  // Secret de test de la RFC 6238 (SHA-1) : "12345678901234567890"
  const rfcSecret = base32Encode(Buffer.from('12345678901234567890'));

  it.each([
    [59, '287082'],
    [1_111_111_109, '081804'],
    [1_111_111_111, '050471'],
    [1_234_567_890, '005924'],
    [2_000_000_000, '279037'],
    [20_000_000_000, '353130'],
  ])('vecteur RFC 6238 : T=%i → %s', (seconds, expected) => {
    expect(totp(rfcSecret, seconds * 1000)).toBe(expected);
  });

  it('vecteurs RFC 4226 (HOTP)', () => {
    const secret = Buffer.from('12345678901234567890');
    expect([0, 1, 2, 3, 9].map((c) => hotp(secret, c))).toEqual([
      '755224',
      '287082',
      '359152',
      '969429',
      '520489',
    ]);
  });

  it('encode et décode le base32 sans perte', () => {
    const data = randomBytes(20);
    expect(base32Decode(base32Encode(data)).equals(data)).toBe(true);
  });

  it('accepte un décalage d’un pas et refuse le rejeu', () => {
    const now = 1_700_000_000_000;
    const previous = totp(rfcSecret, now - 30_000);
    const step = verifyTotp(rfcSecret, previous, { nowMs: now });
    expect(step).not.toBeNull();
    expect(verifyTotp(rfcSecret, previous, { nowMs: now, lastUsedStep: step })).toBeNull();
  });

  it('refuse un code trop ancien ou mal formé', () => {
    const now = 1_700_000_000_000;
    expect(verifyTotp(rfcSecret, totp(rfcSecret, now - 120_000), { nowMs: now })).toBeNull();
    expect(verifyTotp(rfcSecret, '12345', { nowMs: now })).toBeNull();
  });

  it('produit une URI otpauth conforme', () => {
    expect(otpauthUri({ issuer: 'GLOBAL HR', account: 'a@b.ma', secret: 'ABC' })).toMatch(
      /^otpauth:\/\/totp\/GLOBAL%20HR%3Aa%40b\.ma\?secret=ABC&issuer=GLOBAL\+HR/,
    );
  });
});

describe('SecretBox (AES-256-GCM)', () => {
  const box = new SecretBox(randomBytes(32));

  it('chiffre et déchiffre', () => {
    const encrypted = box.encrypt('JBSWY3DPEHPK3PXP', 'user:1');
    expect(encrypted).toMatch(/^v1\./);
    expect(encrypted).not.toContain('JBSWY3DPEHPK3PXP');
    expect(box.decrypt(encrypted, 'user:1')).toBe('JBSWY3DPEHPK3PXP');
  });

  it('refuse un chiffré déplacé vers un autre contexte ou altéré', () => {
    const encrypted = box.encrypt('secret', 'user:1');
    expect(() => box.decrypt(encrypted, 'user:2')).toThrow();
    const tampered = encrypted.slice(0, -2) + (encrypted.endsWith('A') ? 'BB' : 'AA');
    expect(() => box.decrypt(tampered, 'user:1')).toThrow();
  });
});

describe('Mots de passe', () => {
  it('hache en Argon2id et vérifie', async () => {
    const hashed = await hashPassword('correct horse battery staple');
    expect(hashed).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(hashed, 'correct horse battery staple')).toBe(true);
    expect(await verifyPassword(hashed, 'wrong')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
    expect(await verifyAgainstDummy('x')).toBe(false);
  });

  it('applique la politique (longueur, liste noire, nom du compte)', () => {
    expect(passwordPolicyViolations({ password: 'short', minLength: 12 })).toHaveLength(1);
    expect(passwordPolicyViolations({ password: 'Password1234', minLength: 12 })).toContain(
      'password is too common',
    );
    expect(
      passwordPolicyViolations({
        password: 'samira.alaoui-2026!',
        email: 'samira.alaoui@atlas.ma',
        minLength: 12,
      }),
    ).toContain('password must not contain the account name');
    expect(passwordPolicyViolations({ password: 'aaaaaaaaaaaaaa', minLength: 12 })).toContain(
      'password must not repeat a single character',
    );
    expect(
      passwordPolicyViolations({
        password: 'Vague-Atlas-Cèdre-2026',
        email: 'admin@ghr.ma',
        minLength: 12,
      }),
    ).toEqual([]);
  });

  it('génère des mots de passe provisoires lisibles et conformes à la politique', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const p = generateTemporaryPassword(12, 'admin@ghr.ma');
      expect(p).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{4}(-[a-km-zA-HJ-NP-Z2-9]{4}){3}$/);
      seen.add(p);
    }
    expect(seen.size).toBe(50);
    for (const min of [10, 20, 40, 124, 125, 128]) {
      const p = generateTemporaryPassword(min);
      expect(p.length).toBeGreaterThanOrEqual(min);
      expect(passwordPolicyViolations({ password: p, minLength: min })).toEqual([]);
    }
  });

  it('compare en temps constant', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('AccessTokenService (EdDSA)', () => {
  const pem = generateKeyPairSync('ed25519')
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString();
  const service = new AccessTokenService(Buffer.from(pem).toString('base64'), 600);
  const claims = {
    sub: '0195f2a0-0000-7000-8000-000000000001',
    sid: '0195f2a0-0000-7000-8000-000000000002',
    role: 'SUPERADMIN' as const,
  };

  it('signe et vérifie un jeton plateforme', async () => {
    expect(await service.verifyPlatform(await service.signPlatform(claims))).toEqual(claims);
  });

  it('refuse un jeton expiré', async () => {
    const old = await service.signPlatform(claims, Math.floor(Date.now() / 1000) - 3600);
    await expect(service.verifyPlatform(old)).rejects.toThrow();
  });

  it('refuse un jeton signé par une autre clé', async () => {
    const otherPem = generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    const other = new AccessTokenService(Buffer.from(otherPem).toString('base64'), 600);
    await expect(service.verifyPlatform(await other.signPlatform(claims))).rejects.toThrow();
  });

  it('refuse une clé qui n’est pas Ed25519', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    expect(() => new AccessTokenService(Buffer.from(rsa).toString('base64'), 600)).toThrow(
      /Ed25519/,
    );
  });

  describe('rotation des clés', () => {
    const newKey = () => generateKeyPairSync('ed25519');
    const b64 = (pem: string | Buffer) => Buffer.from(pem).toString('base64');
    const tenantClaims = {
      sub: claims.sub,
      sid: claims.sid,
      tid: '0195f2a0-0000-7000-8000-00000000000a',
    };

    it('accepte les jetons signés par la clé précédente et signe avec la nouvelle', async () => {
      const oldPair = newKey();
      const newPair = newKey();
      const before = new AccessTokenService(
        b64(oldPair.privateKey.export({ type: 'pkcs8', format: 'pem' })),
        600,
      );
      const issuedBefore = await before.signTenant(tenantClaims);
      const after = new AccessTokenService(
        b64(newPair.privateKey.export({ type: 'pkcs8', format: 'pem' })),
        600,
        [b64(oldPair.publicKey.export({ type: 'spki', format: 'pem' }))],
      );
      expect(await after.verifyTenant(issuedBefore)).toEqual(tenantClaims);
      const issuedAfter = await after.signTenant(tenantClaims);
      expect(decodeProtectedHeader(issuedAfter).kid).toBe(await after.currentKeyId());
      expect(await after.currentKeyId()).not.toBe(await before.currentKeyId());
      // L'ancienne instance ne connaît pas la nouvelle clé
      await expect(before.verifyTenant(issuedAfter)).rejects.toThrow();
    });

    it('refuse un jeton sans kid ou au kid inconnu, même correctement signé', async () => {
      const pair = newKey();
      const forged = await new SignJWT({ sid: claims.sid, tid: tenantClaims.tid })
        .setProtectedHeader({ alg: 'EdDSA' })
        .setSubject(claims.sub)
        .setIssuer('ghr')
        .setAudience('ghr-tenant')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(pair.privateKey);
      const service2 = new AccessTokenService(
        b64(pair.privateKey.export({ type: 'pkcs8', format: 'pem' })),
        600,
      );
      await expect(service2.verifyTenant(forged)).rejects.toThrow(/Unknown signing key/);
    });

    it('refuse une ancienne clé qui n’est pas Ed25519', () => {
      const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({
        type: 'spki',
        format: 'pem',
      });
      expect(() => new AccessTokenService(b64(pem), 600, [b64(rsa)])).toThrow(/Ed25519/);
    });
  });
});
