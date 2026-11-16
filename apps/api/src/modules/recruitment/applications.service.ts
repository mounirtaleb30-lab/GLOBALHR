import {
  type Application,
  type Interview,
  type MyInterview,
  averageScore,
  type evaluationInputSchema,
  type interviewInputSchema,
  type moveApplicationSchema,
  type rejectApplicationSchema,
} from '@ghr/contracts';
import { type Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { NotificationsService } from '../notifications/index.js';
import { WorkflowService } from '../workflow/index.js';
import { involvementWhere } from './candidates.service.js';
import {
  MANAGE,
  audit,
  candidateName,
  isoDay,
  labelsOf,
  readSettings,
  recruitmentViolation,
  scorecardOf,
  stagesOf,
} from './recruitment-common.js';

const interviewInclude = {
  evaluations: {
    select: { userId: true, ratings: true, recommendation: true, comment: true, submittedAt: true },
    orderBy: { submittedAt: 'asc' },
  },
} as const satisfies Prisma.InterviewInclude;
type InterviewRow = Prisma.InterviewGetPayload<{ include: typeof interviewInclude }>;

export const applicationInclude = {
  candidate: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      locale: true,
      cvFileId: true,
      anonymizedAt: true,
    },
  },
  opening: {
    select: {
      id: true,
      title: true,
      reference: true,
      status: true,
      stages: true,
      scorecard: true,
      requisition: { select: { id: true, requestedBy: true } },
    },
  },
  events: { orderBy: { createdAt: 'asc' } },
  interviews: { include: interviewInclude, orderBy: { scheduledAt: 'asc' } },
  offers: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    include: { contractType: { select: { id: true, code: true, labels: true } } },
  },
} as const satisfies Prisma.JobApplicationInclude;
export type ApplicationRow = Prisma.JobApplicationGetPayload<{
  include: typeof applicationInclude;
}>;

/**
 * Candidatures (ADR-072) : pipeline (étapes de l'offre), refus motivé (e-mail au candidat
 * selon le paramétrage), entretiens planifiés avec leurs intervenants, évaluations
 * définitives selon la grille de l'offre. Accès : recruteurs ; le demandeur de la demande
 * (manager) et les intervenants en lecture — sans la proposition salariale.
 */
