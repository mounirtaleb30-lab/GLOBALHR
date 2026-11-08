import {
  type CreateCustomField,
  type CustomFieldDto,
  type CustomFieldEntity,
  type CustomFormDto,
  ErrorCode,
  type FormLayout,
  type updateCustomFieldSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { ExpressionError, compile } from '@ghr/expression-engine';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  ConflictError,
  DomainError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../core/errors/domain-error.js';
import {
  EntityAttributesService,
  toFieldDto,
  variableSchemaOf,
} from './entity-attributes.service.js';

export const MAX_FIELDS_PER_ENTITY = 100;

export interface FormIssue {
  code:
    | 'UNKNOWN_FIELD'
    | 'DUPLICATE_FIELD'
    | 'DUPLICATE_SECTION'
    | 'INVALID_CONDITION'
    | 'MISSING_REQUIRED';
  sectionKey?: string;
  detail?: string;
}

/**
 * Anomalies d'une mise en page : champ inconnu ou archivé, champ placé deux fois, section en
 * double, condition invalide (moteur d'expressions), champ obligatoire absent du formulaire.
 */
export function formIssues(layout: FormLayout, fields: readonly CustomFieldDto[]): FormIssue[] {
  const issues: FormIssue[] = [];
  const active = new Map(fields.filter((f) => f.isActive).map((f) => [f.key, f]));
  const placed = new Set<string>();
  const sections = new Set<string>();
  const schema = variableSchemaOf(fields);
  for (const section of layout.sections) {
    if (sections.has(section.key))
      issues.push({ code: 'DUPLICATE_SECTION', sectionKey: section.key });
    sections.add(section.key);
    for (const key of section.fields) {
      if (!active.has(key))
        issues.push({ code: 'UNKNOWN_FIELD', sectionKey: section.key, detail: key });
      if (placed.has(key))
        issues.push({ code: 'DUPLICATE_FIELD', sectionKey: section.key, detail: key });
      placed.add(key);
    }
    if (section.visibleWhen?.trim()) {
      try {
        compile(section.visibleWhen, schema, { expect: 'boolean' });
      } catch (error) {
        issues.push({
          code: 'INVALID_CONDITION',
          sectionKey: section.key,
          detail: error instanceof ExpressionError ? error.code : 'invalid',
        });
      }
      // Un champ obligatoire dans une section conditionnelle pourrait devenir impossible à saisir
      for (const key of section.fields) {
        if (active.get(key)?.isRequired)
          issues.push({ code: 'MISSING_REQUIRED', sectionKey: section.key, detail: key });
      }
    }
  }
  for (const field of active.values()) {
    if (field.isRequired && !placed.has(field.key))
      issues.push({ code: 'MISSING_REQUIRED', detail: field.key });
  }
  return issues;
}

const invalidForm = (issues: FormIssue[]) =>
  new DomainError(
    ErrorCode.VALIDATION_FAILED,
    400,
    'The form contains errors.',
    issues.map((i) => ({ path: i.sectionKey ?? '', code: i.code, message: i.detail ?? i.code })),
  );

/** Paramétrage : champs personnalisés et formulaire de fiche (versionné, publié immuable) */
@Injectable()
export class BuilderService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly attributes: EntityAttributesService,
  ) {}

  // -------------------------------------------------------------------------
  // Champs
  // -------------------------------------------------------------------------
  async fields(entityType: CustomFieldEntity): Promise<CustomFieldDto[]> {
    return this.db.run(async (tx) =>
      (
        await tx.customField.findMany({
          where: { entityType },
          orderBy: [{ isActive: 'desc' }, { position: 'asc' }, { createdAt: 'asc' }],
        })
      ).map(toFieldDto),
    );
  }

  /** Un champ calculé ne référence que des champs simples actifs (pas de cycle possible) */
  private async assertComputed(
    tx: TenantTransaction,
    entityType: CustomFieldEntity,
    expression: string,
    resultType: string,
  ) {
    const fields = await this.attributes.activeFields(tx, entityType);
    try {
      compile(expression, variableSchemaOf(fields), { expect: resultType as 'number' });
    } catch (error) {
      throw new ValidationFailedError([
        {
          path: 'options.expression',
          code: error instanceof ExpressionError ? error.code : 'invalid',
          message: error instanceof Error ? error.message : 'Invalid expression',
        },
      ]);
    }
  }

  async createField(input: CreateCustomField): Promise<CustomFieldDto> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const count = await tx.customField.count({ where: { entityType: input.entityType } });
      if (count >= MAX_FIELDS_PER_ENTITY) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          `At most ${MAX_FIELDS_PER_ENTITY} custom fields per object.`,
        );
      }
      if (input.options.type === 'COMPUTED') {
        await this.assertComputed(
          tx,
          input.entityType,
          input.options.expression,
          input.options.resultType,
        );
      }
      const { type, ...options } = input.options;
      try {
        const field = await tx.customField.create({
          data: {
            tenantId: actor.tenantId,
            entityType: input.entityType,
            key: input.key,
            labels: input.labels,
            fieldType: type,
            options,
            sensitivity: input.sensitivity,
            isRequired: input.isRequired,
            position: count,
            createdBy: actor.userId,
          },
        });
        await recordUserAudit(tx, actor.tenantId, {
          module: 'builder',
          action: 'builder.field_created',
          entityType: 'custom_field',
          entityId: field.id,
          after: { entityType: input.entityType, key: input.key, type },
        });
        return toFieldDto(field);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('A field with this key already exists for this object.');
        }
        throw error;
      }
    });
  }

  async updateField(
    id: string,
    input: z.infer<typeof updateCustomFieldSchema>,
  ): Promise<CustomFieldDto> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const field = await tx.customField.findUnique({ where: { id } });
      if (!field) throw new ResourceNotFoundError();
      if (input.options && input.options.type !== field.fieldType) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'The type of a field cannot be changed.',
        );
      }
      if (input.sensitivity === 'C2' && field.entityType !== 'EMPLOYEE') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'The C2 sensitivity is reserved to employee record fields.',
        );
      }
      if (input.isRequired && field.fieldType === 'COMPUTED') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'A computed field cannot be required.',
        );
      }
      if (input.options?.type === 'COMPUTED') {
        await this.assertComputed(
          tx,
          field.entityType as CustomFieldEntity,
          input.options.expression,
          input.options.resultType,
        );
      }
      // Archivage d'un champ simple référencé par un champ calculé actif : refusé
      if (input.isActive === false && field.isActive) {
        const active = await this.attributes.activeFields(
          tx,
          field.entityType as CustomFieldEntity,
        );
        const schema = variableSchemaOf(active);
        const references = (f: CustomFieldDto) => {
          try {
            return compile(String(f.options['expression'] ?? ''), schema).variables.includes(
              field.key,
            );
          } catch {
            return false;
          }
        };
        const dependents = active.filter((f) => f.fieldType === 'COMPUTED' && references(f));
        if (dependents.length) {
          throw new BusinessRuleError(
            ErrorCode.INVALID_STATE_TRANSITION,
            `Used by computed field(s): ${dependents.map((d) => d.key).join(', ')}.`,
          );
        }
      }
      const options = input.options ? (({ type: _, ...rest }) => rest)(input.options) : undefined;
      const updated = await tx.customField.update({
        where: { id },
        data: {
          ...(input.labels ? { labels: input.labels } : {}),
          ...(options ? { options } : {}),
          ...(input.sensitivity ? { sensitivity: input.sensitivity } : {}),
          ...(input.isRequired !== undefined ? { isRequired: input.isRequired } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.position !== undefined ? { position: input.position } : {}),
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'builder',
        action: 'builder.field_updated',
        entityType: 'custom_field',
        entityId: id,
        before: { isActive: field.isActive, isRequired: field.isRequired },
        after: input,
      });
      return toFieldDto(updated);
    });
  }

  // -------------------------------------------------------------------------
  // Formulaire de fiche
  // -------------------------------------------------------------------------
  private async loadForm(tx: TenantTransaction, entityType: CustomFieldEntity) {
    return tx.customForm.findUnique({
      where: { tenantId_entityType: { tenantId: currentTenantActor().tenantId, entityType } },
      include: { versions: { orderBy: { versionNumber: 'desc' } } },
    });
  }

  private async formDto(
    tx: TenantTransaction,
    entityType: CustomFieldEntity,
  ): Promise<CustomFormDto> {
    const form = await this.loadForm(tx, entityType);
    const fields = await this.attributes.activeFields(tx, entityType);
    const draft = form?.versions.find((v) => v.status === 'DRAFT');
    const published = form?.versions.find((v) => v.status === 'PUBLISHED');
    // Proposition par défaut : une section avec tous les champs actifs
    const layout = (draft ?? published)?.layout
      ? ((draft ?? published)!.layout as unknown as FormLayout)
      : {
          sections: [
            {
              key: 'main',
              labels: { fr: 'Informations complémentaires' },
              fields: fields.map((f) => f.key),
            },
          ],
        };
    return {
      entityType,
      layout,
      fields,
      editable: Boolean(draft) || !form,
      publishedVersion: published?.versionNumber ?? null,
      versions: (form?.versions ?? []).map((v) => ({
        versionNumber: v.versionNumber,
        status: v.status,
        publishedAt: v.publishedAt?.toISOString() ?? null,
      })),
      issues: formIssues(layout, fields),
    };
  }

  form(entityType: CustomFieldEntity): Promise<CustomFormDto> {
    return this.db.run((tx) => this.formDto(tx, entityType));
  }

  async saveDraft(entityType: CustomFieldEntity, layout: FormLayout): Promise<CustomFormDto> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      let form = await this.loadForm(tx, entityType);
      if (!form) {
        await tx.customForm.create({
          data: { tenantId: actor.tenantId, entityType, createdBy: actor.userId },
        });
        form = (await this.loadForm(tx, entityType))!;
      }
      const draft = form.versions.find((v) => v.status === 'DRAFT');
      const json = layout as unknown as Prisma.InputJsonValue;
      if (draft) {
        await tx.customFormVersion.update({
          where: { id: draft.id },
          data: { layout: json, updatedBy: actor.userId },
        });
      } else {
        await tx.customFormVersion.create({
          data: {
            tenantId: actor.tenantId,
            formId: form.id,
            versionNumber: (form.versions[0]?.versionNumber ?? 0) + 1,
            layout: json,
            createdBy: actor.userId,
          },
        });
      }
      return this.formDto(tx, entityType);
    });
  }

  async discardDraft(entityType: CustomFieldEntity): Promise<CustomFormDto> {
    return this.db.run(async (tx) => {
      const draft = (await this.loadForm(tx, entityType))?.versions.find(
        (v) => v.status === 'DRAFT',
      );
      if (!draft)
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'There is no draft to discard.',
        );
      await tx.customFormVersion.delete({ where: { id: draft.id } });
      return this.formDto(tx, entityType);
    });
  }

  async publish(entityType: CustomFieldEntity): Promise<CustomFormDto> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const form = await this.loadForm(tx, entityType);
      const draft = form?.versions.find((v) => v.status === 'DRAFT');
      if (!form || !draft)
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'There is no draft to publish.',
        );
      const issues = formIssues(
        draft.layout as unknown as FormLayout,
        await this.attributes.activeFields(tx, entityType),
      );
      if (issues.length) throw invalidForm(issues);
      await tx.customFormVersion.updateMany({
        where: { formId: form.id, status: 'PUBLISHED' },
        data: { status: 'RETIRED' },
      });
      await tx.customFormVersion.update({
        where: { id: draft.id },
        data: { status: 'PUBLISHED', publishedAt: new Date(), publishedBy: actor.userId },
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'builder',
        action: 'builder.form_published',
        entityType: 'custom_form',
        entityId: form.id,
        after: { entityType, versionNumber: draft.versionNumber },
      });
      return this.formDto(tx, entityType);
    });
  }
}
