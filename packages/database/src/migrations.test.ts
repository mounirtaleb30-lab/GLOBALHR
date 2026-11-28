import { describe, expect, it } from 'vitest';
import { compareMigrations, listExpectedMigrations } from './migrations.js';

describe('listExpectedMigrations', () => {
  it('liste les migrations versionnées dans l’ordre chronologique', () => {
    const names = listExpectedMigrations();
    expect(names.length).toBeGreaterThanOrEqual(3);
    expect(names[0]).toMatch(/_init$/);
    expect([...names].sort()).toEqual(names);
  });
});

describe('compareMigrations', () => {
  const expected = ['20260101000000_a', '20260102000000_b'];

  it('signale un schéma à jour', () => {
    expect(
      compareMigrations({ latestMigration: '20260102000000_b', appliedCount: 2 }, expected),
    ).toEqual({
      upToDate: true,
      expectedLatest: '20260102000000_b',
      appliedLatest: '20260102000000_b',
      pending: 0,
      ahead: 0,
    });
  });

  it('reconnaît une base en avance sur le code (migrée avant le déploiement)', () => {
    const status = compareMigrations(
      { latestMigration: '20260103000000_c', appliedCount: 3 },
      expected,
    );
    expect(status).toMatchObject({ upToDate: false, pending: 0, ahead: 1 });
  });

  it('compte les migrations en attente', () => {
    const status = compareMigrations(
      { latestMigration: '20260101000000_a', appliedCount: 1 },
      expected,
    );
    expect(status.upToDate).toBe(false);
    expect(status.pending).toBe(1);
  });

  it('gère une base vierge', () => {
    expect(compareMigrations({ latestMigration: null, appliedCount: 0 }, expected).pending).toBe(2);
  });
});
