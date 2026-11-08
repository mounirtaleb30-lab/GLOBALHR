import { z } from 'zod';
import { labelsSchema } from '../i18n.js';

export * from './menu.js';

// ---------------------------------------------------------------------------
// Objets porteurs de champs personnalisés (catalogue FERMÉ ; collaborateurs : Phase 6)
// ---------------------------------------------------------------------------
export const CUSTOM_FIELD_ENTITIES = {
  USER: { labels: { fr: 'Utilisateur', en: 'User', ar: 'مستخدم' } },
  EMPLOYEE: { labels: { fr: 'Collaborateur', en: 'Employee', ar: 'موظف' } },
} as const;
export type CustomFieldEntity = keyof typeof CUSTOM_FIELD_ENTITIES;
export const CUSTOM_FIELD_ENTITY_TYPES = Object.keys(CUSTOM_FIELD_ENTITIES) as CustomFieldEntity[];

export const CUSTOM_FIELD_TYPES = [
  'TEXT',
  'NUMBER',
  'DATE',
  'BOOLEAN',
  'SELECT',
  'MULTI_SELECT',
  'COMPUTED',
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

/**
 * Sensibilités proposées. C2 : valeur retirée des réponses sans `read_sensitive` (ADR-053).
 * C3 exigerait le chiffrement de valeurs libres : non proposé.
 */
export const AVAILABLE_SENSITIVITIES = ['C0', 'C1', 'C2'] as const;

const fieldKey = z.string().regex(/^[a-z][a-z0-9_]{1,49}$/);
const choice = z.strictObject({
  value: z.string().regex(/^[A-Za-z0-9_-]{1,50}$/),
  labels: labelsSchema,
});

/** Paramètres propres à chaque type (aucune expression régulière libre : pas de ReDoS) */
export const customFieldOptionsSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('TEXT'),
    maxLength: z.number().int().min(1).max(2000).default(200),
  }),
  z.strictObject({
    type: z.literal('NUMBER'),
    min: z.number().finite().nullable().default(null),
    max: z.number().finite().nullable().default(null),
    decimals: z.number().int().min(0).max(6).default(0),
  }),
  z.strictObject({ type: z.literal('DATE') }),
  z.strictObject({ type: z.literal('BOOLEAN') }),
  z.strictObject({ type: z.literal('SELECT'), choices: z.array(choice).min(1).max(100) }),
  z.strictObject({ type: z.literal('MULTI_SELECT'), choices: z.array(choice).min(1).max(100) }),
  z.strictObject({
    type: z.literal('COMPUTED'),
    /** Expression du moteur d'expressions ; ne référence que des champs simples */
    expression: z.string().min(1).max(2000),
    resultType: z.enum(['number', 'string', 'boolean', 'date']),
  }),
]);
export type CustomFieldOptions = z.infer<typeof customFieldOptionsSchema>;

export const customFieldSchema = z.object({
  id: z.uuid(),
  entityType: z.string(),
  key: z.string(),
  labels: z.record(z.string(), z.string()),
  fieldType: z.enum(CUSTOM_FIELD_TYPES),
  options: z.record(z.string(), z.unknown()),
  sensitivity: z.enum(['C0', 'C1', 'C2', 'C3']),
  isRequired: z.boolean(),
  isActive: z.boolean(),
  position: z.number().int(),
});
export type CustomFieldDto = z.infer<typeof customFieldSchema>;

export const createCustomFieldSchema = z
  .strictObject({
    entityType: z.enum(CUSTOM_FIELD_ENTITY_TYPES as [CustomFieldEntity, ...CustomFieldEntity[]]),
    key: fieldKey,
    labels: labelsSchema,
    options: customFieldOptionsSchema,
    sensitivity: z.enum(AVAILABLE_SENSITIVITIES).default('C1'),
    isRequired: z.boolean().default(false),
  })
  // C2 n'a de sens que là où une permission « données confidentielles » existe
  .refine((v) => v.sensitivity !== 'C2' || v.entityType === 'EMPLOYEE', {
    message: 'La sensibilité C2 est réservée aux champs du dossier collaborateur',
    path: ['sensitivity'],
  })
  .refine((v) => !(v.options.type === 'COMPUTED' && v.isRequired), {
    message: 'Un champ calculé ne peut pas être obligatoire',
    path: ['isRequired'],
  })
  .refine(
    (v) =>
      !(
        v.options.type === 'NUMBER' &&
        v.options.min !== null &&
        v.options.max !== null &&
        v.options.min > v.options.max
      ),
    {
      message: 'Le minimum dépasse le maximum',
      path: ['options'],
    },
  );
export type CreateCustomField = z.infer<typeof createCustomFieldSchema>;

