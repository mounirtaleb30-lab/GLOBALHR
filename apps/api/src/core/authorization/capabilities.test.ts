import { describe, expect, it } from 'vitest';
import { buildCapabilities, companyFilter } from './capabilities.js';

const TENANT = { type: 'TENANT' as const, refId: null, refCode: null };
const MOROCCO = { type: 'COUNTRY' as const, refId: null, refCode: 'MA' };
const COMPANY = {
  type: 'COMPANY' as const,
  refId: '0195f2a0-0000-7000-8000-0000000000c1',
  refCode: null,
};
const ORG_UNIT = {
  type: 'ORG_UNIT_TREE' as const,
  refId: '0195f2a0-0000-7000-8000-0000000000u1',
  refCode: null,
};

describe('buildCapabilities', () => {
  it('réunit les permissions et les périmètres de toutes les attributions', () => {
    const caps = buildCapabilities([
      { permissions: ['iam.user:read', 'organization.company:read'], scopes: [MOROCCO] },
      { permissions: ['organization.company:read'], scopes: [COMPANY, MOROCCO] },
    ]);
    expect(caps.scopesFor('organization.company:read')).toEqual([MOROCCO, COMPANY]);
    expect(caps.has('iam.role:read')).toBe(false);
  });

  it('n’accorde une permission d’administration que par un périmètre TENANT', () => {
    const restricted = buildCapabilities([
      { permissions: ['iam.user:read', 'organization.company:read'], scopes: [MOROCCO] },
    ]);
    expect(restricted.permissions).toEqual(['organization.company:read']);
    const tenantWide = buildCapabilities([{ permissions: ['iam.user:read'], scopes: [TENANT] }]);
    expect(tenantWide.has('iam.user:read')).toBe(true);
  });

  it('n’accorde rien sans attribution', () => {
    expect(buildCapabilities([]).permissions).toEqual([]);
  });
});

describe('companyFilter (ABAC)', () => {
  it('TENANT donne accès à toutes les sociétés', () => {
    expect(companyFilter([MOROCCO, TENANT])).toEqual({ kind: 'all' });
  });

  it('combine pays et sociétés', () => {
    expect(companyFilter([MOROCCO, COMPANY])).toEqual({
      kind: 'some',
      countryCodes: ['MA'],
      companyIds: [COMPANY.refId],
    });
  });

  it('un établissement ou une unité vaut pour sa société ; équipe et soi-même : rien', () => {
    expect(companyFilter([{ ...ORG_UNIT, companyId: COMPANY.refId }])).toEqual({
      kind: 'some',
      countryCodes: [],
      companyIds: [COMPANY.refId],
    });
    // Société non résolue (référence supprimée) : échec fermé
    expect(companyFilter([ORG_UNIT])).toEqual({ kind: 'none' });
    for (const type of ['MANAGED_DIRECT', 'MANAGED_ALL', 'SELF', 'POPULATION'] as const) {
      expect(companyFilter([{ type, refId: null, refCode: null }])).toEqual({ kind: 'none' });
    }
    expect(companyFilter([])).toEqual({ kind: 'none' });
  });
});
