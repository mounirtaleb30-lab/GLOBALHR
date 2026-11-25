import { describe, expect, it } from 'vitest';
import { niceScale } from './charts';

describe('tableau de bord — graduations', () => {
  it('pas ronds, bornes englobantes, entiers pour les effectifs', () => {
    expect(niceScale(0, 1, true)).toEqual({ min: 0, max: 1, ticks: [0, 1] });
    expect(niceScale(0, 37)).toEqual({ min: 0, max: 40, ticks: [0, 10, 20, 30, 40] });
    expect(niceScale(0, 4.3).ticks).toEqual([0, 2, 4, 6]);
    expect(niceScale(0, 0).ticks.length).toBeGreaterThan(1);
    expect(niceScale(-3, 8).min).toBeLessThanOrEqual(-3);
  });
});
