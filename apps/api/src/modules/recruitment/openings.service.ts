import {
  type ApplicationCard,
  type CareersPage,
  type Opening,
  type PublicOpening,
  averageScore,
  type openingInputSchema,
  type updateOpeningSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import {
  MANAGE,
  audit,
  candidateName,
  conflictOn,
  nextReference,
  readSettings,
  recruitmentViolation,
  scorecardOf,
  stagesOf,
} from './recruitment-common.js';

const include = {
  requisition: { select: { id: true, reference: true, title: true, requestedBy: true } },
  company: { select: { id: true, code: true, legalName: true, tradeName: true } },
  applications: { select: { stageCode: true, status: true } },
} as const;
type Row = Prisma.JobOpeningGetPayload<{ include: typeof include }>;

/**
 * Offres d'emploi (ADR-072) : créées depuis une demande approuvée (pipeline et grille du
 * client copiés), publiées sur la page carrière publique si elles sont publiques, closes.
 * Le demandeur de la demande (manager recruteur) suit le pipeline en lecture.
 */
@Injectable()
export class OpeningsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly prisma: PrismaService,
    private readonly capabilities: CapabilityService,
  ) {}

  private toOpening(o: Row): Opening {
    const actor = currentTenantActor();
    const counts: Record<string, number> = {};
    for (const a of o.applications) {
      const key = a.status === 'ACTIVE' ? a.stageCode : a.status;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return {
      id: o.id,
      reference: o.reference,
      requisition: {
        id: o.requisition.id,
        reference: o.requisition.reference,
        title: o.requisition.title,
      },
      company: {
        id: o.company.id,
        code: o.company.code,
        name: o.company.tradeName ?? o.company.legalName,
      },
      title: o.title,
      description: o.description,
      location: o.location,
      contractLabel: o.contractLabel,
      isPublic: o.isPublic,
      status: o.status,
      stages: stagesOf(o.stages),
      scorecard: scorecardOf(o.scorecard),
      publishedAt: o.publishedAt?.toISOString() ?? null,
      closedAt: o.closedAt?.toISOString() ?? null,
      counts,
      canManage: actor.capabilities.has(MANAGE),
    };
  }

  /** Recruteurs : toutes ; demandeur : les offres de ses demandes */
  list(): Promise<Opening[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) =>
      (
        await tx.jobOpening.findMany({
          where: actor.capabilities.has(MANAGE)
            ? {}
            : { requisition: { requestedBy: actor.userId } },
          include,
          orderBy: { createdAt: 'desc' },
          take: 500,
        })
      ).map((o) => this.toOpening(o)),
    );
  }

  async load(tx: TenantTransaction, id: string): Promise<Row> {
    const actor = currentTenantActor();
    const o = await tx.jobOpening.findUnique({ where: { id }, include });
    if (!o || (!actor.capabilities.has(MANAGE) && o.requisition.requestedBy !== actor.userId))
      throw new ResourceNotFoundError();
    return o;
  }

  get(id: string): Promise<Opening> {
    return this.db.run(async (tx) => this.toOpening(await this.load(tx, id)));
  }

  private assertManage() {
    if (!currentTenantActor().capabilities.has(MANAGE)) throw new ForbiddenError();
  }

  create(input: z.output<typeof openingInputSchema>): Promise<Opening> {
    const actor = currentTenantActor();
    this.assertManage();
    return this.db.run(async (tx) => {
      const r = await tx.jobRequisition.findUnique({
        where: { id: input.requisitionId },
        select: { id: true, status: true, companyId: true },
      });
      if (!r) throw new ResourceNotFoundError('Unknown requisition.');
      if (r.status !== 'APPROVED')
        throw recruitmentViolation(
          'REQUISITION_NOT_APPROVED',
          'The requisition is not approved.',
          409,
        );
      const settings = await readSettings(tx);
      const id = uuidv7();
      for (let attempt = 0; ; attempt++) {
        try {
          await tx.jobOpening.create({
            data: {
              id,
              tenantId: actor.tenantId,
              reference: await nextReference(tx, 'OFF'),
              requisitionId: r.id,
              companyId: r.companyId,
              title: input.title,
              description: input.description,
              location: input.location,
              contractLabel: input.contractLabel,
              isPublic: input.isPublic,
              stages: settings.stages as unknown as Prisma.InputJsonValue,
              scorecard: settings.scorecard as unknown as Prisma.InputJsonValue,
              createdBy: actor.userId,
            },
          });
          break;
        } catch (e) {
          if (!conflictOn(e) || attempt > 3) throw e;
        }
      }
      await audit(
        tx,
        'recruitment.opening_created',
        { type: 'job_opening', id },
        { title: input.title },
      );
      return this.toOpening(await this.load(tx, id));
    });
  }

  update(id: string, input: z.output<typeof updateOpeningSchema>): Promise<Opening> {
    this.assertManage();
    return this.db.run(async (tx) => {
      const o = await this.load(tx, id);
      if (o.status === 'CLOSED')
        throw recruitmentViolation('OPENING_CLOSED', 'This opening is closed.', 409);
      await tx.jobOpening.update({ where: { id }, data: input });
      await audit(tx, 'recruitment.opening_updated', { type: 'job_opening', id }, input);
      return this.toOpening(await this.load(tx, id));
    });
  }

  setStatus(id: string, status: 'PUBLISHED' | 'CLOSED'): Promise<Opening> {
    this.assertManage();
    return this.db.run(async (tx) => {
      const o = await this.load(tx, id);
      if (o.status === 'CLOSED')
        throw recruitmentViolation('OPENING_CLOSED', 'This opening is closed.', 409);
      if (status === 'PUBLISHED') {
        const r = await tx.jobRequisition.findUniqueOrThrow({
          where: { id: o.requisitionId },
          select: { status: true },
        });
        if (r.status !== 'APPROVED')
          throw recruitmentViolation(
            'REQUISITION_CLOSED',
            'The requisition is no longer open.',
            409,
          );
      }
      await tx.jobOpening.update({
        where: { id },
        data:
          status === 'PUBLISHED'
            ? { status, publishedAt: o.publishedAt ?? new Date() }
            : { status, closedAt: new Date() },
      });
      await audit(
        tx,
        `recruitment.opening_${status === 'PUBLISHED' ? 'published' : 'closed'}`,
        { type: 'job_opening', id },
        {},
      );
      return this.toOpening(await this.load(tx, id));
    });
  }

  /** Pipeline : candidatures de l'offre, avec note moyenne et recommandations */
  pipeline(id: string): Promise<ApplicationCard[]> {
    return this.db.run(async (tx) => {
      await this.load(tx, id);
      const rows = await tx.jobApplication.findMany({
        where: { openingId: id },
        include: {
          candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
          interviews: {
            select: { evaluations: { select: { ratings: true, recommendation: true } } },
          },
          offers: { select: { status: true }, orderBy: { createdAt: 'desc' }, take: 1 },
        },
        orderBy: { appliedAt: 'asc' },
      });
      return rows.map((a) => {
        const evaluations = a.interviews.flatMap((i) => i.evaluations);
        const recommendations: Record<string, number> = {};
        for (const e of evaluations)
          recommendations[e.recommendation] = (recommendations[e.recommendation] ?? 0) + 1;
        return {
          id: a.id,
          candidate: {
            id: a.candidate.id,
            name: candidateName(a.candidate),
            email: a.candidate.email,
          },
          stage: a.stageCode,
          status: a.status,
          source: a.source,
          appliedAt: a.appliedAt.toISOString(),
          score: averageScore(evaluations.map((e) => e.ratings as Record<string, number>)),
          evaluations: evaluations.length,
          recommendations,
          offerStatus: a.offers[0]?.status ?? null,
        };
      });
    });
  }

  // ---- Page carrière publique ----------------------------------------------------------
  /** Client de la page carrière : actif, module sous licence, page activée */
  async careersTenant(slug: string): Promise<{ id: string; name: string }> {
    const tenant = await this.prisma.client.tenant.findUnique({
      where: { slug },
      select: { id: true, name: true, status: true },
    });
    if (
      !tenant ||
      tenant.status !== 'ACTIVE' ||
      !(await this.capabilities.modules(tenant.id)).has('recruitment')
    )
      throw new ResourceNotFoundError();
    return tenant;
  }

  /** Exécute `fn` dans le contexte du client de la page carrière (aucun utilisateur) */
  inCareers<T>(tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    const context = RequestContext.get();
    return RequestContext.run(
      {
        requestId: context?.requestId ?? randomUUID(),
        ...(context?.ip && { ip: context.ip }),
        tenantId,
      },
      () => this.db.run(fn),
    );
  }

  private toPublic(o: Prisma.JobOpeningGetPayload<{ include: { company: true } }>): PublicOpening {
    return {
      id: o.id,
      reference: o.reference,
      title: o.title,
      description: o.description,
      location: o.location,
      contractLabel: o.contractLabel,
      company: o.company.tradeName ?? o.company.legalName,
      publishedAt: (o.publishedAt ?? o.createdAt).toISOString(),
    };
  }

  async careers(slug: string): Promise<CareersPage> {
    const tenant = await this.careersTenant(slug);
    return this.inCareers(tenant.id, async (tx) => {
      const settings = await readSettings(tx);
      if (!settings.careersEnabled)
        throw recruitmentViolation('CAREERS_DISABLED', 'No careers page.', 404);
      const rows = await tx.jobOpening.findMany({
        where: { status: 'PUBLISHED', isPublic: true },
        include: { company: true },
        orderBy: { publishedAt: 'desc' },
        take: 200,
      });
      return {
        tenantName: tenant.name,
        intro: settings.careersIntro,
        openings: rows.map((o) => this.toPublic(o)),
      };
    });
  }

  async publicOpening(slug: string, id: string): Promise<PublicOpening> {
    const tenant = await this.careersTenant(slug);
    return this.inCareers(tenant.id, async (tx) => {
      const settings = await readSettings(tx);
      if (!settings.careersEnabled) throw new ResourceNotFoundError();
      const o = await tx.jobOpening.findFirst({
        where: { id, status: 'PUBLISHED', isPublic: true },
        include: { company: true },
      });
      if (!o) throw new ResourceNotFoundError();
      return this.toPublic(o);
    });
  }
}