/** Le type et la clé sont immuables ; les options restent du même type */
export const updateCustomFieldSchema = z
  .strictObject({
    labels: labelsSchema.optional(),
    options: customFieldOptionsSchema.optional(),
    sensitivity: z.enum(AVAILABLE_SENSITIVITIES).optional(),
    isRequired: z.boolean().optional(),
    isActive: z.boolean().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

/** Valeur stockée d'un champ : texte (dont dates ISO), nombre, booléen, liste de choix */
export type CustomValue = string | number | boolean | string[] | null;

/** Type des variables d'un champ pour le moteur d'expressions (calculs, conditions) */
export function expressionTypeOf(
  field: Pick<CustomFieldDto, 'fieldType'>,
): 'number' | 'string' | 'boolean' | 'date' | null {
  switch (field.fieldType) {
    case 'NUMBER':
      return 'number';
    case 'TEXT':
    case 'SELECT':
      return 'string';
    case 'BOOLEAN':
      return 'boolean';
    case 'DATE':
      return 'date';
    default:
      return null; // listes multiples et champs calculés : non référençables
  }
}

/**
 * Schéma de validation des valeurs saisies, construit à partir des définitions actives.
 * PARTAGÉ : la même règle valide le formulaire web et la requête côté serveur.
 * Les champs calculés ne sont jamais saisis ; toute clé inconnue est refusée.
 */
export function buildAttributesSchema(fields: readonly CustomFieldDto[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of fields) {
    if (!field.isActive || field.fieldType === 'COMPUTED') continue;
    const options = customFieldOptionsSchema.parse({ type: field.fieldType, ...field.options });
    let schema: z.ZodType;
    switch (options.type) {
      case 'TEXT':
        schema = z.string().trim().min(1).max(options.maxLength);
        break;
      case 'NUMBER': {
        let n = z.number().finite();
        if (options.min !== null) n = n.min(options.min);
        if (options.max !== null) n = n.max(options.max);
        const decimals = options.decimals;
        schema = n.refine((v) => Number.isInteger(Number((v * 10 ** decimals).toFixed(6))), {
          message: `${decimals} décimale(s) au plus`,
        });
        break;
      }
      case 'DATE':
        schema = z.iso.date();
        break;
      case 'BOOLEAN':
        schema = z.boolean();
        break;
      case 'SELECT':
        schema = z.enum(options.choices.map((c) => c.value) as [string, ...string[]]);
        break;
      case 'MULTI_SELECT':
        schema = z
          .array(z.enum(options.choices.map((c) => c.value) as [string, ...string[]]))
          .refine((values) => new Set(values).size === values.length, {
            message: 'Valeur en double',
          });
        break;
      default:
        continue;
    }
    shape[field.key] = field.isRequired ? schema : schema.nullable().optional();
  }
  return z.strictObject(shape);
}

// ---------------------------------------------------------------------------
// Formulaire de la fiche (mise en page versionnée)
// ---------------------------------------------------------------------------
export const formLayoutSchema = z.strictObject({
  sections: z
    .array(
      z.strictObject({
        key: fieldKey,
        labels: labelsSchema,
        fields: z.array(fieldKey).max(100),
        /** Condition d'affichage (moteur d'expressions) sur les valeurs des champs simples */
        visibleWhen: z.string().max(2000).optional(),
      }),
    )
    .max(20),
});
export type FormLayout = z.infer<typeof formLayoutSchema>;

export const formIssueSchema = z.object({
  code: z.string(),
  sectionKey: z.string().optional(),
  detail: z.string().optional(),
});

export const customFormSchema = z.object({
  entityType: z.string(),
  /** Mise en page du brouillon, sinon de la version publiée, sinon proposition par défaut */
  layout: formLayoutSchema,
  /** Champs actifs disponibles pour la mise en page (le concepteur n'exige pas de gérer les champs) */
  fields: z.array(customFieldSchema),
  editable: z.boolean(),
  publishedVersion: z.number().int().nullable(),
  versions: z.array(
    z.object({
      versionNumber: z.number().int(),
      status: z.enum(['DRAFT', 'PUBLISHED', 'RETIRED']),
      publishedAt: z.iso.datetime().nullable(),
    }),
  ),
  issues: z.array(formIssueSchema),
});
export type CustomFormDto = z.infer<typeof customFormSchema>;

/** Données de la fiche d'un objet : définitions actives, mise en page publiée, valeurs */
export const entityAttributesSchema = z.object({
  fields: z.array(customFieldSchema),
  layout: formLayoutSchema.nullable(),
  values: z.record(z.string(), z.unknown()),
  /** Valeurs des champs calculés (nulles si une donnée manque ou si le calcul échoue) */
  computed: z.record(z.string(), z.unknown()),
});
export type EntityAttributes = z.infer<typeof entityAttributesSchema>;
