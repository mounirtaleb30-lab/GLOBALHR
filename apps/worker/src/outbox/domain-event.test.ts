import { describe, expect, it } from 'vitest';
import { retryDelayMs } from './domain-event.js';

describe('retryDelayMs', () => {
  it('double le délai à chaque tentative', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([1000, 2000, 4000, 8000]);
  });

  it('plafonne le délai à une heure', () => {
    expect(retryDelayMs(30)).toBe(3_600_000);
  });
});
