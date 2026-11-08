import type { CustomFieldDto } from '@ghr/contracts';
import { describe, expect, it } from 'vitest';
import { effectiveLayout, visibleSections } from './attributes-form';

const field = (key: string, fieldType: CustomFieldDto['fieldType']): CustomFieldDto => ({
  id: '00000000-0000-4000-8000-000000000001',
  entityType: 'USER',
  key,
  labels: { fr: key },
  fieldType,
  options: {},
  sensitivity: 'C1',
  isRequired: false,
  isActive: true,
  position: 0,
});
const fields = [field('cadre', 'BOOLEAN'), field('anciennete', 'NUMBER')];
const layout = {
  sections: [
    { key: 'main', labels: { fr: 'Général' }, fields: ['cadre', 'anciennete'] },
    {
      key: 'cadres',
      labels: { fr: 'Cadres' },
      fields: [],
      visibleWhen: 'cadre == true && anciennete > 2',
    },
    { key: 'casse', labels: { fr: 'Invalide' }, fields: [], visibleWhen: 'inconnu == 1' },
  ],
};

describe('sections conditionnelles (même moteur que le serveur)', () => {
  const keys = (values: Record<string, unknown>) =>
    visibleSections(layout, fields, values).map((s) => s.key);

  it('affiche une section seulement si sa condition est vraie', () => {
    expect(keys({ cadre: true, anciennete: 3 })).toEqual(['main', 'cadres']);
    expect(keys({ cadre: true, anciennete: 1 })).toEqual(['main']);
  });

  it('masque la section si une valeur manque ou si la condition est invalide (échec fermé)', () => {
    expect(keys({})).toEqual(['main']);
    expect(keys({ cadre: null, anciennete: 5 })).toEqual(['main']);
  });

  it('propose une section unique avec tous les champs sans formulaire publié', () => {
    expect(effectiveLayout(fields, null, 'Infos')).toEqual({
      sections: [{ key: 'main', labels: { fr: 'Infos' }, fields: ['cadre', 'anciennete'] }],
    });
  });
});
