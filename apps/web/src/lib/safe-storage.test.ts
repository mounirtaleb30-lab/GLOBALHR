import { afterEach, describe, expect, it, vi } from 'vitest';
import { readStored, writeStored } from './safe-storage';

// ── Navigateur qui refuse la mémoire locale ──
function denyStorage() {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  });
}

describe('mémoire locale tolérante', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('lit et écrit normalement quand le stockage est disponible', () => {
    writeStored('ghr.test', 'atlas');
    expect(readStored('ghr.test')).toBe('atlas');
  });

  it('ne lève pas quand le navigateur refuse le stockage', () => {
    denyStorage();
    expect(readStored('ghr.test')).toBeNull();
    expect(() => writeStored('ghr.test', 'atlas')).not.toThrow();
  });
});
