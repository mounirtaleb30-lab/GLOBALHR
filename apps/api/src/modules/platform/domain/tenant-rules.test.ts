import { describe, expect, it } from 'vitest';
import { moduleToggleBlockers, nextTenantStatus, resolveInitialModules } from './tenant-rules.js';

const catalog = [
  { code: 'core', dependsOn: [], isCore: true },
  { code: 'iam', dependsOn: ['core'], isCore: true },
  { code: 'employee', dependsOn: ['iam'], isCore: true },
  { code: 'workflow', dependsOn: ['iam'], isCore: true },
  { code: 'leave', dependsOn: ['employee', 'workflow'], isCore: false },
  { code: 'time', dependsOn: ['leave'], isCore: false },
  { code: 'payroll', dependsOn: ['leave', 'contract'], isCore: false },
  { code: 'contract', dependsOn: ['employee', 'workflow'], isCore: false },
];

describe('nextTenantStatus', () => {
  it.each([
    ['ACTIVE', 'suspend', 'SUSPENDED'],
    ['SUSPENDED', 'reactivate', 'ACTIVE'],
    ['ACTIVE', 'archive', 'ARCHIVED'],
    ['SUSPENDED', 'archive', 'ARCHIVED'],
  ] as const)('%s + %s → %s', (from, action, to) => {
    expect(nextTenantStatus(from, action)).toBe(to);
  });

  it.each([
    ['ARCHIVED', 'reactivate'],
    ['ARCHIVED', 'suspend'],
    ['ACTIVE', 'reactivate'],
    ['SUSPENDED', 'suspend'],
  ] as const)('refuse %s + %s', (from, action) => {
    expect(nextTenantStatus(from, action)).toBeNull();
  });
});

describe('resolveInitialModules', () => {
  it('active toujours les modules socle', () => {
    expect(resolveInitialModules(catalog, []).modules).toEqual([
      'core',
      'employee',
      'iam',
      'workflow',
    ]);
  });

  it('signale les dépendances manquantes au lieu de les activer en silence', () => {
    const r = resolveInitialModules(catalog, ['payroll', 'leave']);
    expect(r.missingDependencies).toEqual(['contract']);
  });

  it('signale les modules inconnus', () => {
    expect(resolveInitialModules(catalog, ['crm']).unknown).toEqual(['crm']);
  });
});

describe('moduleToggleBlockers', () => {
  const enabled = new Set(['core', 'iam', 'employee', 'workflow', 'leave', 'time']);

  it('autorise l’activation quand les dépendances sont présentes', () => {
    expect(moduleToggleBlockers(catalog, enabled, 'contract', true)).toBeNull();
  });

  it('bloque l’activation sans dépendances', () => {
    expect(moduleToggleBlockers(catalog, enabled, 'payroll', true)).toEqual({
      reason: 'missing_dependencies',
      modules: ['contract'],
    });
  });

  it('bloque la désactivation d’un module dont dépend un module actif', () => {
    expect(moduleToggleBlockers(catalog, enabled, 'leave', false)).toEqual({
      reason: 'required_by',
      modules: ['time'],
    });
  });

  it('interdit de désactiver un module socle', () => {
    expect(moduleToggleBlockers(catalog, enabled, 'iam', false)?.reason).toBe('core');
  });
});
