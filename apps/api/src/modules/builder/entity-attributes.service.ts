import {
  type CustomFieldDto,
  type CustomFieldEntity,
  type EntityAttributes,
  type FormLayout,
  buildAttributesSchema,
  expressionTypeOf,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { type VariableSchema, compile, evaluate, toPlain } from '@ghr/expression-engine';
import { Injectable } from '@nestjs/common';
import { ValidationFailedError } from '../../core/errors/domain-error.js';

type FieldRow = Prisma.CustomFieldGetPayload<object>;

export const toFieldDto = (f: FieldRow): CustomFieldDto => ({
  id: f.id,
  entityType: f.entityType,
  key: f.key,
  labels: f.labels as Record<string, string>,
  fieldType: f.fieldType,
  options: f.options as Record<string, unknown>,
  sensitivity: f.sensitivity,
  isRequired: f.isRequired,
  isActive: f.isActive,
  position: f.position,
});

/** Variables utilisables dans les calculs et conditions : champs simples ACTIFS */
export function variableSchemaOf(fields: readonly CustomFieldDto[]): VariableSchema {
  const schema: Record<string, 'number' | 'string' | 'boolean' | 'date'> = {};
  for (const f of fields) {
    const type = expressionTypeOf(f);
    if (f.isActive && type) schema[f.key] = type;
  }
  return schema;
}

/**
 * Runtime des champs personnalisés (docs/03 §8.4) : lecture (valeurs + champs calculés +
 * mise en page publiée) et validation à l'écriture avec le schéma PARTAGÉ avec le web.
 */
@Injectable()
export class EntityAttributesService {
  async activeFields(
    tx: TenantTransaction,
    entityType: CustomFieldEntity,
  ): Promise<CustomFieldDto[]> {
    const rows = await tx.customField.findMany({
      where: { entityType, isActive: true },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toFieldDto);
  }

  async publishedLayout(
    tx: TenantTransaction,
    entityType: CustomFieldEntity,
  ): Promise<FormLayout | null> {
    const version = await tx.customFormVersion.findFirst({
      where: { status: 'PUBLISHED', form: { entityType } },
      orderBy: { versionNumber: 'desc' },
      select: { layout: true },
    });
    return version ? (version.layout as unknown as FormLayout) : null;
  }

  /** Calculs : une donnée manquante ou un calcul en erreur donne une valeur vide */
  computedValues(
    fields: readonly CustomFieldDto[],
    values: Record<string, unknown>,
  ): Record<string, unknown> {
    const schema = variableSchemaOf(fields);
    const computed: Record<string, unknown> = {};
    for (const field of fields) {
      if (field.fieldType !== 'COMPUTED') continue;
      try {
        const rule = compile(String(field.options['expression'] ?? ''), schema);
        computed[field.key] = toPlain(evaluate(rule, schema, values).value);
      } catch {
        computed[field.key] = null;
      }
    }
    return computed;
  }

  /**
   * `hideSensitive` (ADR-053) : les champs C2 et leurs valeurs sont RETIRÉS, et les calculs
   * n'utilisent que les valeurs visibles (aucune fuite par un champ calculé).
   */
  async read(
    tx: TenantTransaction,
    entityType: CustomFieldEntity,
    stored: Prisma.JsonValue | null,
    options: { hideSensitive?: boolean } = {},
  ): Promise<EntityAttributes> {
    const all = await this.activeFields(tx, entityType);
    const fields = options.hideSensitive
      ? all.filter((f) => f.sensitivity === 'C0' || f.sensitivity === 'C1')
      : all;
    const values = (
      stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
    ) as Record<string, unknown>;
    const visible = Object.fromEntries(
      fields.filter((f) => f.fieldType !== 'COMPUTED').map((f) => [f.key, values[f.key] ?? null]),
    );
    return {
      fields,
      layout: await this.publishedLayout(tx, entityType),
      values: visible,
      computed: this.computedValues(fields, visible),
    };
  }

  /**
   * Valide les valeurs saisies (champs actifs) et les fusionne avec les valeurs des champs
   * archivés, conservées telles quelles. Renvoie l'objet à enregistrer.
   */
  async validate(
    tx: TenantTransaction,
    entityType: CustomFieldEntity,
    input: Record<string, unknown>,
    stored: Prisma.JsonValue | null,
    options: { allowSensitive?: boolean } = {},
  ): Promise<Prisma.InputJsonObject> {
    // Sans droit sur les données C2 : ces champs sont refusés en saisie (clé inconnue) et
    // leurs valeurs enregistrées conservées telles quelles
    const all = await this.activeFields(tx, entityType);
    const fields =
      options.allowSensitive === false
        ? all.filter((f) => f.sensitivity === 'C0' || f.sensitivity === 'C1')
        : all;
    const parsed = buildAttributesSchema(fields).safeParse(input);
    if (!parsed.success) {
      throw new ValidationFailedError(
        parsed.error.issues.map((i) => ({
          path: ['customAttributes', ...i.path.map(String)].join('.'),
          code: i.code,
          message: i.message,
        })),
      );
    }
    const active = new Set(fields.map((f) => f.key));
    const previous = (
      stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
    ) as Record<string, Prisma.InputJsonValue>;
    const kept = Object.fromEntries(Object.entries(previous).filter(([k]) => !active.has(k)));
    const cleaned = Object.fromEntries(
      Object.entries(parsed.data as Record<string, unknown>).filter(
        ([, v]) => v !== null && v !== undefined,
      ),
    ) as Record<string, Prisma.InputJsonValue>;
    return { ...kept, ...cleaned };
  }
}
