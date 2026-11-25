import {
  type EvaluationAnswers,
  type EvaluationTask,
  type MyTraining,
  type Participant,
  type Question,
  type TrainingSession,
  type TrainingSessionDetail,
  answerIssues,
  type trainingAttendanceSchema,
  type trainingEnrollSchema,
  type trainingSessionInputSchema,
  type updateTrainingSessionSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { NotificationsService } from '../notifications/index.js';
import { managersOfEmployment } from '../workflow/index.js';
import { renderAttestationPdf } from './attestation-pdf.js';
import { SkillsService } from './skills.service.js';
import { TrainingCatalogService } from './training-catalog.service.js';
import {
  audit,
  companyAllowed,
  companyWhere,
  displayName,
  isoDay,
  labelsOf,
  namesAt,
  num,
  toDay,
  trainingViolation,
  utcToday,
} from './training-common.js';

const MANAGE = 'training.session:manage' as const;
const DAY = 86_400_000;
const KIND_LABELS = {
  HOT: { fr: 'à chaud', en: 'end-of-training', ar: 'الفورية' },
  COLD: { fr: 'à froid', en: 'follow-up', ar: 'المؤجلة' },
} as const;

const sessionInclude = {
  course: { select: { id: true, code: true, title: true, durationHours: true } },
  company: {
    select: { id: true, legalName: true, tradeName: true, countryCode: true, currencyCode: true },
  },
  _count: { select: { participants: { where: { status: { not: 'CANCELLED' } } } } },
} as const;
type SessionRow = Prisma.TrainingSessionGetPayload<{ include: typeof sessionInclude }>;

/**
 * Sessions de formation (ADR-067) : par société (périmètre `training.session:manage`) ;
 * inscriptions dans la limite des places, présences et heures, résultat ; clôture : compétences
 * acquises, évaluations à chaud ouvertes, à froid programmées, attestations disponibles. Une
 * session clôturée ou annulée ne change plus (contrôlé par la base).
 */
@Injectable()
export class TrainingSessionsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly notifications: NotificationsService,
    private readonly skills: SkillsService,
    private readonly catalog: TrainingCatalogService,
  ) {}

  private toSession(s: SessionRow): TrainingSession {
    return {
      id: s.id,
      reference: s.reference,
      courseId: s.courseId,
      courseCode: s.course.code,
      courseTitle: s.course.title,
      companyId: s.companyId,
      companyName: s.company.tradeName ?? s.company.legalName,
      currencyCode: s.currencyCode,
      startDate: isoDay(s.startDate),
      endDate: isoDay(s.endDate),
      hours: Number(s.hours),
      location: s.location,
      trainerName: s.trainerName,
      capacity: s.capacity,
      cost: Number(s.cost),
      notes: s.notes,
      status: s.status,
      cancellationReason: s.cancellationReason,
      enrolled: s._count.participants,
      completedAt: s.completedAt?.toISOString() ?? null,
      canManage: companyAllowed(MANAGE, s.company),
    };
  }

  /** Session de son périmètre ; hors périmètre : introuvable */
  private async load(tx: TenantTransaction, id: string): Promise<SessionRow> {
    const s = await tx.trainingSession.findUnique({ where: { id }, include: sessionInclude });
    if (!s || !companyAllowed(MANAGE, s.company)) throw new ResourceNotFoundError();
    return s;
  }

  private open(s: { status: string }) {
    if (s.status === 'COMPLETED' || s.status === 'CANCELLED') {
      throw trainingViolation('SESSION_CLOSED', `This session is ${s.status.toLowerCase()}.`, 409);
    }
  }

  async list(query: {
    companyId?: string | undefined;
    status?: TrainingSession['status'] | undefined;
    year?: number | undefined;
  }): Promise<TrainingSession[]> {
    const where = companyWhere(MANAGE);
    if (!where) return [];
    return this.db.run(async (tx) =>
      (
        await tx.trainingSession.findMany({
          where: {
            company: where,
            ...(query.companyId && { companyId: query.companyId }),
            ...(query.status && { status: query.status }),
            ...(query.year && {
              startDate: {
                gte: toDay(`${query.year}-01-01`),
                lte: toDay(`${query.year}-12-31`),
              },
            }),
          },
          include: sessionInclude,
          orderBy: [{ startDate: 'desc' }, { reference: 'asc' }],
          take: 500,
        })
      ).map((s) => this.toSession(s)),
    );
  }

  async create(input: z.output<typeof trainingSessionInputSchema>): Promise<TrainingSessionDetail> {
    const actor = currentTenantActor();
    const id = await this.db.run(async (tx) => {
      const company = await tx.company.findUnique({ where: { id: input.companyId } });
      if (!company || !companyAllowed(MANAGE, company)) throw new ResourceNotFoundError();
      const course = await tx.trainingCourse.findUnique({ where: { id: input.courseId } });
      if (!course || !course.isActive)
        throw trainingViolation('COURSE_INACTIVE', 'This course is not available.');
      const base = `${course.code}-${input.startDate.replace(/-/g, '')}`;
      const taken = await tx.trainingSession.count({ where: { reference: { startsWith: base } } });
      const s = await tx.trainingSession.create({
        data: {
          tenantId: actor.tenantId,
          reference: taken ? `${base}-${taken + 1}` : base,
          courseId: course.id,
          companyId: company.id,
          startDate: toDay(input.startDate),
          endDate: toDay(input.endDate),
          hours: input.hours ?? course.durationHours,
          location: input.location,
          trainerName: input.trainerName,
          capacity: input.capacity,
          cost: input.cost,
          currencyCode: company.currencyCode,
          notes: input.notes,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        },
      });
      await audit(
        tx,
        'training.session_created',
        { type: 'training_session', id: s.id },
        {
          reference: s.reference,
          companyId: company.id,
        },
      );
      return s.id;
    });
    return this.get(id);
  }

  async update(
    id: string,
    input: z.output<typeof updateTrainingSessionSchema>,
  ): Promise<TrainingSessionDetail> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const s = await this.load(tx, id);
      this.open(s);
      const start = input.startDate ?? isoDay(s.startDate);
      const end = input.endDate ?? isoDay(s.endDate);
      if (end < start)
        throw trainingViolation('INVALID_DATES', 'The end is before the start.', 400);
      if (input.capacity && input.capacity < s._count.participants) {
        throw trainingViolation('SESSION_FULL', 'More people are already enrolled.');
      }
      await tx.trainingSession.update({
        where: { id },
        data: {
          ...(input.location !== undefined && { location: input.location }),
          ...(input.trainerName !== undefined && { trainerName: input.trainerName }),
          ...(input.capacity !== undefined && { capacity: input.capacity }),
          ...(input.cost !== undefined && { cost: input.cost }),
          ...(input.notes !== undefined && { notes: input.notes }),
          ...(input.startDate && { startDate: toDay(input.startDate) }),
          ...(input.endDate && { endDate: toDay(input.endDate) }),
          ...(input.hours !== undefined && { hours: input.hours ?? s.course.durationHours }),
          updatedBy: actor.userId,
        },
      });
      await audit(
        tx,
        'training.session_updated',
        { type: 'training_session', id },
        {
          fields: Object.keys(input),
        },
      );
    });
    return this.get(id);
  }

  async confirm(id: string): Promise<TrainingSessionDetail> {
    await this.db.run(async (tx) => {
      const s = await this.load(tx, id);
      if (s.status !== 'PLANNED') this.open(s);
      await tx.trainingSession.update({ where: { id }, data: { status: 'CONFIRMED' } });
      await audit(tx, 'training.session_confirmed', { type: 'training_session', id }, {});
    });
    return this.get(id);
  }

  /** Annulation : inscriptions annulées, demandes rendues à l'état « approuvée », personnes prévenues */
  async cancel(id: string, reason: string): Promise<TrainingSessionDetail> {
    await this.db.run(async (tx) => {
      const s = await this.load(tx, id);
      this.open(s);
      const active = await tx.trainingParticipant.findMany({
        where: { sessionId: id, status: { not: 'CANCELLED' } },
        select: {
          id: true,
          requestId: true,
          employment: { select: { employee: { select: { userId: true } } } },
        },
      });
      await tx.trainingParticipant.updateMany({
        where: { sessionId: id, status: { not: 'CANCELLED' } },
        data: { status: 'CANCELLED', result: null },
      });
      const requests = active.map((p) => p.requestId).filter((v): v is string => !!v);
      if (requests.length) {
        await tx.trainingRequest.updateMany({
          where: { id: { in: requests }, status: 'ENROLLED' },
          data: { status: 'APPROVED' },
        });
      }
      await tx.trainingSession.update({
        where: { id },
        data: { status: 'CANCELLED', cancellationReason: reason },
      });
      await this.notifications.notify(tx, {
        eventType: 'training.session_cancelled',
        recipients: active.map((p) => p.employment.employee.userId),
        exclude: [currentTenantActor().userId],
        values: {
          courseTitle: s.course.title,
          startDate: { date: isoDay(s.startDate) },
          endDate: { date: isoDay(s.endDate) },
          cancellationNote: reason,
        },
        link: '/app/training',
        entity: { type: 'training_session', id },
        dedupKey: `training.session_cancelled:${id}`,
      });
      await audit(
        tx,
        'training.session_cancelled',
        { type: 'training_session', id },
        {
          reason,
          participants: active.length,
        },
      );
    });
    return this.get(id);
  }

  // ---- Inscriptions -------------------------------------------------------------------
  async enroll(
    id: string,
    input: z.output<typeof trainingEnrollSchema>,
  ): Promise<TrainingSessionDetail> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      // Une inscription à la fois par session (places comptées sans course)
      await tx.$queryRaw`SELECT id FROM training_sessions WHERE id = ${id}::uuid FOR UPDATE`;
      const s = await this.load(tx, id);
      this.open(s);
      const employment = await tx.employment.findUnique({
        where: { id: input.employmentId },
        include: { employee: { select: { id: true, userId: true } } },
      });
      if (!employment) throw new ResourceNotFoundError();
      if (employment.companyId !== s.companyId) {
        throw trainingViolation('COMPANY_MISMATCH', 'This person works for another company.');
      }
      if (employment.terminationDate && employment.terminationDate < s.startDate) {
        throw trainingViolation('EMPLOYMENT_INACTIVE', 'This employment ends before the session.');
      }
      if (s.capacity !== null && s._count.participants >= s.capacity) {
        throw trainingViolation('SESSION_FULL', 'This session is full.');
      }
      let requestId: string | null = null;
      if (input.requestId) {
        const request = await tx.trainingRequest.findUnique({ where: { id: input.requestId } });
        if (!request || request.employmentId !== employment.id) throw new ResourceNotFoundError();
        if (request.status !== 'APPROVED') {
          throw trainingViolation('REQUEST_NOT_APPROVED', 'The request is not approved.');
        }
        if (request.courseId && request.courseId !== s.courseId) {
          throw trainingViolation('COMPANY_MISMATCH', 'The request is for another course.');
        }
        requestId = request.id;
      } else if (employment.employee.userId === actor.userId) {
        // Pour soi-même : seulement au titre d'une demande approuvée par une autre personne
        throw trainingViolation(
          'OWN_REQUEST',
          'You cannot enroll yourself without an approved request.',
          403,
        );
      }
      try {
        await tx.trainingParticipant.create({
          data: {
            tenantId: actor.tenantId,
            sessionId: id,
            employmentId: employment.id,
            requestId,
            enrolledBy: actor.userId,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw trainingViolation('ALREADY_ENROLLED', 'This person is already enrolled.', 409);
        }
        throw error;
      }
      if (requestId) {
        await tx.trainingRequest.update({ where: { id: requestId }, data: { status: 'ENROLLED' } });
      }
      await this.notifications.notify(tx, {
        eventType: 'training.enrolled',
        recipients: [employment.employee.userId],
        exclude: [actor.userId],
        values: {
          courseTitle: s.course.title,
          startDate: { date: isoDay(s.startDate) },
          endDate: { date: isoDay(s.endDate) },
          location: s.location,
          hours: Number(s.hours),
        },
        link: '/app/training',
        entity: { type: 'training_session', id },
        dedupKey: `training.enrolled:${id}:${employment.id}:${Date.now()}`,
      });
      await audit(
        tx,
        'training.enrolled',
        { type: 'employee', id: employment.employeeId },
        {
          sessionId: id,
          reference: s.reference,
          requestId,
        },
      );
    });
    return this.get(id);
  }

  async unenroll(id: string, participantId: string): Promise<TrainingSessionDetail> {
    await this.db.run(async (tx) => {
      const s = await this.load(tx, id);
      this.open(s);
      const p = await tx.trainingParticipant.findFirst({
        where: { id: participantId, sessionId: id, status: { not: 'CANCELLED' } },
        include: { employment: { select: { employeeId: true } } },
      });
      if (!p) throw new ResourceNotFoundError();
      await tx.trainingParticipant.update({
        where: { id: p.id },
        data: { status: 'CANCELLED', result: null, hoursAttended: null },
      });
      if (p.requestId) {
        await tx.trainingRequest.updateMany({
          where: { id: p.requestId, status: 'ENROLLED' },
          data: { status: 'APPROVED' },
        });
      }
      await audit(
        tx,
        'training.unenrolled',
        { type: 'employee', id: p.employment.employeeId },
        {
          sessionId: id,
        },
      );
    });
    return this.get(id);
  }

  async attendance(
    id: string,
    participantId: string,
    input: z.output<typeof trainingAttendanceSchema>,
  ): Promise<TrainingSessionDetail> {
    await this.db.run(async (tx) => {
      const s = await this.load(tx, id);
      this.open(s);
      if (toDay(isoDay(s.startDate)) > utcToday()) {
        throw trainingViolation('SESSION_CLOSED', 'The session has not started yet.', 409);
      }
      const p = await tx.trainingParticipant.findFirst({
        where: { id: participantId, sessionId: id, status: { not: 'CANCELLED' } },
      });
      if (!p) throw new ResourceNotFoundError();
      const attended = input.status === 'ATTENDED';
      if (attended && input.hoursAttended !== null && input.hoursAttended > Number(s.hours)) {
        throw trainingViolation('INVALID_DATES', 'More hours than the session lasts.', 400);
      }
      await tx.trainingParticipant.update({
        where: { id: p.id },
        data: {
          status: input.status,
          hoursAttended: attended ? (input.hoursAttended ?? s.hours) : 0,
          result: attended ? input.result : null,
        },
      });
    });
    return this.get(id);
  }

  /**
   * Clôture : chaque inscrit doit être noté présent ou absent. Pour les présents : demande
   * satisfaite, compétences acquises (sauf échec), évaluation à chaud ouverte et prévenue,
   * évaluation à froid programmée.
   */
  async complete(id: string): Promise<TrainingSessionDetail> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      await tx.$queryRaw`SELECT id FROM training_sessions WHERE id = ${id}::uuid FOR UPDATE`;
      const s = await this.load(tx, id);
      this.open(s);
      if (toDay(isoDay(s.endDate)) > utcToday()) {
        throw trainingViolation('SESSION_CLOSED', 'The session is not over yet.', 409);
      }
      const participants = await tx.trainingParticipant.findMany({
        where: { sessionId: id, status: { not: 'CANCELLED' } },
        include: {
          employment: {
            select: {
              id: true,
              employeeId: true,
              employee: { select: { userId: true, personalInfo: namesAt(utcToday()) } },
            },
          },
        },
      });
      if (participants.some((p) => p.status === 'REGISTERED')) {
        throw trainingViolation(
          'ATTENDANCE_INCOMPLETE',
          'Record the attendance of every participant first.',
        );
      }
      const course = await tx.trainingCourse.findUniqueOrThrow({
        where: { id: s.courseId },
        include: { skills: true, hotQuestionnaire: true, coldQuestionnaire: true },
      });
      const now = new Date();
      const coldAt = new Date(toDay(isoDay(s.endDate)).getTime() + course.coldDelayDays * DAY);
      for (const p of participants.filter((x) => x.status === 'ATTENDED')) {
        if (p.requestId) {
          await tx.trainingRequest.updateMany({
            where: { id: p.requestId, status: 'ENROLLED' },
            data: { status: 'COMPLETED' },
          });
        }
        if (p.result !== 'FAILED' && course.skills.length) {
          await this.skills.acquireFromTraining(tx, {
            employeeId: p.employment.employeeId,
            participantId: p.id,
            skills: course.skills,
          });
        }
        for (const [kind, questionnaire, availableAt] of [
          ['HOT', course.hotQuestionnaire, now],
          ['COLD', course.coldQuestionnaire, coldAt],
        ] as const) {
          if (!questionnaire || !questionnaire.isActive) continue;
          const respondent =
            questionnaire.respondent === 'PARTICIPANT'
              ? p.employment.employee.userId
              : ((await managersOfEmployment(tx, p.employment.id, 1, utcToday()))[0] ?? null);
          if (!respondent) continue;
          const due = availableAt <= now;
          await tx.trainingEvaluation.create({
            data: {
              tenantId: actor.tenantId,
              participantId: p.id,
              kind,
              questionnaireId: questionnaire.id,
              questions: questionnaire.questions as Prisma.InputJsonValue,
              respondentUserId: respondent,
              availableAt,
              notifiedAt: due ? now : null,
            },
          });
          if (due) {
            await this.notifyEvaluation(tx, {
              respondent,
              kind,
              courseTitle: course.title,
              employeeName: displayName(p.employment.employee.personalInfo[0]),
              endDate: isoDay(s.endDate),
              participantId: p.id,
            });
          }
        }
      }
      await tx.trainingSession.update({
        where: { id },
        data: { status: 'COMPLETED', completedAt: now, completedBy: actor.userId },
      });
      await audit(
        tx,
        'training.session_completed',
        { type: 'training_session', id },
        {
          attended: participants.filter((p) => p.status === 'ATTENDED').length,
          absent: participants.filter((p) => p.status === 'ABSENT').length,
        },
      );
    });
    return this.get(id);
  }

  /**
   * Reprise d'une formation passée (import, ADR-079) : la session importée de la formation,
   * de la société et des dates est créée CLÔTURÉE au premier participant, les suivants y sont
   * ajoutés (autorisé par la base pour une session importée seulement). Présence, heures,
   * résultat et compétences acquises (sauf échec) ; ni demande, ni évaluation, ni notification.
   */
  async recordHistory(input: {
    companyId: string;
    employmentId: string;
    courseId: string;
    startDate: string;
    endDate: string;
    hoursAttended: number | null;
    result: 'PASSED' | 'FAILED' | null;
    sessionCost: number | null;
    trainerName: string | null;
    location: string | null;
  }): Promise<string> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const company = await tx.company.findUnique({ where: { id: input.companyId } });
      if (!company || !companyAllowed(MANAGE, company)) throw new ResourceNotFoundError();
      if (input.endDate < input.startDate) {
        throw trainingViolation('INVALID_DATES', 'The end date precedes the start date.', 400);
      }
      if (toDay(input.endDate) > utcToday()) {
        throw trainingViolation('INVALID_DATES', 'A past training must be over.', 400);
      }
      const employment = await tx.employment.findUnique({
        where: { id: input.employmentId },
        select: { id: true, companyId: true, employeeId: true, hireDate: true },
      });
      if (!employment) throw new ResourceNotFoundError();
      if (employment.companyId !== company.id) {
        throw trainingViolation('COMPANY_MISMATCH', 'The employee belongs to another company.');
      }
      if (toDay(input.endDate) < employment.hireDate) {
        throw trainingViolation('EMPLOYMENT_INACTIVE', 'The training ends before the hire date.');
      }
      const course = await tx.trainingCourse.findUnique({
        where: { id: input.courseId },
        include: { skills: true },
      });
      if (!course) throw new ResourceNotFoundError();
      // Session importée commune aux participants (verrou : deux lignes, une seule session)
      const lockKey = `training-history:${course.id}:${company.id}:${input.startDate}:${input.endDate}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      let session = await tx.trainingSession.findFirst({
        where: {
          courseId: course.id,
          companyId: company.id,
          startDate: toDay(input.startDate),
          endDate: toDay(input.endDate),
          imported: true,
        },
      });
      if (!session) {
        const base = `HIST-${course.code}-${input.startDate.replace(/-/g, '')}`;
        const taken = await tx.trainingSession.count({
          where: { reference: { startsWith: base } },
        });
        session = await tx.trainingSession.create({
          data: {
            tenantId: actor.tenantId,
            reference: taken ? `${base}-${taken + 1}` : base,
            courseId: course.id,
            companyId: company.id,
            startDate: toDay(input.startDate),
            endDate: toDay(input.endDate),
            hours: course.durationHours,
            location: input.location,
            trainerName: input.trainerName,
            cost: input.sessionCost ?? 0,
            currencyCode: company.currencyCode,
            status: 'COMPLETED',
            imported: true,
            completedAt: new Date(),
            completedBy: actor.userId,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          },
        });
      }
      const hours = input.hoursAttended ?? Number(session.hours);
      if (hours <= 0 || hours > Number(session.hours)) {
        throw trainingViolation('INVALID_DATES', 'Hours attended exceed the course duration.', 400);
      }
      const existing = await tx.trainingParticipant.findFirst({
        where: { sessionId: session.id, employmentId: employment.id, status: { not: 'CANCELLED' } },
        select: { id: true },
      });
      if (existing) {
        throw trainingViolation('ALREADY_ENROLLED', 'This training is already recorded.', 409);
      }
      const participant = await tx.trainingParticipant.create({
        data: {
          tenantId: actor.tenantId,
          sessionId: session.id,
          employmentId: employment.id,
          status: 'ATTENDED',
          hoursAttended: hours,
          result: input.result,
          enrolledBy: actor.userId,
        },
      });
      if (input.result !== 'FAILED' && course.skills.length) {
        await this.skills.acquireFromTraining(tx, {
          employeeId: employment.employeeId,
          participantId: participant.id,
          skills: course.skills,
          assessedOn: toDay(input.endDate),
        });
      }
      await audit(
        tx,
        'training.history_recorded',
        { type: 'training_session', id: session.id },
        { reference: session.reference, employmentId: employment.id },
      );
      return participant.id;
    });
  }

  private notifyEvaluation(
    tx: TenantTransaction,
    e: {
      respondent: string;
      kind: 'HOT' | 'COLD';
      courseTitle: string;
      employeeName: string;
      endDate: string;
      participantId: string;
    },
  ) {
    return this.notifications.notify(tx, {
      eventType: 'training.evaluation_available',
      recipients: [e.respondent],
      values: {
        courseTitle: e.courseTitle,
        evaluationKind: { labels: KIND_LABELS[e.kind] },
        employeeName: e.employeeName,
        endDate: { date: e.endDate },
      },
      link: '/app/training',
      entity: { type: 'training_participant', id: e.participantId },
      dedupKey: `training.evaluation:${e.participantId}:${e.kind}`,
    });
  }

  /** Évaluations à froid arrivées à échéance : leurs répondants sont prévenus (une fois) */
  async notifyDueEvaluations(tx: TenantTransaction, now = new Date()): Promise<number> {
    const due = await tx.trainingEvaluation.findMany({
      where: { status: 'PENDING', notifiedAt: null, availableAt: { lte: now } },
      include: {
        participant: {
          include: {
            session: { include: { course: { select: { title: true } } } },
            employment: {
              select: { employee: { select: { personalInfo: namesAt(utcToday()) } } },
            },
          },
        },
      },
      take: 500,
    });
    let sent = 0;
    for (const e of due) {
      const claimed = await tx.trainingEvaluation.updateMany({
        where: { id: e.id, notifiedAt: null },
        data: { notifiedAt: now },
      });
      if (!claimed.count || !e.respondentUserId) continue;
      await this.notifyEvaluation(tx, {
        respondent: e.respondentUserId,
        kind: e.kind,
        courseTitle: e.participant.session.course.title,
        employeeName: displayName(e.participant.employment.employee.personalInfo[0]),
        endDate: isoDay(e.participant.session.endDate),
        participantId: e.participantId,
      });
      sent++;
    }
    return sent;
  }

  // ---- Détail ------------------------------------------------------------------------
  async get(id: string): Promise<TrainingSessionDetail> {
    return this.db.run(async (tx) => {
      const s = await this.load(tx, id);
      const rows = await tx.trainingParticipant.findMany({
        where: { sessionId: id },
        include: {
          employment: {
            select: {
              id: true,
              employeeId: true,
              employeeNumber: true,
              employee: { select: { personalInfo: namesAt(utcToday()) } },
            },
          },
          evaluations: { select: { kind: true, status: true, availableAt: true } },
        },
        orderBy: { enrolledAt: 'asc' },
      });
      const now = new Date();
      const evalState = (
        evals: { kind: string; status: string; availableAt: Date }[],
        kind: 'HOT' | 'COLD',
      ) => {
        const e = evals.find((x) => x.kind === kind);
        if (!e) return 'NONE' as const;
        if (e.status === 'SUBMITTED') return 'SUBMITTED' as const;
        return kind === 'COLD' && e.availableAt > now
          ? ('SCHEDULED' as const)
          : ('PENDING' as const);
      };
      const participants: Participant[] = rows.map((p) => ({
        id: p.id,
        sessionId: p.sessionId,
        employmentId: p.employmentId,
        employeeId: p.employment.employeeId,
        employeeName: displayName(p.employment.employee.personalInfo[0]),
        employeeNumber: p.employment.employeeNumber,
        requestId: p.requestId,
        status: p.status,
        hoursAttended: num(p.hoursAttended),
        result: p.result,
        hotEvaluation: evalState(p.evaluations, 'HOT') as Participant['hotEvaluation'],
        coldEvaluation: evalState(p.evaluations, 'COLD') as Participant['coldEvaluation'],
      }));
      return {
        ...this.toSession(s),
        participants,
        evaluations: await this.evaluationResults(tx, id),
      };
    });
  }

  /** Résultats agrégés (moyennes, oui, répartition des choix, commentaires) — sans nominatif */
  private async evaluationResults(tx: TenantTransaction, sessionId: string) {
    const evals = await tx.trainingEvaluation.findMany({
      where: { participant: { sessionId } },
      include: { questionnaire: { select: { labels: true } } },
    });
    return (['HOT', 'COLD'] as const)
      .map((kind) => {
        const list = evals.filter((e) => e.kind === kind);
        if (!list.length) return null;
        const questions = list[0]!.questions as unknown as Question[];
        const submitted = list.filter((e) => e.status === 'SUBMITTED');
        const answers = submitted.map((e) => (e.answers ?? {}) as Record<string, unknown>);
        return {
          kind,
          questionnaire: labelsOf(list[0]!.questionnaire.labels),
          expected: list.length,
          submitted: submitted.length,
          questions: questions.map((q) => {
            const values = answers.map((a) => a[q.key]).filter((v) => v !== undefined && v !== '');
            const numbers = values.filter((v): v is number => typeof v === 'number');
            const counts: Record<string, number> = {};
            if (q.type === 'CHOICE') {
              for (const v of values) counts[String(v)] = (counts[String(v)] ?? 0) + 1;
            }
            return {
              key: q.key,
              labels: q.labels as Record<string, string>,
              type: q.type,
              average:
                q.type === 'RATING' && numbers.length
                  ? Math.round((numbers.reduce((a, b) => a + b, 0) / numbers.length) * 100) / 100
                  : null,
              yes: q.type === 'YES_NO' ? values.filter((v) => v === true).length : null,
              counts: q.type === 'CHOICE' ? counts : null,
              comments: q.type === 'TEXT' ? values.map(String) : [],
            };
          }),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }

  // ---- Attestations --------------------------------------------------------------------
  private async attestation(tx: TenantTransaction, participantId: string) {
    const p = await tx.trainingParticipant.findUnique({
      where: { id: participantId },
      include: {
        session: {
          include: {
            course: { include: { provider: { select: { name: true } } } },
            company: true,
          },
        },
        employment: {
          select: { employee: { select: { userId: true, personalInfo: namesAt(utcToday()) } } },
        },
      },
    });
    if (!p) throw new ResourceNotFoundError();
    return p;
  }

  private async renderAttestation(
    tx: TenantTransaction,
    p: Awaited<ReturnType<TrainingSessionsService['attestation']>>,
  ) {
    if (p.session.status !== 'COMPLETED' || p.status !== 'ATTENDED' || p.result === 'FAILED') {
      throw trainingViolation('NOT_ATTENDED', 'No certificate: the training was not completed.');
    }
    const company = p.session.company;
    const branding = await tx.tenantBranding.findUnique({
      where: { tenantId: currentTenantActor().tenantId },
    });
    const settings = await this.catalog.attestationSettings(tx);
    const employeeName = displayName(p.employment.employee.personalInfo[0]);
    return {
      fileName: `attestation-${p.session.reference}-${employeeName.replace(/[^\w-]+/g, '_')}.pdf`,
      pdf: await renderAttestationPdf({
        settings,
        companyName: company.tradeName ?? company.legalName,
        identifiers: [
          ...(company.registrationNumber
            ? [{ label: "N° d'immatriculation", value: company.registrationNumber }]
            : []),
          ...(company.taxId ? [{ label: 'Identifiant fiscal', value: company.taxId }] : []),
        ],
        logo: branding?.logo ? Buffer.from(branding.logo) : null,
        accent: branding?.primaryColor ?? null,
        employeeName,
        courseTitle: p.session.course.title,
        providerName: p.session.course.provider?.name ?? null,
        startDate: isoDay(p.session.startDate),
        endDate: isoDay(p.session.endDate),
        hours: num(p.hoursAttended) ?? Number(p.session.hours),
        issuedAt: p.session.completedAt ?? new Date(),
      }),
    };
  }

  /** Attestation d'un participant (gestion des sessions de sa société) */
  attestationFor(participantId: string) {
    return this.db.run(async (tx) => {
      const p = await this.attestation(tx, participantId);
      if (!companyAllowed(MANAGE, p.session.company)) throw new ResourceNotFoundError();
      await audit(
        tx,
        'training.attestation_issued',
        { type: 'training_participant', id: p.id },
        {},
      );
      return this.renderAttestation(tx, p);
    });
  }

  /** Sa propre attestation */
  myAttestation(participantId: string) {
    return this.db.run(async (tx) => {
      const p = await this.attestation(tx, participantId);
      if (p.employment.employee.userId !== currentTenantActor().userId)
        throw new ResourceNotFoundError();
      return this.renderAttestation(tx, p);
    });
  }

  // ---- Libre-service ----------------------------------------------------------------
  async myTrainings(): Promise<MyTraining[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const rows = await tx.trainingParticipant.findMany({
        where: { employment: { employee: { userId: actor.userId } }, status: { not: 'CANCELLED' } },
        include: { session: { include: { course: { select: { title: true } } } } },
        orderBy: { session: { startDate: 'desc' } },
      });
      return rows.map((p) => ({
        participantId: p.id,
        sessionId: p.sessionId,
        courseTitle: p.session.course.title,
        startDate: isoDay(p.session.startDate),
        endDate: isoDay(p.session.endDate),
        location: p.session.location,
        sessionStatus: p.session.status,
        status: p.status,
        hoursAttended: num(p.hoursAttended),
        result: p.result,
        attestation:
          p.session.status === 'COMPLETED' && p.status === 'ATTENDED' && p.result !== 'FAILED',
      }));
    });
  }

  /** Évaluations à remplir (disponibles) et remises, dont on est le répondant */
  async myEvaluations(): Promise<EvaluationTask[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const rows = await tx.trainingEvaluation.findMany({
        where: { respondentUserId: actor.userId, availableAt: { lte: new Date() } },
        include: {
          questionnaire: { select: { labels: true } },
          participant: {
            include: {
              session: { include: { course: { select: { title: true } } } },
              employment: {
                select: { employee: { select: { personalInfo: namesAt(utcToday()) } } },
              },
            },
          },
        },
        orderBy: { availableAt: 'desc' },
        take: 100,
      });
      return rows.map((e) => ({
        id: e.id,
        kind: e.kind,
        courseTitle: e.participant.session.course.title,
        employeeName: displayName(e.participant.employment.employee.personalInfo[0]),
        sessionEnd: isoDay(e.participant.session.endDate),
        availableAt: e.availableAt.toISOString(),
        status: e.status,
        questionnaire: labelsOf(e.questionnaire.labels),
        questions: e.questions as unknown as Question[],
      }));
    });
  }

  async submitEvaluation(id: string, input: EvaluationAnswers): Promise<EvaluationTask[]> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const e = await tx.trainingEvaluation.findUnique({ where: { id } });
      if (!e || e.respondentUserId !== actor.userId) throw new ResourceNotFoundError();
      if (e.status !== 'PENDING' || e.availableAt > new Date()) {
        throw trainingViolation(
          'EVALUATION_NOT_AVAILABLE',
          'This evaluation cannot be answered.',
          409,
        );
      }
      const issues = answerIssues(e.questions as unknown as Question[], input.answers);
      if (issues.length) {
        throw trainingViolation(
          'INVALID_ANSWERS',
          issues.map((i) => `${i.key}: ${i.code}`).join('; '),
          400,
        );
      }
      await tx.trainingEvaluation.update({
        where: { id },
        data: { status: 'SUBMITTED', answers: input.answers, submittedAt: new Date() },
      });
      await audit(
        tx,
        'training.evaluation_submitted',
        { type: 'training_participant', id: e.participantId },
        {
          kind: e.kind,
        },
      );
    });
    return this.myEvaluations();
  }
}
