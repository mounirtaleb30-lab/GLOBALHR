import { describe, expect, it } from 'vitest';
import {
  type AuditRowContent,
  auditRowHash,
  canonicalJson,
  normalizeIp,
  sealHash,
  toAuditJson,
} from './audit-integrity.js';

const row: AuditRowContent = {
  id: '0195f2a0-0000-7000-8000-000000000001',
  tenantId: '0195f2a0-0000-7000-8000-0000000000aa',
  occurredAt: new Date('2026-11-06T10:00:00.123Z'),
  actorUserId: null,
  actorType: 'USER',
  sessionId: null,
  requestId: 'req-1',
  ip: '127.0.0.1',
  module: 'iam',
  action: 'auth.login',
  entityType: null,
  entityId: null,
  outcome: 'SUCCESS',
  beforeData: null,
  afterData: { b: 2, a: [1, { z: true, y: null }] },
};

describe('normalizeIp', () => {
  it('ramène les formes équivalentes à une seule (écriture = relecture inet)', () => {
    expect(normalizeIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(normalizeIp('::ffff:7f00:1')).toBe('127.0.0.1');
    expect(normalizeIp('2001:0DB8:0000:0000:0000:0000:0000:0001')).toBe('2001:db8::1');
    expect(normalizeIp('2001:db8::1/128')).toBe('2001:db8::1');
    expect(normalizeIp('10.0.0.1/32')).toBe('10.0.0.1');
    expect(normalizeIp('::1')).toBe('::1');
    expect(normalizeIp(null)).toBeNull();
    expect(normalizeIp('')).toBeNull();
  });
});

describe('auditRowHash', () => {
  it('ne dépend ni de l’ordre des clés JSON, ni de la forme de l’IP, ni de null/absent', () => {
    const variant = {
      ...row,
      ip: '::ffff:127.0.0.1',
      afterData: { a: [1, { y: null, z: true }], b: 2 },
    };
    expect(auditRowHash(variant).equals(auditRowHash(row))).toBe(true);
    expect(auditRowHash({ ...row, beforeData: undefined }).equals(auditRowHash(row))).toBe(true);
  });

  it('change dès qu’un champ change', () => {
    for (const change of [
      { action: 'auth.logout' },
      { outcome: 'FAILURE' },
      { occurredAt: new Date('2026-11-06T10:00:00.124Z') },
      { afterData: { b: 3, a: [1, { z: true, y: null }] } },
      { actorUserId: '0195f2a0-0000-7000-8000-000000000002' },
    ]) {
      expect(auditRowHash({ ...row, ...change }).equals(auditRowHash(row))).toBe(false);
    }
  });

  it('produit des données JSON identiques à celles relues depuis la base', () => {
    expect(toAuditJson({ b: 1, a: undefined, c: { y: 1, x: 2 } })).toEqual({
      b: 1,
      c: { x: 2, y: 1 },
    });
    expect(toAuditJson(undefined)).toBeNull();
    expect(canonicalJson({ b: 1, a: [2, 1] })).toBe('{"a":[2,1],"b":1}');
  });
});

describe('sealHash', () => {
  const seal = {
    tenantId: row.tenantId,
    seq: 2,
    periodStart: new Date('2026-11-06T09:00:00Z'),
    periodEnd: new Date('2026-11-06T10:00:00Z'),
    rowCount: 12,
    rowsDigest: new Uint8Array(32).fill(1),
    prevHash: new Uint8Array(32).fill(2),
  };

  it('lie le sceau à son contenu et au sceau précédent', () => {
    const reference = sealHash(seal);
    expect(sealHash({ ...seal }).equals(reference)).toBe(true);
    expect(sealHash({ ...seal, rowCount: 11 }).equals(reference)).toBe(false);
    expect(sealHash({ ...seal, prevHash: new Uint8Array(32).fill(3) }).equals(reference)).toBe(
      false,
    );
    expect(
      sealHash({ ...seal, periodEnd: new Date('2026-11-06T10:00:01Z') }).equals(reference),
    ).toBe(false);
  });
});
