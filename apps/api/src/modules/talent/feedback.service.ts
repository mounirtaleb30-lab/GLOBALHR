import {
  type FeedbackRequest,
  type FeedbackResults,
  type FeedbackTask,
  NON_ANONYMOUS_RELATIONSHIPS,
  type Question,
  type addRespondentsSchema,
  aggregateFeedback,
  answerIssues,
  type feedbackRequestInputSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { accessibleAmong, employeeWhere } from '../employee/index.js';
import { NotificationsService } from '../notifications/index.js';
import {
  audit,
  employmentSelect,
  isoDay,
  labelsOf,
  loadEmployment,
  talentViolation,
  toDay,
  toPerson,
} from './talent-common.js';
import { TalentSettingsService } from './talent-settings.service.js';

const MANAGE = 'talent.feedback:manage' as const;
const include = {
  subject: { select: employmentSelect() },
  template: { select: { id: true, code: true, labels: true } },
  respondents: {
    include: { user: { select: { id: true, displayName: true } } },
    orderBy: { createdAt: 'asc' as const },
  },
} as const;
type Row = Prisma.FeedbackRequestGetPayload<{ include: typeof include }>;
type Respondent = { userId: string; relationship: Exclude<FeedbackTask['relationship'], 'SELF'> };

/**
 * Feedback 360° (ADR-070) : lancé par les RH ou le manager (`talent.feedback:manage` sur la
 * personne) ; chaque répondant ne voit que son questionnaire ; les résultats ne sont restitués
 * qu'une fois la demande close, agrégés et anonymisés sous le seuil du client (soi et manager
 * exceptés, annoncés comme non anonymes). Personne ne lit les réponses individuelles.
 */
@Injectable()
export class FeedbackService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly settings: TalentSettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  private async load(tx: TenantTransaction, id: string) {
    const r = await tx.feedbackRequest.findUnique({ where: { id }, include });
    if (!r) throw new ResourceNotFoundError();
    return r;
  }

  /** Rôle de l'acteur : la personne évaluée, ou un gestionnaire (droit sur elle / demandeur) */
  private async roleOf(tx: TenantTransaction, r: Row) {
    const actor = currentTenantActor();
    const subject = r.subject.employee.userId === actor.userId;
    const manage =
      !subject &&
      (r.requestedBy === actor.userId ||
        (await accessibleAmong(tx, MANAGE, [r.subject.employee.id])).has(r.subject.employee.id));
    if (!subject && !manage) throw new ResourceNotFoundError();
    return { subject, manage };
  }

  private toRequest(r: Row, role: { subject: boolean; manage: boolean }): FeedbackRequest {
    const count = (s: string) => r.respondents.filter((x) => x.status === s).length;
    return {
      id: r.id,
      subject: toPerson(r.subject),
      template: { id: r.template.id, code: r.template.code, labels: labelsOf(r.template.labels) },
      dueDate: isoDay(r.dueDate),
      status: r.status,
      anonymityThreshold: r.anonymityThreshold,
      respondents: role.manage
        ? r.respondents.map((x) => ({
            id: x.id,
            user: x.user,
            relationship: x.relationship,
            status: x.status,
          }))
        : null,
      counts: {
        invited: r.respondents.length,
        submitted: count('SUBMITTED'),
        declined: count('DECLINED'),
      },
      requestedBy: { id: r.requestedBy, displayName: '' },
      createdAt: r.createdAt.toISOString(),
      closedAt: r.closedAt?.toISOString() ?? null,
      canManage: role.manage && r.status === 'OPEN',
      canSeeResults: r.status === 'CLOSED',
    };
  }

  private async withRequester(tx: TenantTransaction, list: FeedbackRequest[]) {
    const users = await tx.user.findMany({
      where: { id: { in: [...new Set(list.map((r) => r.requestedBy.id))] } },
      select: { id: true, displayName: true },
    });
    return list.map((r) => ({
      ...r,
      requestedBy: users.find((u) => u.id === r.requestedBy.id) ?? r.requestedBy,
    }));
  }

  /** Demandes de mon périmètre (managed) ou me concernant (mine) */
  list(scope: 'managed' | 'mine'): Promise<FeedbackRequest[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      let where: Prisma.FeedbackRequestWhereInput;
      if (scope === 'mine') where = { subject: { employee: { userId: actor.userId } } };
      else {
        const employees = actor.capabilities.has(MANAGE) ? await employeeWhere(tx, MANAGE) : null;
        where = {
          subject: { employee: { NOT: { userId: actor.userId } } },
          OR: [
            { requestedBy: actor.userId },
            ...(employees ? [{ subject: { employee: employees } }] : []),
          ],
        };
      }
      const rows = await tx.feedbackRequest.findMany({
        where,
        include,
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      return this.withRequester(
        tx,
        rows.map((r) => this.toRequest(r, { subject: scope === 'mine', manage: scope !== 'mine' })),
      );
    });
  }

  get(id: string): Promise<FeedbackRequest> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      return (await this.withRequester(tx, [this.toRequest(r, await this.roleOf(tx, r))]))[0]!;
    });
  }

  /** Répondants valides : comptes actifs, distincts, jamais la personne évaluée */
  private async checkRespondents(
    tx: TenantTransaction,
    subjectUserId: string | null,
    list: readonly Respondent[],
    existing: readonly string[] = [],
  ) {
    const ids = list.map((r) => r.userId);
    if (new Set(ids).size !== ids.length || ids.some((i) => existing.includes(i)))
      throw talentViolation('DUPLICATE_RESPONDENT', 'A respondent is listed twice.');
    if (subjectUserId && ids.includes(subjectUserId))
      throw talentViolation(
        'INVALID_RESPONDENT',
        'The person answers through the self-assessment.',
      );
    const active = await tx.user.count({ where: { id: { in: ids }, status: 'ACTIVE' } });
    if (active !== ids.length)
      throw talentViolation('INVALID_RESPONDENT', 'Unknown or inactive respondent.');
  }

  private notifyRespondents(
    tx: TenantTransaction,
    r: { id: string; dueDate: Date },
    name: string,
    userIds: string[],
  ) {
    return this.notifications.notify(tx, {
      eventType: 'talent.feedback_requested',
      recipients: userIds,
      values: { subjectName: name, dueDate: { date: isoDay(r.dueDate) } },
      link: '/app/talent?tab=me',
      entity: { type: 'feedback_request', id: r.id },
      dedupKey: `talent.feedback_requested:${r.id}:${userIds.join(',')}`,
    });
  }

  create(input: z.output<typeof feedbackRequestInputSchema>): Promise<FeedbackRequest> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const subject = await loadEmployment(tx, input.subjectEmploymentId);
      if (subject.employee.userId === actor.userId)
        throw talentViolation(
          'INVALID_RESPONDENT',
          'You cannot request a 360° feedback about yourself.',
          403,
        );
      if (!(await accessibleAmong(tx, MANAGE, [subject.employee.id])).has(subject.employee.id))
        throw new ForbiddenError();
      const template = await tx.feedbackTemplate.findUnique({ where: { id: input.templateId } });
      if (!template) throw new ResourceNotFoundError('Unknown questionnaire.');
      if (!template.isActive)
        throw talentViolation('TEMPLATE_INACTIVE', 'This questionnaire is inactive.');
      await this.checkRespondents(tx, subject.employee.userId, input.respondents);
      const { anonymityThreshold } = await this.settings.read(tx);
      const r = await tx.feedbackRequest.create({
        data: {
          tenantId: actor.tenantId,
          subjectEmploymentId: subject.id,
          templateId: template.id,
          questions: template.questions as Prisma.InputJsonValue,
          dueDate: toDay(input.dueDate),
          anonymityThreshold,
          requestedBy: actor.userId,
        },
      });
      const respondents = [
        ...(input.includeSelf && subject.employee.userId
          ? [{ userId: subject.employee.userId, relationship: 'SELF' as const }]
          : []),
        ...input.respondents,
      ];
      await tx.feedbackRespondent.createMany({
        data: respondents.map((x) => ({
          tenantId: actor.tenantId,
          requestId: r.id,
          userId: x.userId,
          relationship: x.relationship,
        })),
      });
      await this.notifyRespondents(
        tx,
        r,
        toPerson(subject).displayName,
        respondents.map((x) => x.userId),
      );
      await audit(
        tx,
        'talent.feedback_requested',
        { type: 'feedback_request', id: r.id },
        {
          subjectEmploymentId: subject.id,
          respondents: respondents.length,
        },
      );
      const row = await this.load(tx, r.id);
      return (
        await this.withRequester(tx, [this.toRequest(row, { subject: false, manage: true })])
      )[0]!;
    });
  }

  private async managed(tx: TenantTransaction, id: string) {
    const r = await this.load(tx, id);
    const role = await this.roleOf(tx, r);
    if (!role.manage) throw new ForbiddenError();
    if (r.status !== 'OPEN')
      throw talentViolation('FEEDBACK_CLOSED', 'This feedback is closed.', 409);
    return r;
  }

  addRespondents(
    id: string,
    input: z.output<typeof addRespondentsSchema>,
  ): Promise<FeedbackRequest> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const r = await this.managed(tx, id);
      await this.checkRespondents(
        tx,
        r.subject.employee.userId,
        input.respondents,
        r.respondents.map((x) => x.userId),
      );
      await tx.feedbackRespondent.createMany({
        data: input.respondents.map((x) => ({
          tenantId: actor.tenantId,
          requestId: id,
          userId: x.userId,
          relationship: x.relationship,
        })),
      });
      await this.notifyRespondents(
        tx,
        r,
        toPerson(r.subject).displayName,
        input.respondents.map((x) => x.userId),
      );
      await audit(
        tx,
        'talent.feedback_respondents_added',
        { type: 'feedback_request', id },
        {
          added: input.respondents.length,
        },
      );
      return this.toRequest(await this.load(tx, id), { subject: false, manage: true });
    });
  }

  close(id: string): Promise<FeedbackRequest> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const r = await this.managed(tx, id);
      if (!r.respondents.some((x) => x.status === 'SUBMITTED'))
        throw talentViolation('NO_RESPONSE', 'Nobody has answered yet.');
      await tx.feedbackRequest.update({
        where: { id },
        data: { status: 'CLOSED', closedAt: new Date(), closedBy: actor.userId },
      });
      await this.notifications.notify(tx, {
        eventType: 'talent.feedback_completed',
        recipients: [r.subject.employee.userId, r.requestedBy],
        exclude: [actor.userId],
        values: { subjectName: toPerson(r.subject).displayName },
        link: `/app/talent/feedback/${id}`,
        entity: { type: 'feedback_request', id },
        dedupKey: `talent.feedback_completed:${id}`,
      });
      await audit(
        tx,
        'talent.feedback_closed',
        { type: 'feedback_request', id },
        {
          submitted: r.respondents.filter((x) => x.status === 'SUBMITTED').length,
        },
      );
      return this.toRequest(await this.load(tx, id), { subject: false, manage: true });
    });
  }

  cancel(id: string): Promise<FeedbackRequest> {
    return this.db.run(async (tx) => {
      await this.managed(tx, id);
      await tx.feedbackRequest.update({ where: { id }, data: { status: 'CANCELLED' } });
      await audit(tx, 'talent.feedback_cancelled', { type: 'feedback_request', id }, {});
      return this.toRequest(await this.load(tx, id), { subject: false, manage: true });
    });
  }

  /**
   * Résultats agrégés : seulement une fois la demande close (une lecture en cours, comparée
   * avant / après une réponse, trahirait son auteur).
   */
  results(id: string): Promise<FeedbackResults> {
    return this.db.run(async (tx) => {
      const r = await this.load(tx, id);
      await this.roleOf(tx, r);
      if (r.status !== 'CLOSED')
        throw talentViolation(
          'WRONG_STEP',
          'Results are available once the feedback is closed.',
          409,
        );
      const questions = r.questions as unknown as Question[];
      const submitted = await tx.feedbackRespondent.findMany({
        where: { requestId: id, status: 'SUBMITTED' },
        select: { relationship: true, answers: true },
      });
      return {
        requestId: r.id,
        subject: toPerson(r.subject),
        template: { id: r.template.id, code: r.template.code, labels: labelsOf(r.template.labels) },
        questions,
        anonymityThreshold: r.anonymityThreshold,
        ...aggregateFeedback(
          questions,
          submitted.map((s) => ({
            relationship: s.relationship,
            answers: s.answers as Record<string, number | boolean | string>,
          })),
          r.anonymityThreshold,
        ),
      };
    });
  }

  // ---- Répondants ------------------------------------------------------------------------
  private toTask(
    x: Prisma.FeedbackRespondentGetPayload<{
      include: {
        request: { include: { subject: { select: ReturnType<typeof employmentSelect> } } };
      };
    }>,
  ): FeedbackTask {
    return {
      respondentId: x.id,
      requestId: x.requestId,
      subjectName: toPerson(x.request.subject).displayName,
      relationship: x.relationship,
      anonymous: !NON_ANONYMOUS_RELATIONSHIPS.includes(x.relationship),
      dueDate: isoDay(x.request.dueDate),
      requestStatus: x.request.status,
      status: x.status,
      questions: x.request.questions as unknown as Question[],
      answers: (x.answers as Record<string, unknown> | null) ?? null,
    };
  }

  /** Mes questionnaires à remplir (demandes ouvertes) */
  tasks(): Promise<FeedbackTask[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) =>
      (
        await tx.feedbackRespondent.findMany({
          where: { userId: actor.userId, request: { status: 'OPEN' } },
          include: { request: { include: { subject: { select: employmentSelect() } } } },
          orderBy: { createdAt: 'desc' },
        })
      ).map((x) => this.toTask(x)),
    );
  }

  private async myTask(tx: TenantTransaction, respondentId: string) {
    const x = await tx.feedbackRespondent.findUnique({
      where: { id: respondentId },
      include: { request: { include: { subject: { select: employmentSelect() } } } },
    });
    if (!x || x.userId !== currentTenantActor().userId) throw new ResourceNotFoundError();
    if (x.request.status !== 'OPEN')
      throw talentViolation('FEEDBACK_CLOSED', 'This feedback is closed.', 409);
    if (x.status !== 'PENDING')
      throw talentViolation('ALREADY_ANSWERED', 'You already answered or declined.', 409);
    return x;
  }

  answer(
    respondentId: string,
    answers: Record<string, unknown>,
    submit: boolean,
  ): Promise<FeedbackTask> {
    return this.db.run(async (tx) => {
      const x = await this.myTask(tx, respondentId);
      const issues = answerIssues(x.request.questions as unknown as Question[], answers);
      const blocking = submit ? issues : issues.filter((i) => i.code !== 'REQUIRED');
      if (blocking.length)
        throw talentViolation(
          'ANSWERS_INCOMPLETE',
          blocking.map((i) => `${i.key}: ${i.code}`).join('; '),
          400,
        );
      await tx.feedbackRespondent.update({
        where: { id: respondentId },
        data: {
          answers: answers as Prisma.InputJsonValue,
          ...(submit && { status: 'SUBMITTED', submittedAt: new Date() }),
        },
      });
      if (submit)
        await audit(
          tx,
          'talent.feedback_submitted',
          { type: 'feedback_request', id: x.requestId },
          {},
        );
      return this.toTask(
        (await tx.feedbackRespondent.findUnique({
          where: { id: respondentId },
          include: { request: { include: { subject: { select: employmentSelect() } } } },
        }))!,
      );
    });
  }

  decline(respondentId: string): Promise<FeedbackTask> {
    return this.db.run(async (tx) => {
      const x = await this.myTask(tx, respondentId);
      await tx.feedbackRespondent.update({
        where: { id: respondentId },
        data: { status: 'DECLINED', declinedAt: new Date(), answers: Prisma.DbNull },
      });
      await audit(
        tx,
        'talent.feedback_declined',
        { type: 'feedback_request', id: x.requestId },
        {},
      );
      return { ...this.toTask(x), status: 'DECLINED', answers: null };
    });
  }
}
