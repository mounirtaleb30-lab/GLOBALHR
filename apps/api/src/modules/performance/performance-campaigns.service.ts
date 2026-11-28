import {
  type Campaign,
  type CampaignPopulation,
  type CampaignPreview,
  type ReviewSection,
  type ReviewSummary,
  type ReviewTemplate,
  type campaignInputSchema,
  type reviewTemplateInputSchema,
  templateIssues,
  type updateCampaignSchema,
  type updateReviewTemplateSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ConflictError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { NotificationsService } from '../notifications/index.js';
import { managersOfEmployment } from '../workflow/index.js';
import {
  audit,
  displayName,
  isoDay,
  labelsOf,
  namesAt,
  performanceViolation,
  toDay,
  utcToday,
} from './performance-common.js';

const toTemplate = (
  t: Prisma.ReviewTemplateGetPayload<object>,
  inUse: boolean,
): ReviewTemplate => ({
  id: t.id,
  code: t.code,
  labels: labelsOf(t.labels),
  sections: t.sections as unknown as ReviewSection[],
  isActive: t.isActive,
  inUse,
});

type CampaignRow = Prisma.ReviewCampaignGetPayload<object>;

/**
 * Grilles et campagnes d'entretien (ADR-068, `performance.campaign:manage`). Une grille est
 * copiée dans chaque entretien au lancement : elle est figée dès qu'elle a servi. Lancement :
 * un entretien par contrat en cours des sociétés de la campagne (embauche avant la date
 * fixée) ; grille selon la première règle de population qui correspond ; évaluateur =
 * manager N+1 au lancement (à désigner par les RH s'il manque).
 */
@Injectable()
export class PerformanceCampaignsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly notifications: NotificationsService,
  ) {}

  // ---- Grilles -------------------------------------------------------------------------
  async templates(): Promise<ReviewTemplate[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.reviewTemplate.findMany({ orderBy: { code: 'asc' } });
      const used = await tx.review.groupBy({ by: ['templateId'], _count: { _all: true } });
      const inUse = new Set(used.map((u) => u.templateId));
      return rows.map((t) => toTemplate(t, inUse.has(t.id)));
    });
  }

  private async checkSections(tx: TenantTransaction, sections: ReviewSection[]) {
    const issues = templateIssues(sections);
    const skillIds = sections.flatMap((s) =>
      s.type === 'SKILLS' ? s.skills.map((k) => k.skillId) : [],
    );
    if (skillIds.length) {
      const found = await tx.skill.count({ where: { id: { in: [...new Set(skillIds)] } } });
      if (found !== new Set(skillIds).size) issues.push('Unknown skill');
    }
    if (issues.length) throw performanceViolation('TEMPLATE_INVALID', issues.join('; '), 400);
  }

  createTemplate(input: z.output<typeof reviewTemplateInputSchema>): Promise<ReviewTemplate> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await this.checkSections(tx, input.sections);
      try {
        const t = await tx.reviewTemplate.create({
          data: {
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            sections: input.sections as unknown as Prisma.InputJsonValue,
            isActive: input.isActive,
          },
        });
        await audit(
          tx,
          'performance.template_created',
          { type: 'review_template', id: t.id },
          {
            code: t.code,
          },
        );
        return toTemplate(t, false);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw new ConflictError('A template with this code already exists.');
        throw error;
      }
    });
  }

  updateTemplate(id: string, input: z.output<typeof updateReviewTemplateSchema>) {
    return this.db.run(async (tx) => {
      if (!(await tx.reviewTemplate.findUnique({ where: { id } })))
        throw new ResourceNotFoundError();
      const used = (await tx.review.count({ where: { templateId: id } })) > 0;
      if (input.sections) {
        if (used) {
          throw performanceViolation(
            'TEMPLATE_IN_USE',
            'This template has already been used: create a new one to change its sections.',
            409,
          );
        }
        await this.checkSections(tx, input.sections);
      }
      const t = await tx.reviewTemplate.update({
        where: { id },
        data: {
          ...(input.labels && { labels: input.labels }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
          ...(input.sections && { sections: input.sections as unknown as Prisma.InputJsonValue }),
        },
      });
      return toTemplate(t, used);
    });
  }

  // ---- Campagnes -----------------------------------------------------------------------
  private async toCampaign(tx: TenantTransaction, c: CampaignRow): Promise<Campaign> {
    const counts = await tx.review.groupBy({
      by: ['status'],
      where: { campaignId: c.id },
      _count: { _all: true },
    });
    return {
      id: c.id,
      code: c.code,
      labels: labelsOf(c.labels),
      kind: c.kind,
      year: c.year,
      companyIds: c.companyIds,
      hiredBefore: isoDay(c.hiredBefore),
      dueDate: isoDay(c.dueDate),
      selfAssessment: c.selfAssessment,
      hrReview: c.hrReview,
      signature: c.signature,
      objectivesByEmployee: c.objectivesByEmployee,
      selfAssessmentOpensOn: c.selfAssessmentOpensOn ? isoDay(c.selfAssessmentOpensOn) : null,
      defaultTemplateId: c.defaultTemplateId,
      populations: c.populations as unknown as CampaignPopulation[],
      status: c.status,
      launchedAt: c.launchedAt?.toISOString() ?? null,
      closedAt: c.closedAt?.toISOString() ?? null,
      counts: Object.fromEntries(counts.map((x) => [x.status, x._count._all])),
    };
  }

  async campaigns(): Promise<Campaign[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.reviewCampaign.findMany({
        orderBy: [{ year: 'desc' }, { code: 'asc' }],
      });
      const out: Campaign[] = [];
      for (const c of rows) out.push(await this.toCampaign(tx, c));
      return out;
    });
  }

  private async load(tx: TenantTransaction, id: string) {
    const c = await tx.reviewCampaign.findUnique({ where: { id } });
    if (!c) throw new ResourceNotFoundError();
    return c;
  }

  campaign(id: string): Promise<Campaign> {
    return this.db.run(async (tx) => this.toCampaign(tx, await this.load(tx, id)));
  }

  /** Grilles et sociétés existantes ; dates cohérentes */
  private async checkCampaign(
    tx: TenantTransaction,
    c: {
      companyIds: string[];
      defaultTemplateId: string;
      populations: CampaignPopulation[];
      hiredBefore: string;
      dueDate: string;
      objectivesByEmployee: boolean;
      selfAssessmentOpensOn: string | null;
    },
  ) {
    const templates = [c.defaultTemplateId, ...c.populations.map((p) => p.templateId)];
    const foundTemplates = await tx.reviewTemplate.count({
      where: { id: { in: [...new Set(templates)] }, isActive: true },
    });
    if (foundTemplates !== new Set(templates).size)
      throw new ResourceNotFoundError('Unknown or inactive template.');
    if (c.objectivesByEmployee) {
      const rows = await tx.reviewTemplate.findMany({
        where: { id: { in: [...new Set(templates)] } },
        select: { sections: true },
      });
      const withoutObjectives = rows.some(
        (t) => !(t.sections as { type: string }[]).some((s) => s.type === 'OBJECTIVES'),
      );
      if (withoutObjectives) {
        throw performanceViolation(
          'TEMPLATE_INVALID',
          'Every form of this campaign needs an Objectives section.',
          400,
        );
      }
    }
    const companies = await tx.company.count({ where: { id: { in: c.companyIds } } });
    if (companies !== new Set(c.companyIds).size)
      throw new ResourceNotFoundError('Unknown company.');
    if (c.dueDate < isoDay(utcToday())) {
      throw performanceViolation('INVALID_DATES', 'The due date is in the past.', 400);
    }
    // Objectifs fixés par le collaborateur : l'auto-évaluation s'ouvre à une date choisie
    if (c.objectivesByEmployee && !c.selfAssessmentOpensOn) {
      throw performanceViolation(
        'OPENING_DATE_REQUIRED',
        'Choose the date the self-assessment opens.',
        400,
      );
    }
    if (c.selfAssessmentOpensOn && c.selfAssessmentOpensOn > c.dueDate) {
      throw performanceViolation(
        'INVALID_DATES',
        'The self-assessment must open before the due date.',
        400,
      );
    }
  }

  createCampaign(input: z.output<typeof campaignInputSchema>): Promise<Campaign> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await this.checkCampaign(tx, input);
      try {
        const c = await tx.reviewCampaign.create({
          data: {
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            kind: input.kind,
            year: input.year,
            companyIds: [...new Set(input.companyIds)],
            hiredBefore: toDay(input.hiredBefore),
            dueDate: toDay(input.dueDate),
            selfAssessment: input.selfAssessment,
            hrReview: input.hrReview,
            signature: input.signature,
            objectivesByEmployee: input.objectivesByEmployee,
            selfAssessmentOpensOn: input.selfAssessmentOpensOn
              ? toDay(input.selfAssessmentOpensOn)
              : null,
            defaultTemplateId: input.defaultTemplateId,
            populations: input.populations as unknown as Prisma.InputJsonValue,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          },
        });
        await audit(
          tx,
          'performance.campaign_created',
          { type: 'review_campaign', id: c.id },
          {
            code: c.code,
            year: c.year,
          },
        );
        return this.toCampaign(tx, c);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw new ConflictError('A campaign with this code already exists.');
        throw error;
      }
    });
  }

  updateCampaign(id: string, input: z.output<typeof updateCampaignSchema>): Promise<Campaign> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const c = await this.load(tx, id);
      if (c.status !== 'DRAFT') {
        throw performanceViolation(
          'CAMPAIGN_NOT_DRAFT',
          'A launched campaign cannot be changed.',
          409,
        );
      }
      const merged = {
        companyIds: input.companyIds ?? c.companyIds,
        defaultTemplateId: input.defaultTemplateId ?? c.defaultTemplateId,
        populations: input.populations ?? (c.populations as unknown as CampaignPopulation[]),
        hiredBefore: input.hiredBefore ?? isoDay(c.hiredBefore),
        dueDate: input.dueDate ?? isoDay(c.dueDate),
        objectivesByEmployee: input.objectivesByEmployee ?? c.objectivesByEmployee,
        selfAssessmentOpensOn:
          input.selfAssessmentOpensOn !== undefined
            ? input.selfAssessmentOpensOn
            : c.selfAssessmentOpensOn
              ? isoDay(c.selfAssessmentOpensOn)
              : null,
      };
      await this.checkCampaign(tx, merged);
      const updated = await tx.reviewCampaign.update({
        where: { id },
        data: {
          ...(input.labels && { labels: input.labels }),
          ...(input.kind && { kind: input.kind }),
          ...(input.year && { year: input.year }),
          ...(input.selfAssessment !== undefined && { selfAssessment: input.selfAssessment }),
          ...(input.hrReview !== undefined && { hrReview: input.hrReview }),
          ...(input.signature !== undefined && { signature: input.signature }),
          companyIds: [...new Set(merged.companyIds)],
          defaultTemplateId: merged.defaultTemplateId,
          populations: merged.populations as unknown as Prisma.InputJsonValue,
          hiredBefore: toDay(merged.hiredBefore),
          dueDate: toDay(merged.dueDate),
          objectivesByEmployee: merged.objectivesByEmployee,
          selfAssessmentOpensOn: merged.selfAssessmentOpensOn
            ? toDay(merged.selfAssessmentOpensOn)
            : null,
          updatedBy: actor.userId,
        },
      });
      return this.toCampaign(tx, updated);
    });
  }

  /** Contrats concernés, grille et évaluateur de chacun (au jour du calcul) */
  private async population(tx: TenantTransaction, c: CampaignRow) {
    const today = utcToday();
    const employments = await tx.employment.findMany({
      where: {
        companyId: { in: c.companyIds },
        hireDate: { lte: c.hiredBefore },
        OR: [{ terminationDate: null }, { terminationDate: { gt: today } }],
      },
      select: {
        id: true,
        companyId: true,
        employee: { select: { userId: true } },
        assignments: {
          where: { validFrom: { lte: today }, OR: [{ validTo: null }, { validTo: { gt: today } }] },
          select: { jobId: true, orgUnitId: true },
          take: 1,
        },
      },
    });
    const rules = c.populations as unknown as CampaignPopulation[];
    const out: {
      employmentId: string;
      templateId: string;
      evaluator: string | null;
      employeeUser: string | null;
    }[] = [];
    for (const e of employments) {
      const a = e.assignments[0];
      const rule = rules.find(
        (r) =>
          (!r.companyId || r.companyId === e.companyId) &&
          (!r.jobId || r.jobId === a?.jobId) &&
          (!r.orgUnitId || r.orgUnitId === a?.orgUnitId),
      );
      const evaluator = (await managersOfEmployment(tx, e.id, 1, today))[0] ?? null;
      out.push({
        employmentId: e.id,
        templateId: rule?.templateId ?? c.defaultTemplateId,
        // Personne n'évalue son propre entretien
        evaluator: evaluator && evaluator !== e.employee.userId ? evaluator : null,
        employeeUser: e.employee.userId,
      });
    }
    return out;
  }

  preview(id: string): Promise<CampaignPreview> {
    return this.db.run(async (tx) => {
      const c = await this.load(tx, id);
      const people = await this.population(tx, c);
      const templates = await tx.reviewTemplate.findMany({
        where: { id: { in: [...new Set(people.map((p) => p.templateId))] } },
      });
      return {
        eligible: people.length,
        withoutEvaluator: people.filter((p) => !p.evaluator).length,
        byTemplate: templates.map((t) => ({
          templateId: t.id,
          labels: labelsOf(t.labels),
          count: people.filter((p) => p.templateId === t.id).length,
        })),
      };
    });
  }

  /** Lancement : un entretien par personne concernée ; chacun est prévenu de son étape */
  launch(id: string): Promise<Campaign> {
    const actor = currentTenantActor();
    return this.db.run(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM review_campaigns WHERE id = ${id}::uuid FOR UPDATE`;
        const c = await this.load(tx, id);
        if (c.status !== 'DRAFT') {
          throw performanceViolation(
            'CAMPAIGN_NOT_DRAFT',
            'This campaign is already launched.',
            409,
          );
        }
        const people = await this.population(tx, c);
        if (!people.length) {
          throw performanceViolation(
            'NO_ELIGIBLE_EMPLOYEE',
            'Nobody is concerned by this campaign.',
          );
        }
        const templates = new Map(
          (
            await tx.reviewTemplate.findMany({
              where: { id: { in: [...new Set(people.map((p) => p.templateId))] } },
            })
          ).map((t) => [t.id, t.sections]),
        );
        const reviews = people.map((p) => ({
          id: uuidv7(),
          tenantId: actor.tenantId,
          campaignId: c.id,
          employmentId: p.employmentId,
          templateId: p.templateId,
          sections: templates.get(p.templateId) as Prisma.InputJsonValue,
          evaluatorUserId: p.evaluator,
          // Objectifs fixés par le collaborateur (ADR-086) ; sans compte : le manager les saisit
          status: c.objectivesByEmployee
            ? p.employeeUser
              ? ('OBJECTIVES_SETTING' as const)
              : ('OBJECTIVES_VALIDATION' as const)
            : c.selfAssessment && p.employeeUser
              ? ('SELF_ASSESSMENT' as const)
              : ('MANAGER_REVIEW' as const),
        }));
        await tx.review.createMany({ data: reviews });
        await tx.reviewCampaign.update({
          where: { id },
          data: { status: 'LAUNCHED', launchedAt: new Date(), launchedBy: actor.userId },
        });
        const names = new Map(
          (
            await tx.employment.findMany({
              where: { id: { in: people.map((p) => p.employmentId) } },
              select: { id: true, employee: { select: { personalInfo: namesAt(utcToday()) } } },
            })
          ).map((e) => [e.id, displayName(e.employee.personalInfo[0])]),
        );
        const values = {
          campaignName: { labels: labelsOf(c.labels) },
          year: String(c.year),
          dueDate: { date: isoDay(c.dueDate) },
        };
        for (const r of reviews) {
          const person = people.find((p) => p.employmentId === r.employmentId)!;
          if (r.status === 'OBJECTIVES_SETTING') {
            await this.notifications.notify(tx, {
              eventType: 'performance.objectives_setting',
              recipients: [person.employeeUser],
              values,
              link: `/app/performance/reviews/${r.id}`,
              entity: { type: 'review', id: r.id },
              dedupKey: `performance.objectives_setting:${r.id}`,
            });
          } else if (r.status === 'OBJECTIVES_VALIDATION') {
            await this.notifications.notify(tx, {
              eventType: 'performance.objectives_validation',
              recipients: [r.evaluatorUserId],
              values: { ...values, employeeName: names.get(r.employmentId) ?? '—' },
              link: `/app/performance/reviews/${r.id}`,
              entity: { type: 'review', id: r.id },
              dedupKey: `performance.objectives_validation:${r.id}`,
            });
          } else if (r.status === 'SELF_ASSESSMENT') {
            await this.notifications.notify(tx, {
              eventType: 'performance.self_assessment',
              recipients: [person.employeeUser],
              values,
              link: `/app/performance/reviews/${r.id}`,
              entity: { type: 'review', id: r.id },
              dedupKey: `performance.self_assessment:${r.id}`,
            });
          } else {
            await this.notifications.notify(tx, {
              eventType: 'performance.manager_review',
              recipients: [r.evaluatorUserId],
              values: { ...values, employeeName: names.get(r.employmentId) ?? '—' },
              link: `/app/performance/reviews/${r.id}`,
              entity: { type: 'review', id: r.id },
              dedupKey: `performance.manager_review:${r.id}`,
            });
          }
        }
        await audit(
          tx,
          'performance.campaign_launched',
          { type: 'review_campaign', id },
          {
            reviews: reviews.length,
            withoutEvaluator: reviews.filter((r) => !r.evaluatorUserId).length,
          },
        );
        return this.toCampaign(tx, await this.load(tx, id));
      },
      { timeoutMs: 120_000 },
    );
  }

  /** Clôture : les entretiens non terminés sont annulés ; la campagne ne change plus */
  close(id: string): Promise<Campaign> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const c = await this.load(tx, id);
      if (c.status !== 'LAUNCHED') {
        throw performanceViolation(
          'CAMPAIGN_CLOSED',
          'Only a launched campaign can be closed.',
          409,
        );
      }
      const now = new Date();
      const cancelled = await tx.review.updateMany({
        where: { campaignId: id, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
        data: { status: 'CANCELLED', cancelledAt: now },
      });
      await tx.reviewCampaign.update({
        where: { id },
        data: { status: 'CLOSED', closedAt: now, closedBy: actor.userId },
      });
      await audit(
        tx,
        'performance.campaign_closed',
        { type: 'review_campaign', id },
        {
          cancelled: cancelled.count,
        },
      );
      return this.toCampaign(tx, await this.load(tx, id));
    });
  }

  /** Entretiens d'une campagne (suivi RH) */
  reviews(id: string): Promise<ReviewSummary[]> {
    return this.db.run(async (tx) => {
      const c = await this.load(tx, id);
      const rows = await tx.review.findMany({
        where: { campaignId: id },
        include: {
          evaluator: { select: { displayName: true } },
          employment: {
            select: {
              company: { select: { legalName: true, tradeName: true } },
              employee: { select: { personalInfo: namesAt(utcToday()) } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      });
      return rows.map((r) => ({
        id: r.id,
        campaignId: c.id,
        campaignLabels: labelsOf(c.labels),
        year: c.year,
        employmentId: r.employmentId,
        employeeName: displayName(r.employment.employee.personalInfo[0]),
        companyName: r.employment.company.tradeName ?? r.employment.company.legalName,
        evaluatorName: r.evaluator?.displayName ?? null,
        status: r.status,
        dueDate: isoDay(c.dueDate),
        overallRating: r.overallRating,
        completedAt: r.completedAt?.toISOString() ?? null,
      }));
    });
  }
}
