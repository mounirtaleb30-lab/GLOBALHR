import {
  DEFAULT_ANONYMITY_THRESHOLD,
  DEFAULT_POTENTIAL_CRITERIA,
  type FeedbackTemplate,
  type PotentialCriterion,
  type TalentSettings,
  type feedbackTemplateInputSchema,
  type updateFeedbackTemplateSchema,
  type updateTalentSettingsSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ConflictError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { audit, labelsOf } from './talent-common.js';

const toTemplate = (t: Prisma.FeedbackTemplateGetPayload<object>): FeedbackTemplate => ({
  id: t.id,
  code: t.code,
  labels: labelsOf(t.labels),
  questions: t.questions as unknown as FeedbackTemplate['questions'],
  isActive: t.isActive,
});

/** Paramètres talents : critères de potentiel, seuil d'anonymat, questionnaires 360° */
@Injectable()
export class TalentSettingsService {
  constructor(private readonly db: TenantDatabase) {}

  /** Paramètres du client (valeurs par défaut tant qu'il n'a rien enregistré) */
  async read(tx: TenantTransaction): Promise<TalentSettings> {
    const row = await tx.talentSettings.findUnique({
      where: { tenantId: currentTenantActor().tenantId },
    });
    return {
      criteria: (row?.criteria as unknown as PotentialCriterion[]) ?? DEFAULT_POTENTIAL_CRITERIA,
      anonymityThreshold: row?.anonymityThreshold ?? DEFAULT_ANONYMITY_THRESHOLD,
    };
  }

  settings(): Promise<TalentSettings> {
    return this.db.run((tx) => this.read(tx));
  }

  update(input: z.output<typeof updateTalentSettingsSchema>): Promise<TalentSettings> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const current = await this.read(tx);
      const next = {
        criteria: input.criteria ?? current.criteria,
        anonymityThreshold: input.anonymityThreshold ?? current.anonymityThreshold,
      };
      await tx.talentSettings.upsert({
        where: { tenantId: actor.tenantId },
        create: {
          tenantId: actor.tenantId,
          criteria: next.criteria as unknown as Prisma.InputJsonValue,
          anonymityThreshold: next.anonymityThreshold,
          updatedBy: actor.userId,
        },
        update: {
          criteria: next.criteria as unknown as Prisma.InputJsonValue,
          anonymityThreshold: next.anonymityThreshold,
          updatedBy: actor.userId,
        },
      });
      await audit(
        tx,
        'talent.settings_updated',
        { type: 'talent_settings', id: actor.tenantId },
        next,
      );
      return next;
    });
  }

  // ---- Questionnaires de feedback 360° -------------------------------------------------
  templates(activeOnly = false): Promise<FeedbackTemplate[]> {
    return this.db.run(async (tx) =>
      (
        await tx.feedbackTemplate.findMany({
          where: activeOnly ? { isActive: true } : {},
          orderBy: { code: 'asc' },
        })
      ).map(toTemplate),
    );
  }

  createTemplate(input: z.output<typeof feedbackTemplateInputSchema>): Promise<FeedbackTemplate> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      try {
        const t = await tx.feedbackTemplate.create({
          data: {
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            questions: input.questions as unknown as Prisma.InputJsonValue,
            isActive: input.isActive,
            createdBy: actor.userId,
          },
        });
        await audit(
          tx,
          'talent.feedback_template_created',
          { type: 'feedback_template', id: t.id },
          {
            code: t.code,
          },
        );
        return toTemplate(t);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
          throw new ConflictError('A questionnaire with this code already exists.');
        throw e;
      }
    });
  }

  /** Les demandes en cours gardent leur copie : modifier la grille ne les change pas */
  updateTemplate(
    id: string,
    input: z.output<typeof updateFeedbackTemplateSchema>,
  ): Promise<FeedbackTemplate> {
    return this.db.run(async (tx) => {
      const t = await tx.feedbackTemplate.findUnique({ where: { id } });
      if (!t) throw new ResourceNotFoundError();
      if (input.questions) {
        const keys = input.questions.map((q) => q.key);
        if (new Set(keys).size !== keys.length) throw new ConflictError('Duplicate question keys.');
      }
      const updated = await tx.feedbackTemplate.update({
        where: { id },
        data: {
          ...(input.labels && { labels: input.labels }),
          ...(input.questions && {
            questions: input.questions as unknown as Prisma.InputJsonValue,
          }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
        },
      });
      await audit(tx, 'talent.feedback_template_updated', { type: 'feedback_template', id }, input);
      return toTemplate(updated);
    });
  }
}
