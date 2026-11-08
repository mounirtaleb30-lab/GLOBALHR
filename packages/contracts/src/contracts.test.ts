import { describe, expect, it } from 'vitest';
import {
  ErrorCode,
  PAGINATION_MAX_LIMIT,
  isRtl,
  labelsSchema,
  pageQuerySchema,
  problemDetailsSchema,
} from './index.js';

describe('pageQuerySchema', () => {
  it('applique la limite par défaut', () => {
    expect(pageQuerySchema.parse({})).toEqual({ limit: 25 });
  });

  it('convertit la limite reçue en query string', () => {
    expect(pageQuerySchema.parse({ limit: '50' }).limit).toBe(50);
  });

  it(`refuse une limite supérieure à ${PAGINATION_MAX_LIMIT}`, () => {
    expect(pageQuerySchema.safeParse({ limit: '1000' }).success).toBe(false);
  });
});

describe('problemDetailsSchema', () => {
  it('valide une erreur conforme RFC 9457', () => {
    const problem = {
      type: 'https://errors.global-hr.local/not-found',
      title: 'Not Found',
      status: 404,
      code: ErrorCode.NOT_FOUND,
      requestId: 'req-1',
    };
    expect(problemDetailsSchema.parse(problem)).toEqual(problem);
  });

  it('refuse un code inconnu', () => {
    expect(
      problemDetailsSchema.safeParse({ type: 'x', title: 'x', status: 500, code: 'OOPS' }).success,
    ).toBe(false);
  });
});

describe('labelsSchema', () => {
  it('exige le libellé français et accepte les autres langues', () => {
    expect(labelsSchema.safeParse({ fr: 'Direction', ar: 'مديرية' }).success).toBe(true);
    expect(labelsSchema.safeParse({ en: 'Division' }).success).toBe(false);
  });
});

describe('isRtl', () => {
  it("identifie l'arabe comme langue de droite à gauche", () => {
    expect(isRtl('ar')).toBe(true);
    expect(isRtl('fr')).toBe(false);
  });
});
