import {
  PAYROLL_AGGREGATES,
  PAYROLL_CALCULATION_CODES,
  PAYROLL_COMPONENT_KINDS,
  PAYROLL_HOST_INPUTS,
  PAYROLL_ISSUE_CODES,
} from '@ghr/contracts';
import {
  AGGREGATES,
  CALCULATION_ERROR_CODES,
  COMPONENT_KINDS,
  DEFINITION_ISSUE_CODES,
  HOST_INPUTS,
  MOROCCO_PACK,
} from '@ghr/payroll-engine';
import { describe, expect, it } from 'vitest';
import {
  PreparedPayrollCache,
  completedYears,
  contentIssues,
  monthBounds,
  emptyContent,
  packContent,
} from './payroll-definition.js';

describe('contrat ↔ moteur de paie', () => {
  it('les listes partagées avec le navigateur reprennent celles du moteur', () => {
    expect([...PAYROLL_COMPONENT_KINDS]).toEqual([...COMPONENT_KINDS]);
    expect([...PAYROLL_AGGREGATES]).toEqual([...AGGREGATES]);
    expect([...PAYROLL_HOST_INPUTS]).toEqual(Object.keys(HOST_INPUTS));
    expect(PAYROLL_ISSUE_CODES).toEqual(expect.arrayContaining([...DEFINITION_ISSUE_CODES]));
    expect(PAYROLL_CALCULATION_CODES).toEqual(expect.arrayContaining([...CALCULATION_ERROR_CODES]));
  });

  it('le socle vide d’un jeu de règles client est publiable et déclare les données du dossier', () => {
    const content = emptyContent();
    expect(contentIssues(content)).toEqual([]);
    expect(
      content.inputs
        .filter((i) => i.source === 'EMPLOYEE')
        .map((i) => i.code)
        .sort(),
    ).toEqual([...PAYROLL_HOST_INPUTS].sort());
  });

  it('le pack Maroc passe le schéma de contenu et le contrôle complet', () => {
    expect(contentIssues(packContent(MOROCCO_PACK))).toEqual([]);
  });

  it('refuse une entrée « dossier » que la plateforme ne sait pas fournir', () => {
    const content = packContent(MOROCCO_PACK);
    content.inputs.push({
      code: 'BIRTH_YEAR',
      type: 'number',
      source: 'EMPLOYEE',
      label: { fr: 'x', en: 'x', ar: 'x' },
    });
    expect(contentIssues(content)).toEqual([
      expect.objectContaining({ code: 'UNKNOWN_HOST_INPUT', path: 'inputs.BIRTH_YEAR' }),
    ]);
  });

  it('cache des définitions compilées : même révision réutilisée, taille bornée', () => {
    const cache = new PreparedPayrollCache(2);
    const content = packContent(MOROCCO_PACK);
    const a = cache.get('v1', 1, content);
    expect(cache.get('v1', 1, content)).toBe(a);
    expect(cache.get('v1', 2, content)).not.toBe(a);
    cache.get('v2', 1, content);
    expect(cache.get('v1', 1, content)).not.toBe(a);
  });
});

describe('dates de paie', () => {
  it('années révolues (anniversaire du 29 février : 28 février)', () => {
    expect(completedYears('2019-06-15', '2025-06-14')).toBe(5);
    expect(completedYears('2019-06-15', '2025-06-15')).toBe(6);
    expect(completedYears('2020-02-29', '2025-02-28')).toBe(5);
    expect(completedYears('2025-03-01', '2025-01-31')).toBe(0);
  });

  it('bornes d’un mois', () => {
    expect(monthBounds('2024-02')).toEqual({ start: '2024-02-01', end: '2024-02-29' });
    expect(monthBounds('2025-12')).toEqual({ start: '2025-12-01', end: '2025-12-31' });
  });
});
