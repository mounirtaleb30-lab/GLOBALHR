import {
  type DevelopmentAction,
  type Objective,
  type ReviewAnswers,
  type ReviewDetail,
  type ReviewSection,
  type ReviewSummary,
  type developmentActionInputSchema,
  type hrDecisionSchema,
  missingAnswers,
  type objectiveInputSchema,
  objectivesScore,
  type planReviewInterviewSchema,
  type returnObjectivesSchema,
  type ReviewInterview,
  type ReviewInterviewReport,
  type ReviewInterviewMode,
  reviewInterviewReportComplete,
  type updateDevelopmentActionSchema,
  type updateObjectiveSchema,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { accessibleAmong, employeeWhere } from '../employee/index.js';
import { type NotificationValue, NotificationsService } from '../notifications/index.js';
import { TrainingRequestsService } from '../training/index.js';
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

const READ = 'performance.review:read' as const;
const MANAGE = 'performance.review:manage' as const;
const FINAL = ['COMPLETED', 'CANCELLED'] as const;
/** Étapes des objectifs (processus ADR-086) */
const OBJECTIVE_PHASES: readonly string[] = [
  'OBJECTIVES_SETTING',
  'OBJECTIVES_VALIDATION',
  'OBJECTIVES_VALIDATED',
];
/** L'entretien se planifie une fois les objectifs validés, jusqu'à l'évaluation du manager */
const INTERVIEW_PLANNING: readonly string[] = [
  'OBJECTIVES_VALIDATED',
  'SELF_ASSESSMENT',
  'MANAGER_REVIEW',
];

const include = {
  campaign: true,
  template: { select: { labels: true } },
  evaluator: { select: { id: true, displayName: true } },
  employment: {
    select: {
      id: true,
      employeeId: true,
      company: { select: { legalName: true, tradeName: true } },
      employee: { select: { id: true, userId: true, personalInfo: namesAt(utcToday()) } },
    },
  },
} as const;
type Row = Prisma.ReviewGetPayload<{ include: typeof include }>;

const toObjective = (o: Prisma.ObjectiveGetPayload<object>): Objective => ({
  id: o.id,
  employmentId: o.employmentId,
  year: o.year,
  title: o.title,
  description: o.description,
  indicator: o.indicator,
  target: o.target,
  weight: o.weight,
  achievement: o.achievement === null ? null : Number(o.achievement),
});
const toAction = (a: Prisma.DevelopmentActionGetPayload<object>): DevelopmentAction => ({
  id: a.id,
  type: a.type,
  title: a.title,
  description: a.description,
  dueDate: a.dueDate ? isoDay(a.dueDate) : null,
  courseId: a.courseId,
  reasonId: a.reasonId,
  status: a.status,
  trainingRequestId: a.trainingRequestId,
  trainingRequest: a.trainingLink,
});

/**
 * Entretiens (ADR-068) : étapes de la campagne — auto-évaluation (le collaborateur), entretien
 * (l'évaluateur), revue RH (`performance.review:manage` sur la personne), signatures (le
 * collaborateur et l'évaluateur) — puis terminé et figé (trigger). Chacun ne voit que ce que
 * son rôle et l'étape permettent : le collaborateur découvre l'évaluation de son manager à la
 * signature ; l'évaluateur voit l'auto-évaluation une fois remise.
 */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly notifications: NotificationsService,
    private readonly capabilities: CapabilityService,
    private readonly training: TrainingRequestsService,
  ) {}

  private async load(tx: TenantTransaction, id: string) {
    const r = await tx.review.findUnique({ where: { id }, include });
    if (!r) throw new ResourceNotFoundError();
    return r;
  }

  /** Rôle de l'acteur sur l'entretien ; aucun : introuvable */
  private async roleOf(tx: TenantTransaction, r: Row) {
    const actor = currentTenantActor();
    const employeeId = r.employment.employee.id;
    const employee = r.employment.employee.userId === actor.userId;
    const evaluator = r.evaluatorUserId === actor.userId;
    const manage = !employee && (await accessibleAmong(tx, MANAGE, [employeeId])).has(employeeId);
    const read = manage || (await accessibleAmong(tx, READ, [employeeId])).has(employeeId);
    if (!employee && !evaluator && !read) throw new ResourceNotFoundError();
    return { employee, evaluator, hr: read && !employee, manage };
  }

  private sections(r: Row) {
    return r.sections as unknown as ReviewSection[];
  }

  private async objectives(tx: TenantTransaction, r: Row, next: boolean) {
    return (
      await tx.objective.findMany({
        where: { employmentId: r.employmentId, year: r.campaign.year + (next ? 1 : 0) },
        orderBy: { createdAt: 'asc' },
      })
    ).map(toObjective);
  }

  private async detail(tx: TenantTransaction, r: Row): Promise<ReviewDetail> {
    const role = await this.roleOf(tx, r);
    const open = !(FINAL as readonly string[]).includes(r.status);
    const late = r.status === 'SIGNATURE' || r.status === 'COMPLETED';
    // Le collaborateur seul (ni évaluateur ni RH) ne voit l'évaluation qu'à la signature
    const onlyEmployee = role.employee && !role.evaluator;
    const showManager = !onlyEmployee || late;
    const showSelf = role.employee || r.selfSubmittedAt !== null;
    const objectivesPhase = OBJECTIVE_PHASES.includes(r.status);
    const conductor = role.evaluator && !role.employee;
    // Objectifs de l'année suivante, plan de développement : pendant l'évaluation du manager
    const editing =
      (conductor && r.status === 'MANAGER_REVIEW') ||
      (role.manage && open && r.status !== 'SELF_ASSESSMENT' && !objectivesPhase);
    // Objectifs de l'année : aussi pendant leur validation (manager, RH)
    const staffObjectives =
      editing ||
      ((conductor || role.manage) && r.status === 'OBJECTIVES_VALIDATION') ||
      (role.manage && r.status === 'OBJECTIVES_VALIDATED');
    // Le collaborateur saisit ses objectifs : étape 1 (processus ADR-086), sinon pendant son
    // auto-évaluation (ADR-085)
    const selfObjectives =
      role.employee &&
      r.status === (r.campaign.objectivesByEmployee ? 'OBJECTIVES_SETTING' : 'SELF_ASSESSMENT') &&
      this.sections(r).some((s) => s.type === 'OBJECTIVES');
    const objectives = await this.objectives(tx, r, false);
    const actions = showManager
      ? (
          await tx.developmentAction.findMany({
            where: { reviewId: r.id },
            orderBy: { createdAt: 'asc' },
          })
        ).map(toAction)
      : [];
    return {
      id: r.id,
      campaignId: r.campaignId,
      campaignLabels: labelsOf(r.campaign.labels),
      year: r.campaign.year,
      employmentId: r.employmentId,
      employeeName: displayName(r.employment.employee.personalInfo[0]),
      companyName: r.employment.company.tradeName ?? r.employment.company.legalName,
      evaluatorName: r.evaluator?.displayName ?? null,
      status: r.status,
      dueDate: isoDay(r.campaign.dueDate),
      overallRating: showManager ? r.overallRating : null,
      completedAt: r.completedAt?.toISOString() ?? null,
      templateLabels: labelsOf(r.template.labels),
      sections: this.sections(r),
      steps: {
        selfAssessment: r.campaign.selfAssessment,
        hrReview: r.campaign.hrReview,
        signature: r.campaign.signature,
        objectivesByEmployee: r.campaign.objectivesByEmployee,
      },
      selfAssessmentOpensOn: r.campaign.selfAssessmentOpensOn
        ? isoDay(r.campaign.selfAssessmentOpensOn)
        : null,
      objectivesReturnComment: r.objectivesReturnComment,
      objectivesValidatedAt: r.objectivesValidatedAt?.toISOString() ?? null,
      interview: this.interview(r, showManager),
      selfAnswers: showSelf ? ((r.selfAnswers ?? null) as ReviewAnswers | null) : null,
      managerAnswers: showManager ? ((r.managerAnswers ?? null) as ReviewAnswers | null) : null,
      hrComment: showManager ? r.hrComment : null,
      employeeComment: r.employeeComment,
      objectivesScore: showManager && r.objectivesScore !== null ? Number(r.objectivesScore) : null,
      objectives: showManager ? objectives : objectives.map((o) => ({ ...o, achievement: null })),
      nextObjectives: showManager ? await this.objectives(tx, r, true) : [],
      actions,
      signedByEmployeeAt: r.signedByEmployeeAt?.toISOString() ?? null,
      signedByManagerAt: r.signedByManagerAt?.toISOString() ?? null,
      employeeHasAccount: !!r.employment.employee.userId,
      role: { employee: role.employee, evaluator: role.evaluator, hr: role.hr },
      can: {
        selfAssess: role.employee && r.status === 'SELF_ASSESSMENT',
        managerReview: role.evaluator && !role.employee && r.status === 'MANAGER_REVIEW',
        hrReview: role.manage && r.status === 'HR_REVIEW',
        sign:
          r.status === 'SIGNATURE' &&
          ((role.employee && !r.signedByEmployeeAt) ||
            (role.evaluator && !role.employee && !r.signedByManagerAt)),
        assignEvaluator: role.manage && open,
        submitObjectives: role.employee && r.status === 'OBJECTIVES_SETTING',
        validateObjectives: (conductor || role.manage) && r.status === 'OBJECTIVES_VALIDATION',
        planInterview: conductor && INTERVIEW_PLANNING.includes(r.status),
        reportInterview: conductor && r.status === 'MANAGER_REVIEW',
        editObjectives: staffObjectives || selfObjectives,
        editNextObjectives: editing,
        editActions: editing,
        updateActionStatus:
          r.status === 'COMPLETED' && !role.employee && (role.evaluator || role.manage),
      },
    };
  }

  /** Entretien : planification visible de tous ; compte rendu avec l'évaluation du manager */
  private interview(r: Row, showManager: boolean): ReviewInterview {
    const report = (r.interviewReport ?? null) as ReviewInterviewReport | null;
    return {
      scheduledAt: r.interviewScheduledAt?.toISOString() ?? null,
      mode: (r.interviewMode as ReviewInterviewMode | null) ?? null,
      location: r.interviewLocation,
      report: showManager && report ? report : null,
    };
  }

  get(id: string): Promise<ReviewDetail> {
    return this.db.run(async (tx) => this.detail(tx, await this.load(tx, id)));
  }

  /** Mes entretiens (collaborateur), à conduire (évaluateur), ou du périmètre (RH) */
  list(query: {
    scope: 'mine' | 'team' | 'all';
    campaignId?: string | undefined;
    status?: ReviewSummary['status'] | undefined;
  }): Promise<ReviewSummary[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      let scope: Prisma.ReviewWhereInput;
      if (query.scope === 'mine') scope = { employment: { employee: { userId: actor.userId } } };
      else if (query.scope === 'team') scope = { evaluatorUserId: actor.userId };
      else {
        const where = actor.capabilities.has(READ) ? await employeeWhere(tx, READ) : null;
        if (!where) return [];
        scope = { employment: { employee: where } };
      }
      const rows = await tx.review.findMany({
        where: {
          AND: [
            scope,
            query.campaignId ? { campaignId: query.campaignId } : {},
            query.status ? { status: query.status } : {},
          ],
        },
        include,
        orderBy: [{ createdAt: 'desc' }],
        take: 500,
      });
      return rows.map((r) => ({
        id: r.id,
        campaignId: r.campaignId,
        campaignLabels: labelsOf(r.campaign.labels),
        year: r.campaign.year,
        employmentId: r.employmentId,
        employeeName: displayName(r.employment.employee.personalInfo[0]),
        companyName: r.employment.company.tradeName ?? r.employment.company.legalName,
        evaluatorName: r.evaluator?.displayName ?? null,
        status: r.status,
        dueDate: isoDay(r.campaign.dueDate),
        // Appréciation masquée au collaborateur avant la signature
        overallRating:
          query.scope === 'mine' && !['SIGNATURE', 'COMPLETED'].includes(r.status)
            ? null
            : r.overallRating,
        completedAt: r.completedAt?.toISOString() ?? null,
      }));
    });
  }

  // ---- Étapes ---------------------------------------------------------------------------
  private step(r: Row, status: Row['status']) {
    if (r.status !== status) {
      throw performanceViolation('WRONG_STEP', `The review is at step ${r.status}.`, 409);
    }
  }

  /** Brouillon de l'auto-évaluation ou de l'évaluation (sans contrôle de complétude) */
  saveAnswers(
    id: string,
    party: 'SELF' | 'MANAGER',
    answers: ReviewAnswers,
  ): Promise<ReviewDetail> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const role = await this.roleOf(tx, r);
      if (party === 'SELF') {
        if (!role.employee) throw new ForbiddenError();
        this.step(r, 'SELF_ASSESSMENT');
      } else {
        if (!role.evaluator || role.employee) throw new ForbiddenError();
        this.step(r, 'MANAGER_REVIEW');
      }
      this.checkKeys(this.sections(r), answers);
      await tx.review.update({
        where: { id },
        data: party === 'SELF' ? { selfAnswers: answers } : { managerAnswers: answers },
      });
      return this.detail(tx, await this.load(tx, id));
    });
  }

  /** Réponses limitées aux sections de la grille */
  private checkKeys(sections: ReviewSection[], answers: ReviewAnswers) {
    const keys = new Set(sections.map((s) => s.key));
    const unknown = Object.keys(answers).filter((k) => !keys.has(k));
    if (unknown.length) {
      throw performanceViolation(
        'ANSWERS_INCOMPLETE',
        `Unknown sections: ${unknown.join(', ')}`,
        400,
      );
    }
  }

  private values(r: Row) {
    return {
      campaignName: { labels: labelsOf(r.campaign.labels) },
      year: String(r.campaign.year),
      dueDate: { date: isoDay(r.campaign.dueDate) },
      employeeName: displayName(r.employment.employee.personalInfo[0]),
    };
  }

  private notify(
    tx: TenantTransaction,
    r: Row,
    eventType:
      | 'performance.manager_review'
      | 'performance.signature'
      | 'performance.completed'
      | 'performance.self_assessment'
      | 'performance.objectives_validation'
      | 'performance.objectives_validated'
      | 'performance.objectives_returned'
      | 'performance.interview_scheduled',
    recipients: (string | null)[],
    extra: Record<string, NotificationValue> = {},
  ) {
    return this.notifications.notify(tx, {
      eventType,
      recipients,
      // Tâche planifiée : aucun auteur à exclure
      exclude: [RequestContext.get()?.userId ?? null],
      values: { ...this.values(r), ...extra },
      link: `/app/performance/reviews/${r.id}`,
      entity: { type: 'review', id: r.id },
      dedupKey: `${eventType}:${r.id}:${Date.now()}`,
    });
  }

  submitSelf(id: string): Promise<ReviewDetail> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const role = await this.roleOf(tx, r);
      if (!role.employee) throw new ForbiddenError();
      this.step(r, 'SELF_ASSESSMENT');
      const process = r.campaign.objectivesByEmployee;
      const missing = missingAnswers(
        this.sections(r),
        'SELF',
        (r.selfAnswers ?? {}) as ReviewAnswers,
        process ? (await this.objectives(tx, r, false)).map((o) => o.id) : [],
        process,
      );
      if (missing.length) {
        throw performanceViolation('ANSWERS_INCOMPLETE', `Missing answers: ${missing.join(', ')}`);
      }
      await tx.review.update({
        where: { id },
        data: { status: 'MANAGER_REVIEW', selfSubmittedAt: new Date() },
      });
      await this.notify(tx, r, 'performance.manager_review', [r.evaluatorUserId]);
      await audit(tx, 'performance.self_submitted', { type: 'review', id }, {});
      return this.detail(tx, await this.load(tx, id));
    });
  }

  // ---- Processus ADR-086 : objectifs, ouverture datée, entretien ----------------------
  /** Étape 1 : le collaborateur soumet ses objectifs à son manager */
  submitObjectives(id: string): Promise<ReviewDetail> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const role = await this.roleOf(tx, r);
      if (!role.employee) throw new ForbiddenError();
      this.step(r, 'OBJECTIVES_SETTING');
      const objectives = await this.objectives(tx, r, false);
      if (!objectives.length) {
        throw performanceViolation('OBJECTIVES_REQUIRED', 'Enter at least one objective.');
      }
      await tx.review.update({
        where: { id },
        data: {
          status: 'OBJECTIVES_VALIDATION',
          objectivesSubmittedAt: new Date(),
          objectivesReturnComment: null,
        },
      });
      await audit(
        tx,
        'performance.objectives_submitted',
        { type: 'review', id },
        {
          objectives: objectives.length,
        },
      );
      await this.notify(tx, r, 'performance.objectives_validation', [r.evaluatorUserId]);
      return this.detail(tx, await this.load(tx, id));
    });
  }

  /** Validateur de l'étape 2 : l'évaluateur, ou les RH du périmètre */
  private async validator(tx: TenantTransaction, r: Row) {
    const role = await this.roleOf(tx, r);
    if (!((role.evaluator && !role.employee) || role.manage)) throw new ForbiddenError();
    this.step(r, 'OBJECTIVES_VALIDATION');
    return role;
  }

  /**
   * Étape 2 : objectifs validés (au moins un, total 100 %). L'auto-évaluation s'ouvre à la
   * date de la campagne ; si elle est déjà atteinte, tout de suite.
   */
  validateObjectives(id: string): Promise<ReviewDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      await this.validator(tx, r);
      const objectives = await this.objectives(tx, r, false);
      if (!objectives.length) {
        throw performanceViolation('OBJECTIVES_REQUIRED', 'At least one objective is needed.');
      }
      this.weights(objectives, 'current');
      await tx.review.update({
        where: { id },
        data: {
          status: 'OBJECTIVES_VALIDATED',
          objectivesValidatedAt: new Date(),
          objectivesValidatedBy: actor.userId,
          objectivesReturnComment: null,
        },
      });
      await audit(
        tx,
        'performance.objectives_validated',
        { type: 'review', id },
        {
          objectives: objectives.length,
        },
      );
      const opensOn = r.campaign.selfAssessmentOpensOn;
      if (opensOn && opensOn <= utcToday()) {
        await this.openEvaluation(tx, id);
      } else {
        await this.notify(
          tx,
          r,
          'performance.objectives_validated',
          [r.employment.employee.userId],
          { startDate: { date: opensOn ? isoDay(opensOn) : isoDay(r.campaign.dueDate) } },
        );
      }
      return this.detail(tx, await this.load(tx, id));
    });
  }

  /** Étape 2 : renvoi au collaborateur, avec un commentaire */
  returnObjectives(id: string, input: z.output<typeof returnObjectivesSchema>) {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      await this.validator(tx, r);
      if (!r.employment.employee.userId) {
        throw performanceViolation(
          'NOT_YOUR_STEP',
          'This employee has no account: adjust and approve the objectives yourself.',
          409,
        );
      }
      await tx.review.update({
        where: { id },
        data: { status: 'OBJECTIVES_SETTING', objectivesReturnComment: input.comment },
      });
      await audit(tx, 'performance.objectives_returned', { type: 'review', id }, {});
      await this.notify(tx, r, 'performance.objectives_returned', [r.employment.employee.userId], {
        comment: input.comment,
      });
      return this.detail(tx, await this.load(tx, id));
    });
  }

  /**
   * Ouverture de l'évaluation une fois les objectifs validés : auto-évaluation (collaborateur
   * avec un compte, si la campagne la prévoit) ou évaluation du manager. Transition
   * conditionnelle : une seule instance la fait ; renvoie false si déjà faite.
   */
  private async openEvaluation(tx: TenantTransaction, id: string): Promise<boolean> {
    const r = await this.load(tx, id);
    const self = r.campaign.selfAssessment && !!r.employment.employee.userId;
    const moved = await tx.review.updateMany({
      where: { id, status: 'OBJECTIVES_VALIDATED' },
      data: { status: self ? 'SELF_ASSESSMENT' : 'MANAGER_REVIEW' },
    });
    if (!moved.count) return false;
    if (self) {
      await this.notify(tx, r, 'performance.self_assessment', [r.employment.employee.userId]);
    } else {
      await this.notify(tx, r, 'performance.manager_review', [r.evaluatorUserId]);
    }
    return true;
  }

  /** Ouvertures arrivées à échéance (tâche planifiée, par client) ; renvoie le nombre ouvert */
  async openDueEvaluations(): Promise<number> {
    return this.db.run(async (tx) => {
      const due = await tx.review.findMany({
        where: {
          status: 'OBJECTIVES_VALIDATED',
          campaign: { status: 'LAUNCHED', selfAssessmentOpensOn: { lte: utcToday() } },
        },
        select: { id: true },
        take: 500,
      });
      let opened = 0;
      for (const { id } of due) if (await this.openEvaluation(tx, id)) opened++;
      return opened;
    });
  }

  /** Entretien d'évaluation : planification par l'évaluateur ; le collaborateur est prévenu */
  planInterview(id: string, input: z.output<typeof planReviewInterviewSchema>) {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const role = await this.roleOf(tx, r);
      if (!role.evaluator || role.employee) throw new ForbiddenError();
      if (!INTERVIEW_PLANNING.includes(r.status)) {
        throw performanceViolation('WRONG_STEP', `The review is at step ${r.status}.`, 409);
      }
      const scheduledAt = new Date(input.scheduledAt);
      await tx.review.update({
        where: { id },
        data: {
          interviewScheduledAt: scheduledAt,
          interviewMode: input.mode,
          interviewLocation: input.location,
        },
      });
      await audit(
        tx,
        'performance.interview_planned',
        { type: 'review', id },
        {
          scheduledAt: input.scheduledAt,
          mode: input.mode,
        },
      );
      await this.notify(tx, r, 'performance.interview_scheduled', [r.employment.employee.userId], {
        scheduledAt: { datetime: scheduledAt.toISOString() },
        location: input.location ?? '',
      });
      return this.detail(tx, await this.load(tx, id));
    });
  }

  /** Compte rendu de l'entretien (brouillon de l'évaluateur, pendant son évaluation) */
  saveInterviewReport(id: string, report: ReviewInterviewReport): Promise<ReviewDetail> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const role = await this.roleOf(tx, r);
      if (!role.evaluator || role.employee) throw new ForbiddenError();
      this.step(r, 'MANAGER_REVIEW');
      await tx.review.update({
        where: { id },
        data: { interviewReport: report as unknown as Prisma.InputJsonValue },
      });
      return this.detail(tx, await this.load(tx, id));
    });
  }

  /** Poids des objectifs d'une année : somme = 100 dès qu'il y en a */
  private weights(objectives: Objective[], label: string) {
    if (!objectives.length) return;
    const total = objectives.reduce((s, o) => s + o.weight, 0);
    if (total !== 100) {
      throw performanceViolation(
        'OBJECTIVE_WEIGHTS',
        `The weights of the ${label} objectives total ${total} instead of 100.`,
      );
    }
  }

  submitManager(id: string): Promise<ReviewDetail> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const role = await this.roleOf(tx, r);
      if (!role.evaluator || role.employee) throw new ForbiddenError();
      this.step(r, 'MANAGER_REVIEW');
      const sections = this.sections(r);
      const answers = (r.managerAnswers ?? {}) as ReviewAnswers;
      const objectives = await this.objectives(tx, r, false);
      const missing = missingAnswers(
        sections,
        'MANAGER',
        answers,
        objectives.map((o) => o.id),
      );
      if (missing.length) {
        throw performanceViolation('ANSWERS_INCOMPLETE', `Missing answers: ${missing.join(', ')}`);
      }
      if (
        r.campaign.objectivesByEmployee &&
        !reviewInterviewReportComplete(r.interviewReport as ReviewInterview['report'])
      ) {
        throw performanceViolation(
          'INTERVIEW_REQUIRED',
          'Record the evaluation meeting (date, format and summary) first.',
        );
      }
      const hasObjectives = sections.some((s) => s.type === 'OBJECTIVES');
      if (hasObjectives) this.weights(objectives, 'current');
      if (sections.some((s) => s.type === 'NEXT_OBJECTIVES')) {
        this.weights(await this.objectives(tx, r, true), 'next');
      }
      // Taux d'atteinte retenus sur les objectifs ; note pondérée
      const objectiveSection = sections.find((s) => s.type === 'OBJECTIVES');
      const achieved = objectives.map((o) => ({
        ...o,
        achievement: objectiveSection
          ? (answers[objectiveSection.key]?.objectives?.[o.id]?.achievement ?? null)
          : null,
      }));
      for (const o of achieved) {
        await tx.objective.update({ where: { id: o.id }, data: { achievement: o.achievement } });
      }
      const overall = sections.find((s) => s.type === 'OVERALL');
      const next = r.campaign.hrReview ? 'HR_REVIEW' : r.campaign.signature ? 'SIGNATURE' : null;
      await tx.review.update({
        where: { id },
        data: {
          managerSubmittedAt: new Date(),
          objectivesScore: hasObjectives ? objectivesScore(achieved) : null,
          overallRating: overall ? (answers[overall.key]?.rating ?? null) : null,
          ...(next ? { status: next } : {}),
        },
      });
      await audit(tx, 'performance.manager_submitted', { type: 'review', id }, {});
      if (next === 'SIGNATURE') {
        await this.notify(tx, r, 'performance.signature', [
          r.employment.employee.userId,
          r.evaluatorUserId,
        ]);
      } else if (!next) {
        await this.complete(tx, id);
      }
      return this.detail(tx, await this.load(tx, id));
    });
  }

  /** Revue RH : valider (signatures ou fin) ou renvoyer à l'évaluateur */
  hrDecision(id: string, input: z.output<typeof hrDecisionSchema>): Promise<ReviewDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const role = await this.roleOf(tx, r);
      if (!role.manage) throw new ForbiddenError();
      this.step(r, 'HR_REVIEW');
      const approve = input.decision === 'APPROVE';
      await tx.review.update({
        where: { id },
        data: {
          hrComment: input.comment,
          hrReviewedAt: new Date(),
          hrReviewedBy: actor.userId,
          ...(approve
            ? r.campaign.signature
              ? { status: 'SIGNATURE' }
              : {}
            : { status: 'MANAGER_REVIEW', managerSubmittedAt: null }),
        },
      });
      await audit(
        tx,
        'performance.hr_reviewed',
        { type: 'review', id },
        { decision: input.decision },
      );
      if (!approve) await this.notify(tx, r, 'performance.manager_review', [r.evaluatorUserId]);
      else if (r.campaign.signature)
        await this.notify(tx, r, 'performance.signature', [
          r.employment.employee.userId,
          r.evaluatorUserId,
        ]);
      else await this.complete(tx, id);
      return this.detail(tx, await this.load(tx, id));
    });
  }

  /** Signature du collaborateur (avec commentaire) ou de l'évaluateur ; les deux : terminé */
  sign(id: string, comment: string | null): Promise<ReviewDetail> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const role = await this.roleOf(tx, r);
      this.step(r, 'SIGNATURE');
      const now = new Date();
      if (role.employee) {
        if (r.signedByEmployeeAt)
          throw performanceViolation('ALREADY_SIGNED', 'Already signed.', 409);
        await tx.review.update({
          where: { id },
          data: { signedByEmployeeAt: now, employeeComment: comment },
        });
      } else if (role.evaluator) {
        if (r.signedByManagerAt)
          throw performanceViolation('ALREADY_SIGNED', 'Already signed.', 409);
        await tx.review.update({ where: { id }, data: { signedByManagerAt: now } });
      } else {
        throw performanceViolation(
          'NOT_YOUR_STEP',
          'Only the employee and the evaluator sign.',
          403,
        );
      }
      await audit(
        tx,
        'performance.signed',
        { type: 'review', id },
        {
          by: role.employee ? 'EMPLOYEE' : 'EVALUATOR',
        },
      );
      const fresh = await this.load(tx, id);
      // Collaborateur sans compte : la signature de l'évaluateur suffit
      const employeeDone = !!fresh.signedByEmployeeAt || !fresh.employment.employee.userId;
      if (employeeDone && fresh.signedByManagerAt) await this.complete(tx, id);
      return this.detail(tx, await this.load(tx, id));
    });
  }

  /** Fin : entretien figé ; actions « formation » → demandes soumises au circuit */
  private async complete(tx: TenantTransaction, id: string) {
    const r = await this.load(tx, id);
    const modules = await this.capabilities.modules(currentTenantActor().tenantId);
    const actions = await tx.developmentAction.findMany({
      where: { reviewId: id, type: 'TRAINING', trainingLink: 'NONE' },
    });
    for (const a of actions) {
      if (!modules.has('training')) {
        await tx.developmentAction.update({
          where: { id: a.id },
          data: { trainingLink: 'MODULE_DISABLED' },
        });
        continue;
      }
      const created = await this.training.requestFromDevelopmentPlan(tx, {
        employmentId: r.employmentId,
        courseId: a.courseId,
        title: a.title,
        reasonId: a.reasonId!,
        requestedBy: r.evaluatorUserId ?? currentTenantActor().userId,
      });
      await tx.developmentAction.update({
        where: { id: a.id },
        data:
          created === 'NO_WORKFLOW'
            ? { trainingLink: 'NO_WORKFLOW' }
            : { trainingLink: 'CREATED', trainingRequestId: created.id },
      });
    }
    await tx.review.update({
      where: { id },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
    await audit(tx, 'performance.completed', { type: 'review', id }, {});
    await this.notify(tx, r, 'performance.completed', [
      r.employment.employee.userId,
      r.evaluatorUserId,
    ]);
  }

  /** Désignation de l'évaluateur (RH) : compte actif, jamais l'intéressé */
  assignEvaluator(id: string, evaluatorUserId: string): Promise<ReviewDetail> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const role = await this.roleOf(tx, r);
      if (!role.manage) throw new ForbiddenError();
      if ((FINAL as readonly string[]).includes(r.status))
        throw performanceViolation('REVIEW_FROZEN', 'The review is over.', 409);
      if (evaluatorUserId === r.employment.employee.userId) {
        throw performanceViolation('EVALUATOR_IS_EMPLOYEE', 'Nobody evaluates their own review.');
      }
      const user = await tx.user.findUnique({ where: { id: evaluatorUserId } });
      if (!user || user.status !== 'ACTIVE') throw new ResourceNotFoundError('Unknown user.');
      await tx.review.update({ where: { id }, data: { evaluatorUserId } });
      await audit(
        tx,
        'performance.evaluator_assigned',
        { type: 'review', id },
        { evaluatorUserId },
      );
      const fresh = await this.load(tx, id);
      if (fresh.status === 'MANAGER_REVIEW') {
        await this.notify(tx, fresh, 'performance.manager_review', [evaluatorUserId]);
      }
      return this.detail(tx, fresh);
    });
  }

  // ---- Objectifs et plan de développement --------------------------------------------
  private async editable(
    tx: TenantTransaction,
    id: string,
    what: 'objectives' | 'nextObjectives' | 'actions',
  ) {
    const r = await this.load(tx, id);
    const { can } = await this.detail(tx, r);
    const allowed =
      what === 'objectives'
        ? can.editObjectives
        : what === 'nextObjectives'
          ? can.editNextObjectives
          : can.editActions;
    if (!allowed) {
      throw performanceViolation('NOT_YOUR_STEP', 'You cannot change this review now.', 403);
    }
    return r;
  }

  /**
   * Pondération : le total des objectifs d'une année ne dépasse jamais 100 % (contrôlé à
   * chaque saisie, sous verrou de l'entretien) ; il doit valoir 100 % à l'envoi du manager.
   */
  private async capWeights(
    tx: TenantTransaction,
    r: Row,
    next: boolean,
    weight: number,
    excludeId: string | null,
  ) {
    await tx.$queryRaw`SELECT 1 FROM reviews WHERE id = ${r.id}::uuid FOR UPDATE`;
    const others = (await this.objectives(tx, r, next)).filter((o) => o.id !== excludeId);
    const total = others.reduce((s, o) => s + o.weight, 0) + weight;
    if (total > 100) {
      throw performanceViolation(
        'OBJECTIVE_WEIGHTS_EXCEEDED',
        `The weights of the objectives would total ${total} (maximum 100).`,
        422,
      );
    }
  }

  addObjective(id: string, input: z.output<typeof objectiveInputSchema>): Promise<ReviewDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const r = await this.editable(tx, id, input.next ? 'nextObjectives' : 'objectives');
      const { next, ...fields } = input;
      await this.capWeights(tx, r, next, fields.weight, null);
      await tx.objective.create({
        data: {
          tenantId: actor.tenantId,
          employmentId: r.employmentId,
          year: r.campaign.year + (next ? 1 : 0),
          reviewId: r.id,
          createdBy: actor.userId,
          ...fields,
        },
      });
      return this.detail(tx, await this.load(tx, id));
    });
  }

  private async objectiveOf(tx: TenantTransaction, r: Row, objectiveId: string) {
    const o = await tx.objective.findUnique({ where: { id: objectiveId } });
    if (
      !o ||
      o.employmentId !== r.employmentId ||
      (o.year !== r.campaign.year && o.year !== r.campaign.year + 1)
    )
      throw new ResourceNotFoundError();
    return o;
  }

  updateObjective(id: string, objectiveId: string, input: z.output<typeof updateObjectiveSchema>) {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const o = await this.objectiveOf(tx, r, objectiveId);
      const next = o.year !== r.campaign.year;
      await this.editable(tx, id, next ? 'nextObjectives' : 'objectives');
      if (input.weight !== undefined) await this.capWeights(tx, r, next, input.weight, o.id);
      await tx.objective.update({ where: { id: objectiveId }, data: input });
      return this.detail(tx, await this.load(tx, id));
    });
  }

  removeObjective(id: string, objectiveId: string) {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const o = await this.objectiveOf(tx, r, objectiveId);
      await this.editable(tx, id, o.year !== r.campaign.year ? 'nextObjectives' : 'objectives');
      await tx.objective.delete({ where: { id: objectiveId } });
      return this.detail(tx, await this.load(tx, id));
    });
  }

  addAction(
    id: string,
    input: z.output<typeof developmentActionInputSchema>,
  ): Promise<ReviewDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const r = await this.editable(tx, id, 'actions');
      if (input.type === 'TRAINING') {
        const reason = await tx.trainingReason.findUnique({ where: { id: input.reasonId! } });
        if (!reason) throw new ResourceNotFoundError('Unknown training reason.');
        if (
          input.courseId &&
          !(await tx.trainingCourse.findUnique({ where: { id: input.courseId } }))
        )
          throw new ResourceNotFoundError('Unknown course.');
      }
      await tx.developmentAction.create({
        data: {
          tenantId: actor.tenantId,
          reviewId: r.id,
          employmentId: r.employmentId,
          type: input.type,
          title: input.title,
          description: input.description,
          dueDate: input.dueDate ? toDay(input.dueDate) : null,
          courseId: input.type === 'TRAINING' ? input.courseId : null,
          reasonId: input.type === 'TRAINING' ? input.reasonId : null,
          createdBy: actor.userId,
        },
      });
      return this.detail(tx, await this.load(tx, id));
    });
  }

  /** Pendant l'entretien : tout ; une fois terminé : suivi de l'avancement seulement */
  updateAction(
    id: string,
    actionId: string,
    input: z.output<typeof updateDevelopmentActionSchema>,
  ) {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      const d = await this.detail(tx, r);
      const a = await tx.developmentAction.findFirst({ where: { id: actionId, reviewId: id } });
      if (!a) throw new ResourceNotFoundError();
      if (d.can.editActions) {
        await tx.developmentAction.update({
          where: { id: actionId },
          data: {
            ...input,
            ...(input.dueDate !== undefined && {
              dueDate: input.dueDate ? toDay(input.dueDate) : null,
            }),
          },
        });
      } else if (d.can.updateActionStatus && input.status) {
        await tx.developmentAction.update({
          where: { id: actionId },
          data: { status: input.status },
        });
      } else {
        throw performanceViolation('NOT_YOUR_STEP', 'You cannot change this action now.', 403);
      }
      return this.detail(tx, await this.load(tx, id));
    });
  }

  removeAction(id: string, actionId: string) {
    return this.db.run(async (tx) => {
      const r = await this.editable(tx, id, 'actions');
      const a = await tx.developmentAction.findFirst({ where: { id: actionId, reviewId: r.id } });
      if (!a) throw new ResourceNotFoundError();
      // Suppression pendant l'entretien seulement (droit DELETE retiré : passage par annulation)
      await tx.developmentAction.update({ where: { id: actionId }, data: { status: 'CANCELLED' } });
      return this.detail(tx, await this.load(tx, id));
    });
  }
}
