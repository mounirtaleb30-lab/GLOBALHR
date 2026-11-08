import { describe, expect, it } from 'vitest';
import { RequestContext } from './request-context.js';
import { resolveRequestId } from './request-context.middleware.js';

describe('resolveRequestId', () => {
  it('conserve un identifiant amont sûr', () => {
    expect(resolveRequestId('proxy-req_1234.abc')).toBe('proxy-req_1234.abc');
  });

  it.each([
    ['absent', undefined],
    ['trop court', 'abc'],
    ['injection de log', 'abc12345\n{"level":"fatal"}'],
    ['tableau', ['a', 'b']],
  ])('génère un UUID v7 si l’identifiant est %s', (_label, value) => {
    expect(resolveRequestId(value)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe('RequestContext', () => {
  it('isole le contexte de requêtes concurrentes', async () => {
    const seen = await Promise.all(
      ['r1-abcdefgh', 'r2-abcdefgh'].map((requestId) =>
        RequestContext.run({ requestId }, async () => {
          await new Promise((r) => setTimeout(r, 5));
          return RequestContext.get()?.requestId;
        }),
      ),
    );
    expect(seen).toEqual(['r1-abcdefgh', 'r2-abcdefgh']);
    expect(RequestContext.get()).toBeUndefined();
  });

  it('refuse de compléter un contexte inexistant', () => {
    expect(() => RequestContext.assign({ tenantId: 'x' })).toThrow();
  });
});
