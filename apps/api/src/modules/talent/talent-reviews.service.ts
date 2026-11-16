import {
  ErrorCode,
  type PotentialCriterion,
  type ProposeAssessment,
  type TalentAssessment,
  type TalentSession,
  type calibrateAssessmentSchema,
  nineBox,
  performanceFromRating,
  potentialFromCriteria,
  type talentSessionInputSchema,
  type updateTalentSessionSchema,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { NotificationsService } from '../notifications/index.js';
import { managersOfEmployment } from '../workflow/index.js';
import {
  audit,
  currentAt,
  currentPlacementLabels,
  employmentSelect,
  isoDay,
  labelsOf,
  talentViolation,
  toDay,
  toPerson,
  utcToday,
} from './talent-common.js';
import { TalentSettingsService } from './talent-settings.service.js';

const MANAGE = 'talent.review:manage' as const;
type SessionRow = Prisma.TalentReviewSessionGetPayload<object>;

const assessmentInclude = {
  session: {
    select: { id: true, name: true, status: true, criteria: true, committeeUserIds: true },
  },
  employment: { select: employmentSelect() },
  review: { select: { id: true, overallRating: true, campaign: { select: { labels: true } } } },
} as const;
type AssessmentRow = Prisma.TalentAssessmentGetPayload<{ include: typeof assessmentInclude }>;

/**
 * Revues des talents par comité (ADR-070) : préparation → propositions des managers →
 * calibrage par le comité → clôture (figée par la base). Personne ne propose ni ne calibre son
 * propre positionnement ; la performance est reprise de l'appréciation du dernier entretien
 * terminé (ajustable avec justification), le potentiel est noté sur les critères du client.
 */
@Injectable()
export class TalentReviewsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly settings: TalentSettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  private canManage() {
    return currentTenantActor().capabilities.has(MANAGE);
  }

  private async loadSession(tx: TenantTransaction, id: string) {
    const s = await tx.talentReviewSession.findUnique({ where: { id } });
    if (!s) throw new ResourceNotFoundError();
    return s;
  }

  /** Accès à une session : pilote, membre du comité ou proposeur d'au moins un collaborateur */
  private async access(tx: TenantTransaction, s: SessionRow) {
    const actor = currentTenantActor();
    const manage = this.canManage();
    const committee = s.committeeUserIds.includes(actor.userId);
    const proposer =
      manage || committee
        ? false
        : (await tx.talentAssessment.count({
            where: { sessionId: s.id, proposerUserId: actor.userId },
          })) > 0;
    if (!manage && !committee && !proposer) throw new ResourceNotFoundError();
    return { manage, committee, proposer, calibrate: manage || committee };
  }

  private async toSession(tx: TenantTransaction, s: SessionRow): Promise<TalentSession> {
    const actor = currentTenantActor();
    const [companies, orgUnit, users, counts, settings] = await Promise.all([
      tx.company.findMany({
        where: { id: { in: s.companyIds } },
        select: { id: true, code: true, legalName: true, tradeName: true },
        orderBy: { code: 'asc' },
      }),
      s.orgUnitId
        ? tx.organizationalUnit.findUnique({
            where: { id: s.orgUnitId },
            select: {
              id: true,
              versions: { where: currentAt(utcToday()), take: 1, select: { labels: true } },
            },
          })
        : null,
      tx.user.findMany({
        where: { id: { in: s.committeeUserIds } },
        select: { id: true, displayName: true },
      }),
      tx.talentAssessment.groupBy({
        by: ['status'],
        where: { sessionId: s.id },
        _count: { _all: true },
      }),
      s.criteria ? null : this.settings.read(tx),
    ]);
    const count = (st: string) => counts.find((c) => c.status === st)?._count._all ?? 0;
    const manage = this.canManage();
    const committee = s.committeeUserIds.includes(actor.userId);
    return {
      id: s.id,
      name: s.name,
      year: s.year,
      companies: companies.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.tradeName ?? c.legalName,
      })),
      orgUnit: orgUnit
        ? { id: orgUnit.id, labels: labelsOf(orgUnit.versions[0]?.labels ?? { fr: '—' }) }
        : null,
      dueDate: s.dueDate ? isoDay(s.dueDate) : null,
      status: s.status,
      committee: users,
      criteria:
        (s.criteria as unknown as PotentialCriterion[] | null) ??
        settings!.criteria.filter((c) => c.isActive),
      counts: {
        total: counts.reduce((a, c) => a + c._count._all, 0),
        proposed: count('PROPOSED'),
        calibrated: count('CALIBRATED'),
      },
      launchedAt: s.launchedAt?.toISOString() ?? null,
      closedAt: s.closedAt?.toISOString() ?? null,
      canManage: manage,
      canCalibrate: manage || committee,
    };
  }

  // ---- Sessions ------------------------------------------------------------------------
  /** Pilote : toutes ; sinon celles où l'on siège au comité ou propose au moins une personne */
  list(): Promise<TalentSession[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const rows = await tx.talentReviewSession.findMany({
        where: this.canManage()
          ? {}
          : {
              OR: [
                { committeeUserIds: { has: actor.userId } },
                { assessments: { some: { proposerUserId: actor.userId } } },
              ],
            },
        orderBy: [{ year: 'desc' }, { createdAt: 'desc' }],
        take: 200,
      });
      const out: TalentSession[] = [];
      for (const s of rows) out.push(await this.toSession(tx, s));
      return out;
    });
  }

  get(id: string): Promise<TalentSession> {
    return this.db.run(async (tx) => {
      const s = await this.loadSession(tx, id);
      await this.access(tx, s);
      return this.toSession(tx, s);
    });
  }

  private async checkRefs(
    tx: TenantTransaction,
    p: { companyIds: string[]; orgUnitId: string | null; committeeUserIds: string[] },
  ) {
    const companies = await tx.company.count({ where: { id: { in: p.companyIds } } });
    if (companies !== new Set(p.companyIds).size)
      throw new BusinessRuleError(ErrorCode.VALIDATION_FAILED, 'Unknown company.', 400);
    if (p.orgUnitId) {
      const unit = await tx.organizationalUnit.findUnique({
        where: { id: p.orgUnitId },
        select: { companyId: true },
      });
      if (!unit || !p.companyIds.includes(unit.companyId))
        throw talentViolation('COMPANY_MISMATCH', 'The unit must belong to a selected company.');
    }
    const users = await tx.user.count({
      where: { id: { in: p.committeeUserIds }, status: 'ACTIVE' },
    });
    if (users !== new Set(p.committeeUserIds).size)
      throw new BusinessRuleError(
        ErrorCode.VALIDATION_FAILED,
        'Unknown or inactive committee member.',
        400,
      );
  }

  create(input: z.output<typeof talentSessionInputSchema>): Promise<TalentSession> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await this.checkRefs(tx, input);
      const s = await tx.talentReviewSession.create({
        data: {
          tenantId: actor.tenantId,
          name: input.name,
          year: input.year,
          companyIds: [...new Set(input.companyIds)],
          orgUnitId: input.orgUnitId,
          dueDate: input.dueDate ? toDay(input.dueDate) : null,
          committeeUserIds: [...new Set(input.committeeUserIds)],
          createdBy: actor.userId,
        },
      });
      await audit(tx, 'talent.session_created', { type: 'talent_review_session', id: s.id }, input);
      return this.toSession(tx, s);
    });
  }

  update(id: string, input: z.output<typeof updateTalentSessionSchema>): Promise<TalentSession> {
    return this.db.run(async (tx) => {
      const s = await this.loadSession(tx, id);
      if (s.status === 'CLOSED')
        throw talentViolation('SESSION_CLOSED', 'This talent review is closed.', 409);
      // Population et critères figés au lancement ; le comité peut évoluer jusqu'à la clôture
      const populationChange =
        input.companyIds !== undefined || input.orgUnitId !== undefined || input.year !== undefined;
      if (s.status !== 'DRAFT' && populationChange)
        throw talentViolation('SESSION_NOT_DRAFT', 'The population is frozen at launch.', 409);
      const merged = {
        companyIds: input.companyIds ?? s.companyIds,
        orgUnitId: input.orgUnitId === undefined ? s.orgUnitId : input.orgUnitId,
        committeeUserIds: input.committeeUserIds ?? s.committeeUserIds,
      };
      await this.checkRefs(tx, merged);
      const updated = await tx.talentReviewSession.update({
        where: { id },
        data: {
          ...(input.name && { name: input.name }),
          ...(input.year && { year: input.year }),
          ...(input.dueDate !== undefined && {
            dueDate: input.dueDate ? toDay(input.dueDate) : null,
          }),
          companyIds: [...new Set(merged.companyIds)],
          orgUnitId: merged.orgUnitId,
          committeeUserIds: [...new Set(merged.committeeUserIds)],
        },
      });
      await audit(tx, 'talent.session_updated', { type: 'talent_review_session', id }, input);
      return this.toSession(tx, updated);
    });
  }

  /** Population : contrats en cours des sociétés (et de l'unité, sous-unités comprises) */
  private async population(tx: TenantTransaction, s: SessionRow) {
    const today = utcToday();
    return tx.employment.findMany({
      where: {
        companyId: { in: s.companyIds },
        hireDate: { lte: today },
        OR: [{ terminationDate: null }, { terminationDate: { gt: today } }],
        ...(s.orgUnitId && {
          assignments: {
            some: {
              ...currentAt(today),
              orgUnit: { ancestors: { some: { ancestorId: s.orgUnitId } } },
            },
          },
        }),
      },
      select: { id: true, employee: { select: { userId: true } } },
    });
  }

  /** Lancement : un positionnement par personne, proposeur = manager N+1, chacun prévenu */
  launch(id: string): Promise<TalentSession> {
    const actor = currentTenantActor();
    return this.db.run(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM talent_review_sessions WHERE id = ${id}::uuid FOR UPDATE`;
        const s = await this.loadSession(tx, id);
        if (s.status !== 'DRAFT')
          throw talentViolation(
            'SESSION_NOT_DRAFT',
            'This talent review is already launched.',
            409,
          );
        const people = await this.population(tx, s);
        if (!people.length)
          throw talentViolation('NO_ELIGIBLE_EMPLOYEE', 'Nobody is concerned by this review.');
        const criteria = (await this.settings.read(tx)).criteria.filter((c) => c.isActive);
        // Dernier entretien terminé de chacun : performance proposée d'office
        const reviews = await tx.review.findMany({
          where: { employmentId: { in: people.map((p) => p.id) }, status: 'COMPLETED' },
          select: { id: true, employmentId: true, overallRating: true },
          orderBy: { completedAt: 'desc' },
        });
        const lastReview = new Map<string, (typeof reviews)[number]>();
        for (const r of reviews)
          if (!lastReview.has(r.employmentId)) lastReview.set(r.employmentId, r);
        const today = utcToday();
        const rows: Prisma.TalentAssessmentCreateManyInput[] = [];
        for (const p of people) {
          const manager = (await managersOfEmployment(tx, p.id, 1, today))[0] ?? null;
          const review = lastReview.get(p.id);
          rows.push({
            id: uuidv7(),
            tenantId: actor.tenantId,
            sessionId: s.id,
            employmentId: p.id,
            // Personne ne propose son propre positionnement
            proposerUserId: manager && manager !== p.employee.userId ? manager : null,
            reviewId: review?.id ?? null,
            reviewRating: review?.overallRating ?? null,
            suggestedPerformance: performanceFromRating(review?.overallRating),
          });
        }
        await tx.talentAssessment.createMany({ data: rows });
        const updated = await tx.talentReviewSession.update({
          where: { id },
          data: {
            status: 'PROPOSALS',
            criteria: criteria as unknown as Prisma.InputJsonValue,
            launchedAt: new Date(),
            launchedBy: actor.userId,
          },
        });
        const perProposer = new Map<string, number>();
        for (const r of rows)
          if (r.proposerUserId)
            perProposer.set(r.proposerUserId, (perProposer.get(r.proposerUserId) ?? 0) + 1);
        for (const [userId, count] of perProposer) {
          await this.notifications.notify(tx, {
            eventType: 'talent.proposal_requested',
            recipients: [userId],
            values: {
              sessionName: s.name,
              year: String(s.year),
              count: String(count),
              dueDate: s.dueDate ? { date: isoDay(s.dueDate) } : null,
            },
            link: `/app/talent/sessions/${s.id}`,
            entity: { type: 'talent_review_session', id: s.id },
            dedupKey: `talent.proposal_requested:${s.id}`,
          });
        }
        await audit(
          tx,
          'talent.session_launched',
          { type: 'talent_review_session', id },
          {
            assessments: rows.length,
            withoutProposer: rows.filter((r) => !r.proposerUserId).length,
          },
        );
        return this.toSession(tx, updated);
      },
      { timeoutMs: 60_000 },
    );
  }

  startCalibration(id: string): Promise<TalentSession> {
    return this.db.run(async (tx) => {
      const s = await this.loadSession(tx, id);
      if (s.status !== 'PROPOSALS')
        throw talentViolation('WRONG_STEP', `The review is at step ${s.status}.`, 409);
      const updated = await tx.talentReviewSession.update({
        where: { id },
        data: { status: 'CALIBRATION', calibrationStartedAt: new Date() },
      });
      await audit(tx, 'talent.calibration_started', { type: 'talent_review_session', id }, {});
      return this.toSession(tx, updated);
    });
  }

  /**
   * Clôture : les propositions non calibrées sont retenues telles quelles ; les personnes sans
   * proposition n'ont pas de positionnement. Ensuite tout est figé (trigger).
   */
  close(id: string): Promise<TalentSession> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await tx.$queryRaw`SELECT id FROM talent_review_sessions WHERE id = ${id}::uuid FOR UPDATE`;
      const s = await this.loadSession(tx, id);
      if (s.status !== 'CALIBRATION')
        throw talentViolation('WRONG_STEP', 'Start the calibration before closing.', 409);
      const now = new Date();
      const proposed = await tx.talentAssessment.findMany({
        where: { sessionId: id, status: 'PROPOSED' },
        select: { id: true, proposedPerformance: true, proposedPotential: true },
      });
      for (const a of proposed) {
        await tx.talentAssessment.update({
          where: { id: a.id },
          data: {
            status: 'CALIBRATED',
            finalPerformance: a.proposedPerformance,
            finalPotential: a.proposedPotential,
            calibratedAt: now,
            calibratedBy: actor.userId,
          },
        });
      }
      const updated = await tx.talentReviewSession.update({
        where: { id },
        data: { status: 'CLOSED', closedAt: now, closedBy: actor.userId },
      });
      await audit(
        tx,
        'talent.session_closed',
        { type: 'talent_review_session', id },
        {
          keptAsProposed: proposed.length,
        },
      );
      return this.toSession(tx, updated);
    });
  }

  // ---- Positionnements -----------------------------------------------------------------
  private async loadAssessment(tx: TenantTransaction, id: string) {
    const a = await tx.talentAssessment.findUnique({ where: { id }, include: assessmentInclude });
    if (!a) throw new ResourceNotFoundError();
    return a;
  }

  private async toAssessments(
    tx: TenantTransaction,
    rows: AssessmentRow[],
    can: { manage: boolean; committee: boolean },
  ): Promise<TalentAssessment[]> {
    const actor = currentTenantActor();
    const labels = await currentPlacementLabels(
      tx,
      rows.map((r) => r.employmentId),
    );
    const proposers = await tx.user.findMany({
      where: {
        id: { in: [...new Set(rows.map((r) => r.proposerUserId).filter((v) => !!v))] as string[] },
      },
      select: { id: true, displayName: true },
    });
    return rows.map((a) => {
      const own = a.employment.employee.userId === actor.userId;
      const performance = a.finalPerformance ?? a.proposedPerformance;
      const potential = a.finalPotential ?? a.proposedPotential;
      const l = labels.get(a.employmentId);
      return {
        id: a.id,
        sessionId: a.sessionId,
        sessionName: a.session.name,
        sessionStatus: a.session.status,
        person: toPerson(a.employment),
        jobLabels: l?.jobLabels ?? null,
        orgUnitLabels: l?.orgUnitLabels ?? null,
        proposer: proposers.find((p) => p.id === a.proposerUserId) ?? null,
        status: a.status,
        review: a.review
          ? {
              id: a.review.id,
              rating: a.reviewRating ?? a.review.overallRating ?? 0,
              campaignName: labelsOf(a.review.campaign.labels)['fr'] ?? '',
            }
          : null,
        suggestedPerformance: a.suggestedPerformance as 1 | 2 | 3 | null,
        performanceOverride: a.performanceOverride as 1 | 2 | 3 | null,
        overrideReason: a.overrideReason,
        criteriaScores: (a.criteriaScores as Record<string, 1 | 2 | 3> | null) ?? null,
        proposedPerformance: a.proposedPerformance as 1 | 2 | 3 | null,
        proposedPotential: a.proposedPotential as 1 | 2 | 3 | null,
        flightRisk: a.flightRisk,
        departureImpact: a.departureImpact,
        comment: a.comment,
        finalPerformance: a.finalPerformance as 1 | 2 | 3 | null,
        finalPotential: a.finalPotential as 1 | 2 | 3 | null,
        box: performance && potential ? nineBox(performance, potential) : null,
        calibrationComment: a.calibrationComment,
        calibratedAt: a.calibratedAt?.toISOString() ?? null,
        canPropose:
          !own &&
          a.session.status === 'PROPOSALS' &&
          (can.manage || a.proposerUserId === actor.userId),
        canCalibrate:
          !own &&
          a.session.status === 'CALIBRATION' &&
          a.status !== 'PENDING' &&
          (can.manage || can.committee),
      };
    });
  }

  /** Pilote et comité : toute la session ; proposeur : les personnes qu'il positionne */
  assessments(sessionId: string): Promise<TalentAssessment[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const s = await this.loadSession(tx, sessionId);
      const access = await this.access(tx, s);
      const rows = await tx.talentAssessment.findMany({
        where: {
          sessionId,
          ...(!access.manage && !access.committee && { proposerUserId: actor.userId }),
        },
        include: assessmentInclude,
        orderBy: { createdAt: 'asc' },
      });
      return this.toAssessments(tx, rows, access);
    });
  }

  private async one(tx: TenantTransaction, id: string): Promise<TalentAssessment> {
    const a = await this.loadAssessment(tx, id);
    const s = await this.loadSession(tx, a.sessionId);
    const access = await this.access(tx, s);
    return (await this.toAssessments(tx, [a], access))[0]!;
  }

  private assertNotOwn(a: AssessmentRow) {
    if (a.employment.employee.userId === currentTenantActor().userId)
      throw talentViolation('OWN_ASSESSMENT', 'Nobody positions themselves.', 403);
  }

  propose(id: string, input: ProposeAssessment): Promise<TalentAssessment> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const a = await this.loadAssessment(tx, id);
      this.assertNotOwn(a);
      if (!this.canManage() && a.proposerUserId !== actor.userId)
        throw talentViolation('NOT_PROPOSER', 'You are not the proposer for this person.', 403);
      if (a.session.status !== 'PROPOSALS')
        throw talentViolation('WRONG_STEP', 'Proposals are closed for this review.', 409);
      const criteria = (a.session.criteria as unknown as PotentialCriterion[]) ?? [];
      const keys = criteria.map((c) => c.key);
      const unknown = Object.keys(input.criteriaScores).filter((k) => !keys.includes(k));
      if (unknown.length)
        throw talentViolation('CRITERIA_INVALID', `Unknown criteria: ${unknown.join(', ')}`, 400);
      const missing = keys.filter((k) => input.criteriaScores[k] === undefined);
      if (missing.length)
        throw talentViolation('CRITERIA_INCOMPLETE', `Missing criteria: ${missing.join(', ')}`);
      const performance = input.performanceOverride ?? a.suggestedPerformance;
      if (!performance)
        throw talentViolation(
          'OVERRIDE_REASON_REQUIRED',
          'No completed review: set the performance level with a justification.',
        );
      await tx.talentAssessment.update({
        where: { id },
        data: {
          status: 'PROPOSED',
          criteriaScores: input.criteriaScores,
          performanceOverride: input.performanceOverride,
          overrideReason: input.performanceOverride ? input.overrideReason : null,
          proposedPerformance: performance,
          proposedPotential: potentialFromCriteria(keys.map((k) => input.criteriaScores[k]!)),
          flightRisk: input.flightRisk,
          departureImpact: input.departureImpact,
          comment: input.comment,
          proposedAt: new Date(),
          proposedBy: actor.userId,
        },
      });
      await audit(
        tx,
        'talent.assessment_proposed',
        { type: 'talent_assessment', id },
        {
          performance,
          override: input.performanceOverride !== null,
        },
      );
      return this.one(tx, id);
    });
  }

  calibrate(
    id: string,
    input: z.output<typeof calibrateAssessmentSchema>,
  ): Promise<TalentAssessment> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const a = await this.loadAssessment(tx, id);
      this.assertNotOwn(a);
      if (!this.canManage() && !a.session.committeeUserIds.includes(actor.userId))
        throw talentViolation('NOT_CALIBRATOR', 'Only the committee calibrates.', 403);
      if (a.session.status !== 'CALIBRATION')
        throw talentViolation('WRONG_STEP', 'The review is not in calibration.', 409);
      if (a.status === 'PENDING')
        throw talentViolation('NOT_PROPOSED', 'Nothing was proposed for this person.');
      await tx.talentAssessment.update({
        where: { id },
        data: {
          status: 'CALIBRATED',
          finalPerformance: input.performance,
          finalPotential: input.potential,
          calibrationComment: input.comment,
          calibratedAt: new Date(),
          calibratedBy: actor.userId,
        },
      });
      await audit(
        tx,
        'talent.assessment_calibrated',
        { type: 'talent_assessment', id },
        {
          from: [a.proposedPerformance, a.proposedPotential],
          to: [input.performance, input.potential],
        },
      );
      return this.one(tx, id);
    });
  }

  assignProposer(id: string, proposerUserId: string | null): Promise<TalentAssessment> {
    return this.db.run(async (tx) => {
      const a = await this.loadAssessment(tx, id);
      if (a.session.status === 'CLOSED')
        throw talentViolation('SESSION_CLOSED', 'This talent review is closed.', 409);
      if (proposerUserId) {
        if (proposerUserId === a.employment.employee.userId)
          throw talentViolation('OWN_ASSESSMENT', 'Nobody positions themselves.');
        const user = await tx.user.findUnique({
          where: { id: proposerUserId },
          select: { status: true },
        });
        if (user?.status !== 'ACTIVE') throw new ForbiddenError('Inactive or unknown user.');
      }
      await tx.talentAssessment.update({ where: { id }, data: { proposerUserId } });
      await audit(
        tx,
        'talent.proposer_assigned',
        { type: 'talent_assessment', id },
        {
          proposerUserId,
        },
      );
      return this.one(tx, id);
    });
  }
}
