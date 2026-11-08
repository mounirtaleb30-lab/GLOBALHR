import { describe, expect, it } from 'vitest';
import {
  type CustomFieldDto,
  buildAttributesSchema,
  createCustomFieldSchema,
  expressionTypeOf,
} from './index.js';

let n = 0;
const field = (
  key: string,
  fieldType: CustomFieldDto['fieldType'],
  options: Record<string, unknown> = {},
  extra: Partial<CustomFieldDto> = {},
): CustomFieldDto => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  entityType: 'USER',
  key,
  labels: { fr: key },
  fieldType,
  options,
  sensitivity: 'C1',
  isRequired: false,
  isActive: true,
  position: n,
  ...extra,
});

const choices = [
  { value: 'A', labels: { fr: 'A' } },
  { value: 'B', labels: { fr: 'B' } },
];

describe('buildAttributesSchema (règle partagée web / serveur)', () => {
  const fields = [
    field('nom', 'TEXT', { maxLength: 5 }),
    field('age', 'NUMBER', { min: 0, max: 99, decimals: 1 }),
    field('debut', 'DATE'),
    field('cadre', 'BOOLEAN'),
    field('niveau', 'SELECT', { choices }),
    field('langues', 'MULTI_SELECT', { choices }),
    field('calc', 'COMPUTED', { expression: 'age * 2', resultType: 'number' }),
    field('ancien', 'TEXT', {}, { isActive: false }),
    field('requis', 'TEXT', {}, { isRequired: true }),
  ];
  const schema = buildAttributesSchema(fields);

  it('accepte des valeurs conformes et les champs facultatifs nuls', () => {
    expect(
      schema.safeParse({
        nom: 'Ali',
        age: 12.5,
        debut: '2026-01-31',
        cadre: true,
        niveau: 'A',
        langues: ['A', 'B'],
        requis: 'x',
      }).success,
    ).toBe(true);
    expect(schema.safeParse({ requis: 'x', nom: null, age: null }).success).toBe(true);
  });

  it('refuse les valeurs hors limites, mal typées ou hors liste', () => {
    for (const bad of [
      { nom: 'trop long' },
      { age: 100 },
      { age: 1.25 },
      { debut: '31/01/2026' },
      { cadre: 'oui' },
      { niveau: 'C' },
      { langues: ['A', 'A'] },
      { nom: '   ' },
    ]) {
      expect(schema.safeParse({ requis: 'x', ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('exige les champs obligatoires et refuse les champs calculés, archivés ou inconnus', () => {
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ requis: null }).success).toBe(false);
    for (const key of ['calc', 'ancien', 'inconnu']) {
      expect(schema.safeParse({ requis: 'x', [key]: 'v' }).success, key).toBe(false);
    }
  });

  it('associe à chaque type sa variable d’expression (multiples et calculés exclus)', () => {
    expect(fields.map(expressionTypeOf)).toEqual([
      'string',
      'number',
      'date',
      'boolean',
      'string',
      null,
      null,
      'string',
      'string',
    ]);
  });
});

describe('createCustomFieldSchema', () => {
  const base = { entityType: 'USER', key: 'champ', labels: { fr: 'Champ' } };
  it('refuse un champ calculé obligatoire et un minimum supérieur au maximum', () => {
    expect(
      createCustomFieldSchema.safeParse({
        ...base,
        isRequired: true,
        options: { type: 'COMPUTED', expression: '1', resultType: 'number' },
      }).success,
    ).toBe(false);
    expect(
      createCustomFieldSchema.safeParse({ ...base, options: { type: 'NUMBER', min: 5, max: 1 } })
        .success,
    ).toBe(false);
  });
  it('refuse les clés invalides et les sensibilités non proposées', () => {
    expect(
      createCustomFieldSchema.safeParse({ ...base, key: 'Champ', options: { type: 'DATE' } })
        .success,
    ).toBe(false);
    expect(
      createCustomFieldSchema.safeParse({ ...base, sensitivity: 'C3', options: { type: 'DATE' } })
        .success,
    ).toBe(false);
    expect(createCustomFieldSchema.parse({ ...base, options: { type: 'TEXT' } })).toMatchObject({
      sensitivity: 'C1',
      isRequired: false,
      options: { type: 'TEXT', maxLength: 200 },
    });
  });
});
