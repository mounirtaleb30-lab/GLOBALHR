import {
  ATTESTATION_VARIABLES,
  type AttestationSettings,
  type Course,
  DEFAULT_ATTESTATION,
  type PermissionCode,
  type Question,
  type Questionnaire,
  STANDARD_TRAINING_REASONS,
  type TrainingDomain,
  type TrainingProvider,
  type TrainingReason,
  type courseInputSchema,
  type questionnaireInputSchema,
  type trainingDomainInputSchema,
  type trainingProviderInputSchema,
  type trainingReasonInputSchema,
  type updateCourseSchema,
  type updateQuestionnaireSchema,
  type updateTrainingDomainSchema,
  type updateTrainingProviderSchema,
  type updateTrainingReasonSchema,
  notificationTemplateIssues,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import {
  audit,
  labelsOf,
  notInUse,
  num,
  trainingViolation,
  uniqueCode,
} from './training-common.js';

const READ = 'training.catalog:read' as const;
const MANAGE = 'training.catalog:manage' as const;

/** Au moins une des permissions (sinon refus) */
export function requireAny(...permissions: PermissionCode[]) {
  const caps = currentTenantActor().capabilities;
  if (!permissions.some((p) => caps.has(p))) throw new ForbiddenError();
}

const toDomain = (d: Prisma.TrainingDomainGetPayload<object>): TrainingDomain => ({
  id: d.id,
  code: d.code,
  labels: labelsOf(d.labels),
  isActive: d.isActive,
});
const toProvider = (p: Prisma.TrainingProviderGetPayload<object>): TrainingProvider => ({
  id: p.id,
  name: p.name,
  type: p.type,
  email: p.email,
  phone: p.phone,
  registrationNumber: p.registrationNumber,
  notes: p.notes,
  isActive: p.isActive,
});
const toReason = (r: Prisma.TrainingReasonGetPayload<object>): TrainingReason => ({
  id: r.id,
  code: r.code,
  labels: labelsOf(r.labels),
  requiresDetails: r.requiresDetails,
  isActive: r.isActive,
});

const courseInclude = { skills: true, provider: { select: { name: true } } } as const;
type CourseRow = Prisma.TrainingCourseGetPayload<{ include: typeof courseInclude }>;
export const toCourse = (c: CourseRow): Course => ({
  id: c.id,
  code: c.code,
  title: c.title,
  description: c.description,
  objectives: c.objectives,
  domainId: c.domainId,
  providerId: c.providerId,
  providerName: c.provider?.name ?? null,
  modality: c.modality,
  durationHours: Number(c.durationHours),
  indicativeCost: num(c.indicativeCost),
  currencyCode: c.currencyCode,
  hotQuestionnaireId: c.hotQuestionnaireId,
  coldQuestionnaireId: c.coldQuestionnaireId,
  coldDelayDays: c.coldDelayDays,
  skills: c.skills.map((s) => ({ skillId: s.skillId, level: s.level })),
  isActive: c.isActive,
});

/**
 * Catalogue et référentiels de formation (ADR-067) : communs au client. Lecture : catalogue ;
 * écriture : `training.catalog:manage`. Un élément utilisé n'est jamais supprimé (désactivation).
 */
@Injectable()
export class TrainingCatalogService {
  constructor(private readonly db: TenantDatabase) {}

  private readCheck() {
    requireAny(READ, MANAGE, 'training.session:manage', 'training.request:create');
  }

  // ---- Domaines --------------------------------------------------------------------
  async domains(): Promise<TrainingDomain[]> {
    this.readCheck();
    return this.db.run(async (tx) =>
      (await tx.trainingDomain.findMany({ orderBy: { code: 'asc' } })).map(toDomain),
    );
  }

  createDomain(input: z.output<typeof trainingDomainInputSchema>): Promise<TrainingDomain> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const d = await uniqueCode(
        () => tx.trainingDomain.create({ data: { tenantId: actor.tenantId, ...input } }),
        'A domain with this code already exists.',
      );
      await audit(tx, 'training.domain_created', { type: 'training_domain', id: d.id }, input);
      return toDomain(d);
    });
  }

  updateDomain(id: string, input: z.output<typeof updateTrainingDomainSchema>) {
    return this.db.run(async (tx) => {
      await this.exists(tx.trainingDomain.findUnique({ where: { id } }));
      return toDomain(await tx.trainingDomain.update({ where: { id }, data: input }));
    });
  }

  deleteDomain(id: string) {
    return this.db.run(async (tx) => {
      await this.exists(tx.trainingDomain.findUnique({ where: { id } }));
      await notInUse(
        () => tx.trainingDomain.delete({ where: { id } }),
        'This domain is used by courses: deactivate it instead.',
      );
    });
  }

  // ---- Organismes ------------------------------------------------------------------
  async providers(): Promise<TrainingProvider[]> {
    this.readCheck();
    return this.db.run(async (tx) =>
      (await tx.trainingProvider.findMany({ orderBy: { name: 'asc' } })).map(toProvider),
    );
  }

  createProvider(input: z.output<typeof trainingProviderInputSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const p = await tx.trainingProvider.create({ data: { tenantId: actor.tenantId, ...input } });
      await audit(
        tx,
        'training.provider_created',
        { type: 'training_provider', id: p.id },
        {
          name: p.name,
        },
      );
      return toProvider(p);
    });
  }

  updateProvider(id: string, input: z.output<typeof updateTrainingProviderSchema>) {
    return this.db.run(async (tx) => {
      await this.exists(tx.trainingProvider.findUnique({ where: { id } }));
      return toProvider(await tx.trainingProvider.update({ where: { id }, data: input }));
    });
  }

  deleteProvider(id: string) {
    return this.db.run(async (tx) => {
      await this.exists(tx.trainingProvider.findUnique({ where: { id } }));
      await notInUse(
        () => tx.trainingProvider.delete({ where: { id } }),
        'This provider is used by courses: deactivate it instead.',
      );
    });
  }

  // ---- Motifs ----------------------------------------------------------------------
  async reasons(): Promise<TrainingReason[]> {
    this.readCheck();
    return this.db.run(async (tx) =>
      (await tx.trainingReason.findMany({ orderBy: { code: 'asc' } })).map(toReason),
    );
  }

  createReason(input: z.output<typeof trainingReasonInputSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const r = await uniqueCode(
        () => tx.trainingReason.create({ data: { tenantId: actor.tenantId, ...input } }),
        'A reason with this code already exists.',
      );
      await audit(tx, 'training.reason_created', { type: 'training_reason', id: r.id }, input);
      return toReason(r);
    });
  }

  /** Motifs standard (ceux qui existent déjà ne sont pas modifiés) */
  installStandardReasons(): Promise<TrainingReason[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await tx.trainingReason.createMany({
        data: STANDARD_TRAINING_REASONS.map((r) => ({
          tenantId: actor.tenantId,
          code: r.code,
          labels: r.labels,
          requiresDetails: r.requiresDetails,
        })),
        skipDuplicates: true,
      });
      return (await tx.trainingReason.findMany({ orderBy: { code: 'asc' } })).map(toReason);
    });
  }

  updateReason(id: string, input: z.output<typeof updateTrainingReasonSchema>) {
    return this.db.run(async (tx) => {
      await this.exists(tx.trainingReason.findUnique({ where: { id } }));
      return toReason(await tx.trainingReason.update({ where: { id }, data: input }));
    });
  }

  // ---- Questionnaires --------------------------------------------------------------
  private async toQuestionnaire(
    tx: TenantTransaction,
    q: Prisma.TrainingQuestionnaireGetPayload<object>,
  ): Promise<Questionnaire> {
    const used = await tx.trainingEvaluation.count({ where: { questionnaireId: q.id } });
    return {
      id: q.id,
      code: q.code,
      labels: labelsOf(q.labels),
      kind: q.kind,
      respondent: q.respondent,
      questions: q.questions as unknown as Question[],
      isActive: q.isActive,
      inUse: used > 0,
    };
  }

  async questionnaires(): Promise<Questionnaire[]> {
    requireAny(READ, MANAGE, 'training.session:manage');
    return this.db.run(async (tx) => {
      const rows = await tx.trainingQuestionnaire.findMany({ orderBy: { code: 'asc' } });
      const out: Questionnaire[] = [];
      for (const q of rows) out.push(await this.toQuestionnaire(tx, q));
      return out;
    });
  }

  createQuestionnaire(input: z.output<typeof questionnaireInputSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const q = await uniqueCode(
        () =>
          tx.trainingQuestionnaire.create({
            data: {
              tenantId: actor.tenantId,
              ...input,
              questions: input.questions as unknown as Prisma.InputJsonValue,
            },
          }),
        'A questionnaire with this code already exists.',
      );
      await audit(
        tx,
        'training.questionnaire_created',
        { type: 'training_questionnaire', id: q.id },
        {
          code: q.code,
          kind: q.kind,
        },
      );
      return this.toQuestionnaire(tx, q);
    });
  }

  /** Questions figées dès qu'une évaluation les a utilisées : dupliquer pour changer */
  updateQuestionnaire(id: string, input: z.output<typeof updateQuestionnaireSchema>) {
    return this.db.run(async (tx) => {
      await this.exists(tx.trainingQuestionnaire.findUnique({ where: { id } }));
      if (input.questions || input.respondent) {
        if (await tx.trainingEvaluation.count({ where: { questionnaireId: id } })) {
          throw trainingViolation(
            'QUESTIONNAIRE_IN_USE',
            'This questionnaire has already been used: its questions are frozen. Create a new one.',
            409,
          );
        }
        const keys = (input.questions ?? []).map((q) => q.key);
        if (new Set(keys).size !== keys.length) {
          throw trainingViolation('INVALID_ANSWERS', 'Duplicate question keys.');
        }
      }
      const q = await tx.trainingQuestionnaire.update({
        where: { id },
        data: {
          ...(input.labels && { labels: input.labels }),
          ...(input.respondent && { respondent: input.respondent }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
          ...(input.questions && {
            questions: input.questions as unknown as Prisma.InputJsonValue,
          }),
        },
      });
      return this.toQuestionnaire(tx, q);
    });
  }

  // ---- Catalogue -------------------------------------------------------------------
  async courses(includeInactive: boolean): Promise<Course[]> {
    this.readCheck();
    const manager = currentTenantActor().capabilities.has(MANAGE);
    return this.db.run(async (tx) =>
      (
        await tx.trainingCourse.findMany({
          where: includeInactive && manager ? {} : { isActive: true },
          include: courseInclude,
          orderBy: { title: 'asc' },
        })
      ).map(toCourse),
    );
  }

  async course(id: string): Promise<Course> {
    this.readCheck();
    return this.db.run(async (tx) => {
      const c = await tx.trainingCourse.findUnique({ where: { id }, include: courseInclude });
      if (!c) throw new ResourceNotFoundError();
      return toCourse(c);
    });
  }

  /** Questionnaires du bon type (à chaud / à froid) et compétences actives */
  private async checkCourseRefs(
    tx: TenantTransaction,
    input: {
      hotQuestionnaireId?: string | null;
      coldQuestionnaireId?: string | null;
      skills?: { skillId: string }[];
    },
  ) {
    for (const [id, kind] of [
      [input.hotQuestionnaireId, 'HOT'],
      [input.coldQuestionnaireId, 'COLD'],
    ] as const) {
      if (!id) continue;
      const q = await tx.trainingQuestionnaire.findUnique({ where: { id } });
      if (!q || q.kind !== kind) {
        throw trainingViolation(
          'QUESTIONNAIRE_KIND',
          `The ${kind === 'HOT' ? 'end-of-training' : 'follow-up'} questionnaire must be of kind ${kind}.`,
        );
      }
    }
    if (input.skills?.length) {
      const found = await tx.skill.count({
        where: { id: { in: input.skills.map((s) => s.skillId) } },
      });
      if (found !== input.skills.length) throw new ResourceNotFoundError('Unknown skill.');
    }
  }

  createCourse(input: z.output<typeof courseInputSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await this.checkCourseRefs(tx, input);
      const { skills, ...fields } = input;
      const c = await uniqueCode(
        () =>
          tx.trainingCourse.create({
            data: {
              tenantId: actor.tenantId,
              ...fields,
              createdBy: actor.userId,
              updatedBy: actor.userId,
            },
            include: courseInclude,
          }),
        'A course with this code already exists.',
      );
      if (skills.length) {
        await tx.trainingCourseSkill.createMany({
          data: skills.map((s) => ({ tenantId: actor.tenantId, courseId: c.id, ...s })),
        });
        c.skills = await tx.trainingCourseSkill.findMany({ where: { courseId: c.id } });
      }
      await audit(
        tx,
        'training.course_created',
        { type: 'training_course', id: c.id },
        {
          code: c.code,
          title: c.title,
        },
      );
      return toCourse(c);
    });
  }

  updateCourse(id: string, input: z.output<typeof updateCourseSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const current = await tx.trainingCourse.findUnique({ where: { id } });
      if (!current) throw new ResourceNotFoundError();
      await this.checkCourseRefs(tx, input);
      const { skills, ...fields } = input;
      const cost =
        fields.indicativeCost !== undefined ? fields.indicativeCost : num(current.indicativeCost);
      const currency =
        fields.currencyCode !== undefined ? fields.currencyCode : current.currencyCode;
      if ((cost === null) !== (currency === null)) {
        throw trainingViolation(
          'COURSE_OR_TITLE_REQUIRED',
          'Indicative cost and currency go together.',
          400,
        );
      }
      if (skills) {
        await tx.trainingCourseSkill.deleteMany({ where: { courseId: id } });
        await tx.trainingCourseSkill.createMany({
          data: skills.map((s) => ({ tenantId: actor.tenantId, courseId: id, ...s })),
        });
      }
      const c = await tx.trainingCourse.update({
        where: { id },
        data: { ...fields, updatedBy: actor.userId },
        include: courseInclude,
      });
      await audit(
        tx,
        'training.course_updated',
        { type: 'training_course', id },
        {
          fields: Object.keys(input),
        },
      );
      return toCourse(c);
    });
  }

  // ---- Attestation -----------------------------------------------------------------
  async attestationSettings(tx?: TenantTransaction): Promise<AttestationSettings> {
    const run = async (t: TenantTransaction) => {
      const row = await t.trainingSetting.findUnique({
        where: { tenantId: currentTenantActor().tenantId },
      });
      return row ? (row.attestation as unknown as AttestationSettings) : DEFAULT_ATTESTATION;
    };
    return tx ? run(tx) : this.db.run(run);
  }

  saveAttestationSettings(input: AttestationSettings): Promise<AttestationSettings> {
    const actor = currentTenantActor();
    const issues = notificationTemplateIssues(input.body, ATTESTATION_VARIABLES);
    if (issues.length) {
      throw trainingViolation(
        'INVALID_ANSWERS',
        issues
          .map((i) => (i.variable ? `Unknown variable "${i.variable}".` : 'Malformed braces.'))
          .join(' '),
        400,
      );
    }
    return this.db.run(async (tx) => {
      await tx.trainingSetting.upsert({
        where: { tenantId: actor.tenantId },
        create: {
          tenantId: actor.tenantId,
          attestation: input as unknown as Prisma.InputJsonValue,
          updatedBy: actor.userId,
        },
        update: {
          attestation: input as unknown as Prisma.InputJsonValue,
          updatedBy: actor.userId,
        },
      });
      await audit(tx, 'training.attestation_updated', { type: 'tenant', id: actor.tenantId }, {});
      return input;
    });
  }

  private async exists<T>(row: Promise<T | null>): Promise<T> {
    const value = await row;
    if (!value) throw new ResourceNotFoundError();
    return value;
  }
}