@Injectable()
export class ApplicationsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly notifications: NotificationsService,
    private readonly workflows: WorkflowService,
    private readonly cipher: TenantDataCipher,
  ) {}

  /** Candidature accessible à l'acteur (sinon introuvable : son existence n'est pas révélée) */
  async load(tx: TenantTransaction, id: string): Promise<ApplicationRow> {
    const actor = currentTenantActor();
    const a = await tx.jobApplication.findFirst({
      where: { id, ...(!actor.capabilities.has(MANAGE) && involvementWhere(actor.userId)) },
      include: applicationInclude,
    });
    if (!a) throw new ResourceNotFoundError();
    return a;
  }

  private assertManage() {
    if (!currentTenantActor().capabilities.has(MANAGE)) throw new ForbiddenError();
  }

  private async users(tx: TenantTransaction, ids: string[]) {
    const rows = await tx.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((u) => [u.id, u]));
  }

  private toInterview(
    i: InterviewRow,
    users: Map<string, { id: string; displayName: string }>,
  ): Interview {
    const me = currentTenantActor().userId;
    const user = (id: string) => users.get(id) ?? { id, displayName: '—' };
    return {
      id: i.id,
      stage: i.stageCode,
      scheduledAt: i.scheduledAt.toISOString(),
      durationMinutes: i.durationMinutes,
      location: i.location,
      interviewers: i.interviewerUserIds.map(user),
      status: i.status,
      evaluations: i.evaluations.map((e) => ({
        interviewer: user(e.userId),
        ratings: e.ratings as Record<string, number>,
        recommendation: e.recommendation,
        comment: e.comment,
        submittedAt: e.submittedAt.toISOString(),
      })),
      canEvaluate:
        i.status !== 'CANCELLED' &&
        i.interviewerUserIds.includes(me) &&
        !i.evaluations.some((e) => e.userId === me),
    };
  }

  async toDto(tx: TenantTransaction, a: ApplicationRow): Promise<Application> {
    const actor = currentTenantActor();
    const manage = actor.capabilities.has(MANAGE);
    const users = await this.users(tx, [
      ...a.interviews.flatMap((i) => [
        ...i.interviewerUserIds,
        ...i.evaluations.map((e) => e.userId),
      ]),
      ...a.events.flatMap((e) => (e.createdBy ? [e.createdBy] : [])),
    ]);
    const evaluations = a.interviews.flatMap((i) => i.evaluations);
    const recommendations: Record<string, number> = {};
    for (const e of evaluations)
      recommendations[e.recommendation] = (recommendations[e.recommendation] ?? 0) + 1;
    const o = a.offers[0];
    // Salaire proposé (C2) : recruteurs seulement
    const offer =
      o && manage
        ? {
            id: o.id,
            status: o.status,
            salary: Number(
              await this.cipher.decrypt(tx, actor.tenantId, o.salaryEnc, `job-offer:${o.id}`),
            ),
            currencyCode: o.currencyCode,
            startDate: isoDay(o.startDate),
            contractType: o.contractType
              ? {
                  id: o.contractType.id,
                  code: o.contractType.code,
                  labels: labelsOf(o.contractType.labels),
                }
              : null,
            probationEndDate: o.probationEndDate ? isoDay(o.probationEndDate) : null,
            conditions: o.conditions,
            decidedAt: o.decidedAt?.toISOString() ?? null,
            respondedAt: o.respondedAt?.toISOString() ?? null,
            createdAt: o.createdAt.toISOString(),
          }
        : null;
    return {
      id: a.id,
      candidate: {
        id: a.candidate.id,
        name: candidateName(a.candidate),
        email: a.candidate.email,
        phone: a.candidate.phone,
        hasCv: a.candidate.cvFileId !== null,
        anonymized: a.candidate.anonymizedAt !== null,
      },
      opening: {
        id: a.opening.id,
        title: a.opening.title,
        reference: a.opening.reference,
        status: a.opening.status,
      },
      stages: stagesOf(a.opening.stages),
      scorecard: scorecardOf(a.opening.scorecard),
      stage: a.stageCode,
      status: a.status,
      source: a.source,
      appliedAt: a.appliedAt.toISOString(),
      score: averageScore(evaluations.map((e) => e.ratings as Record<string, number>)),
      evaluations: evaluations.length,
      recommendations,
      offerStatus: o?.status ?? null,
      coverLetter: a.coverLetter,
      rejectionReason: a.rejectionReason,
      events: a.events.map((e) => ({
        at: e.createdAt.toISOString(),
        kind: e.kind,
        stage: e.stageCode,
        comment: e.comment,
        by: e.createdBy ? (users.get(e.createdBy)?.displayName ?? null) : null,
      })),
      interviews: a.interviews.map((i) => this.toInterview(i, users)),
      offer,
      employeeId: a.employeeId,
      canManage: manage,
    };
  }

  get(id: string): Promise<Application> {
    return this.db.run(async (tx) => this.toDto(tx, await this.load(tx, id)));
  }

  private reload(tx: TenantTransaction, id: string) {
    return this.load(tx, id).then((a) => this.toDto(tx, a));
  }

  private event(
    tx: TenantTransaction,
    applicationId: string,
    kind: string,
    stageCode: string | null,
    comment: string | null = null,
  ) {
    const actor = currentTenantActor();
    return tx.applicationEvent.create({
      data: {
        tenantId: actor.tenantId,
        applicationId,
        kind,
        stageCode,
        comment,
        createdBy: actor.userId,
      },
    });
  }

  /** Candidature en cours, modifiable par un recruteur */
  private async active(tx: TenantTransaction, id: string): Promise<ApplicationRow> {
    this.assertManage();
    const a = await this.load(tx, id);
    if (a.status !== 'ACTIVE')
      throw recruitmentViolation('APPLICATION_CLOSED', 'This application is closed.', 409);
    if (a.candidate.anonymizedAt)
      throw recruitmentViolation('CANDIDATE_ANONYMIZED', 'This candidate was anonymized.', 409);
    return a;
  }

  /** Changement d'étape : jamais directement vers « embauché » (passe par la conversion) */
  move(id: string, input: z.output<typeof moveApplicationSchema>): Promise<Application> {
    return this.db.run(async (tx) => {
      const a = await this.active(tx, id);
      const stages = stagesOf(a.opening.stages);
      const target = stages.findIndex((s) => s.code === input.stage);
      if (target < 0 || stages[target]!.kind === 'HIRED')
        throw recruitmentViolation('STAGE_UNKNOWN', 'Unknown or reserved stage.');
      if (input.stage === a.stageCode) return this.toDto(tx, a);
      const furthest = stages.findIndex((s) => s.code === a.furthestStage);
      await tx.jobApplication.update({
        where: { id },
        data: { stageCode: input.stage, ...(target > furthest && { furthestStage: input.stage }) },
      });
      await this.event(tx, id, 'MOVED', input.stage, input.comment);
      await audit(
        tx,
        'recruitment.application_moved',
        { type: 'job_application', id },
        {
          from: a.stageCode,
          to: input.stage,
        },
      );
      return this.reload(tx, id);
    });
  }

  /** Refus motivé : entretiens prévus et proposition en cours annulés, e-mail au candidat */
  reject(id: string, input: z.output<typeof rejectApplicationSchema>): Promise<Application> {
    return this.db.run(async (tx) => {
      const a = await this.active(tx, id);
      const offer = a.offers[0];
      if (offer?.status === 'ACCEPTED')
        throw recruitmentViolation('OFFER_WRONG_STATUS', 'The candidate accepted the offer.', 409);
      if (offer && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(offer.status)) {
        if (offer.status === 'PENDING_APPROVAL' && offer.workflowInstanceId)
          await this.workflows.cancel(tx, offer.workflowInstanceId);
        await tx.jobOffer.update({ where: { id: offer.id }, data: { status: 'CANCELLED' } });
      }
      await tx.interview.updateMany({
        where: { applicationId: id, status: 'PLANNED' },
        data: { status: 'CANCELLED' },
      });
      await tx.jobApplication.update({
        where: { id },
        data: { status: 'REJECTED', rejectionReason: input.reason, rejectedAt: new Date() },
      });
      await this.event(tx, id, 'REJECTED', a.stageCode, input.reason);
      await audit(
        tx,
        'recruitment.application_rejected',
        { type: 'job_application', id },
        { stage: a.stageCode },
      );
      const settings = await readSettings(tx);
      if (input.notify && settings.notifyCandidates && a.candidate.email)
        await this.notifications.emailExternal(tx, {
          eventType: 'recruitment.application_rejected',
          to: {
            email: a.candidate.email,
            name: candidateName(a.candidate),
            locale: a.candidate.locale,
          },
          values: { openingTitle: a.opening.title },
          dedupKey: `recruitment.application_rejected:${id}`,
        });
      return this.reload(tx, id);
    });
  }

  // ---- Entretiens ----------------------------------------------------------------------
  scheduleInterview(
    id: string,
    input: z.output<typeof interviewInputSchema>,
  ): Promise<Application> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const a = await this.active(tx, id);
      if (!stagesOf(a.opening.stages).some((s) => s.code === input.stage && s.kind !== 'HIRED'))
        throw recruitmentViolation('STAGE_UNKNOWN', 'Unknown stage.');
      const ids = [...new Set(input.interviewerUserIds)];
      const users = await tx.user.findMany({
        where: { id: { in: ids }, status: 'ACTIVE' },
        select: { id: true },
      });
      if (users.length !== ids.length) throw new ResourceNotFoundError('Unknown interviewer.');
      const interview = await tx.interview.create({
        data: {
          tenantId: actor.tenantId,
          applicationId: id,
          stageCode: input.stage,
          scheduledAt: new Date(input.scheduledAt),
          durationMinutes: input.durationMinutes,
          location: input.location,
          interviewerUserIds: ids,
          createdBy: actor.userId,
        },
      });
      await this.event(tx, id, 'INTERVIEW_SCHEDULED', input.stage);
      await audit(
        tx,
        'recruitment.interview_scheduled',
        { type: 'interview', id: interview.id },
        {
          applicationId: id,
          interviewers: ids.length,
        },
      );
      await this.notifications.notify(tx, {
        eventType: 'recruitment.interview_scheduled',
        recipients: ids,
        exclude: [actor.userId],
        values: {
          candidateName: candidateName(a.candidate),
          openingTitle: a.opening.title,
          scheduledAt: { datetime: input.scheduledAt },
        },
        link: `/app/recruitment/applications/${id}`,
        entity: { type: 'interview', id: interview.id },
        dedupKey: `recruitment.interview_scheduled:${interview.id}`,
      });
      return this.reload(tx, id);
    });
  }

  cancelInterview(id: string, interviewId: string): Promise<Application> {
    return this.db.run(async (tx) => {
      await this.active(tx, id);
      const i = await tx.interview.findFirst({ where: { id: interviewId, applicationId: id } });
      if (!i) throw new ResourceNotFoundError();
      if (i.status !== 'PLANNED')
        throw recruitmentViolation(
          'INTERVIEW_CANCELLED',
          'This interview can no longer be cancelled.',
          409,
        );
      await tx.interview.update({ where: { id: interviewId }, data: { status: 'CANCELLED' } });
      await this.event(tx, id, 'INTERVIEW_CANCELLED', i.stageCode);
      await audit(
        tx,
        'recruitment.interview_cancelled',
        { type: 'interview', id: interviewId },
        {},
      );
      return this.reload(tx, id);
    });
  }

  /**
   * Évaluation d'un intervenant (définitive) : chaque critère de la grille noté de 1 à 5 ;
   * l'entretien est terminé quand tous les intervenants ont évalué.
   */
  evaluate(
    interviewId: string,
    input: z.output<typeof evaluationInputSchema>,
  ): Promise<Application> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const i = await tx.interview.findUnique({
        where: { id: interviewId },
        include: {
          evaluations: { select: { userId: true } },
          application: {
            select: { id: true, status: true, opening: { select: { scorecard: true } } },
          },
        },
      });
      if (!i || !i.interviewerUserIds.includes(actor.userId)) {
        if (i && actor.capabilities.has(MANAGE))
          throw recruitmentViolation('NOT_INTERVIEWER', 'Only an interviewer can evaluate.', 403);
        throw new ResourceNotFoundError();
      }
      if (i.status === 'CANCELLED' || i.application.status !== 'ACTIVE')
        throw recruitmentViolation('INTERVIEW_CANCELLED', 'This interview was cancelled.', 409);
      if (i.evaluations.some((e) => e.userId === actor.userId))
        throw recruitmentViolation('NOT_INTERVIEWER', 'You already evaluated this interview.', 409);
      const keys = scorecardOf(i.application.opening.scorecard).map((c) => c.key);
      const given = Object.keys(input.ratings);
      if (given.length !== keys.length || keys.some((k) => !given.includes(k)))
        throw recruitmentViolation('SETTINGS_INVALID', 'Rate every criterion of the scorecard.');
      await tx.interviewEvaluation.create({
        data: {
          tenantId: actor.tenantId,
          interviewId,
          userId: actor.userId,
          ratings: input.ratings,
          recommendation: input.recommendation,
          comment: input.comment,
        },
      });
      if (i.evaluations.length + 1 >= i.interviewerUserIds.length)
        await tx.interview.update({ where: { id: interviewId }, data: { status: 'DONE' } });
      await audit(
        tx,
        'recruitment.interview_evaluated',
        { type: 'interview', id: interviewId },
        {
          recommendation: input.recommendation,
        },
      );
      return this.reload(tx, i.application.id);
    });
  }

  /** Mes entretiens (intervenant) : à venir et à évaluer */
  myInterviews(): Promise<MyInterview[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const rows = await tx.interview.findMany({
        where: {
          interviewerUserIds: { has: actor.userId },
          status: { not: 'CANCELLED' },
          application: { status: 'ACTIVE' },
        },
        include: {
          ...interviewInclude,
          application: {
            select: {
              id: true,
              candidate: { select: { firstName: true, lastName: true } },
              opening: { select: { title: true } },
            },
          },
        },
        orderBy: { scheduledAt: 'asc' },
        take: 200,
      });
      const users = await this.users(
        tx,
        rows.flatMap((i) => [...i.interviewerUserIds, ...i.evaluations.map((e) => e.userId)]),
      );
      return rows.map((i) => ({
        ...this.toInterview(i, users),
        applicationId: i.application.id,
        candidateName: candidateName(i.application.candidate),
        openingTitle: i.application.opening.title,
      }));
    });
  }
}
