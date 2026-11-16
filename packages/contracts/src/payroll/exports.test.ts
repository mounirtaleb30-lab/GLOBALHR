import { describe, expect, it } from 'vitest';
import { createBankAccountSchema, ibanValid, normalizeAccount } from './exports.js';

describe('coordonnées bancaires', () => {
  it('contrôle l’IBAN : clé mod 97 et longueur du pays', () => {
    expect(ibanValid('MA64011519000001205000534921')).toBe(true);
    expect(ibanValid('FR7630006000011234567890189')).toBe(true);
    // Clé fausse, longueur du pays fausse, forme invalide
    expect(ibanValid('MA64011519000001205000534920')).toBe(false);
    expect(ibanValid('MA6401151900000120500053492')).toBe(false);
    expect(ibanValid('64MA011519000001205000534921')).toBe(false);
    expect(normalizeAccount('ma64 0115-1900 0001 2050 0053 4921')).toBe(
      'MA64011519000001205000534921',
    );
  });

  it('normalise la saisie et refuse un BIC ou un numéro invalide', () => {
    const ok = createBankAccountSchema.parse({
      scheme: 'IBAN',
      identifier: 'ma64 0115 1900 0001 2050 0053 4921',
      bic: 'bcmamamc',
      holderName: ' Yasmine ',
    });
    expect(ok).toMatchObject({
      identifier: 'MA64011519000001205000534921',
      bic: 'BCMAMAMC',
      holderName: 'Yasmine',
    });
    const bad = (input: object) =>
      createBankAccountSchema.safeParse({ scheme: 'IBAN', holderName: 'X', ...input }).success;
    expect(bad({ identifier: 'MA64011519000001205000534920' })).toBe(false);
    expect(bad({ identifier: 'MA64011519000001205000534921', bic: 'BCMA' })).toBe(false);
    expect(
      createBankAccountSchema.safeParse({ scheme: 'OTHER', identifier: '12-34', holderName: 'X' })
        .success,
    ).toBe(true);
  });
});
