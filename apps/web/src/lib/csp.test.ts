import { describe, expect, it } from 'vitest';
import { buildCsp, newNonce } from './csp';

const directive = (csp: string, name: string) =>
  csp.split('; ').find((d) => d.startsWith(`${name} `));

describe('CSP', () => {
  it('n’autorise que les scripts portant le nonce de la requête (aucun inline arbitraire)', () => {
    const csp = buildCsp('abc123', false);
    expect(directive(csp, 'script-src')).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(directive(csp, 'script-src')).not.toContain('unsafe-inline');
    expect(directive(csp, 'script-src')).not.toContain('unsafe-eval');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });

  it('ne tolère eval qu’en développement', () => {
    expect(directive(buildCsp('n', true), 'script-src')).toContain("'unsafe-eval'");
  });

  it('génère un nonce différent à chaque requête', () => {
    const a = newNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(newNonce()).not.toBe(a);
  });
});
