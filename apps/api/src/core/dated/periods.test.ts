import { describe, expect, it } from 'vitest';
import {
  type UnitVersion,
  ancestorsAt,
  coversRange,
  createsCycle,
  mergePeriods,
  planChange,
  planClose,
  unitStatus,
} from './periods.js';

const v = (unitId: string, parentId: string | null, from: string, to: string | null = null) =>
  ({ unitId, parentId, from, to }) satisfies UnitVersion;

describe('périodes', () => {
  it('fusionne les périodes contiguës et contrôle la couverture sans interruption', () => {
    const periods = [
      { from: '2026-01-01', to: '2026-03-01' },
      { from: '2026-03-01', to: '2026-06-01' },
      { from: '2026-09-01', to: null },
    ];
    expect(mergePeriods(periods)).toEqual([
      { from: '2026-01-01', to: '2026-06-01' },
      { from: '2026-09-01', to: null },
    ]);
    expect(coversRange(periods, { from: '2026-02-01', to: '2026-05-01' })).toBe(true);
    expect(coversRange(periods, { from: '2026-02-01', to: '2026-07-01' })).toBe(false); // trou
    expect(coversRange(periods, { from: '2026-02-01', to: null })).toBe(false);
    expect(coversRange(periods, { from: '2026-10-01', to: null })).toBe(true);
    expect(coversRange(periods, { from: '2025-12-31', to: '2026-02-01' })).toBe(false);
  });
});

describe('cycles à date', () => {
  // A → B → C aujourd'hui ; à partir du 01/07, C est rattachée directement à A
  const versions = [
    v('A', null, '2026-01-01'),
    v('B', 'A', '2026-01-01'),
    v('C', 'B', '2026-01-01', '2026-07-01'),
    v('C', 'A', '2026-07-01'),
  ];

  it('calcule les ancêtres à une date donnée', () => {
    expect(ancestorsAt(versions, 'C', '2026-03-01')).toEqual(['B', 'A']);
    expect(ancestorsAt(versions, 'C', '2026-08-01')).toEqual(['A']);
  });

  it('refuse de rattacher une unité sous l’un de ses descendants', () => {
    expect(createsCycle(versions, 'A', 'C', { from: '2026-03-01', to: null })).toBe(true);
    expect(createsCycle(versions, 'B', 'C', { from: '2026-03-01', to: null })).toBe(true);
    expect(createsCycle(versions, 'B', 'B', { from: '2026-03-01', to: null })).toBe(true);
  });

  it('détecte un cycle qui n’apparaît qu’à une date ultérieure de la période', () => {
    // B sous C à partir du 01/08 : C est alors sous A, pas de cycle…
    expect(createsCycle(versions, 'B', 'C', { from: '2026-08-01', to: null })).toBe(false);
    // …mais si C revenait sous B au 01/10, B sous C dès le 01/08 deviendrait cyclique
    const later = [
      ...versions.slice(0, 3),
      v('C', 'A', '2026-07-01', '2026-10-01'),
      v('C', 'B', '2026-10-01'),
    ];
    expect(createsCycle(later, 'B', 'C', { from: '2026-08-01', to: null })).toBe(true);
    // limité à une période qui s'arrête avant : accepté
    expect(createsCycle(later, 'B', 'C', { from: '2026-08-01', to: '2026-10-01' })).toBe(false);
  });
});

describe('plans de changement et de fermeture', () => {
  const unit = [
    { id: 'v1', from: '2026-01-01', to: '2026-06-01' },
    { id: 'v2', from: '2026-06-01', to: null },
  ];

  it('scinde la version en vigueur, ou la corrige à sa date de début', () => {
    expect(planChange(unit, '2026-03-15')).toEqual({
      kind: 'split',
      versionId: 'v1',
      period: { from: '2026-03-15', to: '2026-06-01' },
    });
    expect(planChange(unit, '2026-06-01')).toEqual({
      kind: 'update',
      versionId: 'v2',
      period: { from: '2026-06-01', to: null },
    });
    expect(planChange(unit, '2025-12-31')).toBe('BEFORE_CREATION');
    expect(planChange([{ id: 'v1', from: '2026-01-01', to: '2026-02-01' }], '2026-03-01')).toBe(
      'UNIT_INACTIVE',
    );
  });

  it('ferme sans changement planifié après la date', () => {
    expect(planClose(unit, '2026-03-01')).toBe('PLANNED_CHANGES');
    expect(planClose(unit, '2026-09-01')).toEqual({ kind: 'truncate', versionId: 'v2' });
    expect(planClose(unit, '2026-06-01')).toEqual({ kind: 'delete', versionId: 'v2' });
    expect(planClose(unit, '2026-01-01')).toBe('BEFORE_CREATION');
  });

  it('indique la situation du jour', () => {
    expect(unitStatus(unit, '2026-07-01')).toBe('ACTIVE');
    expect(unitStatus(unit, '2025-07-01')).toBe('PLANNED');
    expect(unitStatus([{ from: '2026-01-01', to: '2026-02-01' }], '2026-07-01')).toBe('CLOSED');
  });
});
