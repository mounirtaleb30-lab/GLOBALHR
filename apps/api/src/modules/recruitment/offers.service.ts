import {
  type Application,
  type ConvertResult,
  type convertSchema,
  type offerInputSchema,
} from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  ConflictError,
  ForbiddenError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../core/errors/domain-error.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { EmployeesService } from '../employee/index.js';
import { UsersService } from '../iam/users/users.service.js';
import { NotificationsService } from '../notifications/index.js';
import {
  type CompletionStatus,
  type SubjectHandler,
  WorkflowService,
  WorkflowSubjectRegistry,
} from '../workflow/index.js';
import { ApplicationsService, type ApplicationRow } from './applications.service.js';
import { renderOfferPdf } from './offer-pdf.js';
import {
  MANAGE,
  audit,
  candidateName,
  isoDay,
  labelsOf,
  recruitmentViolation,
  stagesOf,
  toDay,
} from './recruitment-common.js';

const LIVE = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ACCEPTED'] as const;

/**
 * Propositions d'embauche (ADR-072) : salaire chiffré (clé du client), circuit « Proposition
 * d'embauche » (dépassement de la fourchette de la demande en variable), promesse en PDF une
 * fois approuvée, réponse du candidat, puis conversion en collaborateur : dossier, emploi,
 * affectation et contrat pré-remplis en une transaction, poste nominatif pourvu, demande
 * pourvue à l'effectif atteint, compte invité si l'acteur en a le droit.
 */
@Injectable()
export class OffersService implements SubjectHandler, OnModuleInit {
  readonly type = 'JOB_OFFER' as const;

  constructor(
    private readonly db: TenantDatabase,
    private readonly applications: ApplicationsService,
    private readonly cipher: TenantDataCipher,
    private readonly workflows: WorkflowService,
    private readonly registry: WorkflowSubjectRegistry,
    private readonly notifications: NotificationsService,
    private readonly employees: EmployeesService,
    private readonly users: UsersService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  private assertManage() {
    if (!currentTenantActor().capabilities.has(MANAGE)) throw new ForbiddenError();
  }

  private async active(tx: TenantTransaction, id: string): Promise<ApplicationRow> {
    this.assertManage();
    const a = await this.applications.load(tx, id);
    if (a.status !== 'ACTIVE')
      throw recruitmentViolation('APPLICATION_CLOSED', 'This application is closed.', 409);
    if (a.candidate.anonymizedAt)
      throw recruitmentViolation('CANDIDATE_ANONYMIZED', 'This candidate was anonymized.', 409);
    return a;
  }

  private reload(tx: TenantTransaction, id: string): Promise<Application> {
    return this.applications.load(tx, id).then((a) => this.applications.toDto(tx, a));
  }

  private event(
    tx: TenantTransaction,
    applicationId: string,
    kind: string,
    stageCode: string | null,
  ) {
    const actor = currentTenantActor();
    return tx.applicationEvent.create({
      data: { tenantId: actor.tenantId, applicationId, kind, stageCode, createdBy: actor.userId },
    });
  }

  /** Proposition soumise d'emblée au circuit ; la candidature passe à l'étape « proposition » */
  create(applicationId: string, input: z.output<typeof offerInputSchema>): Promise<Application> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const a = await this.active(tx, applicationId);
      const live = await tx.jobOffer.findFirst({
        where: { applicationId, status: { in: [...LIVE] } },
        select: { id: true },
      });
      if (live) throw recruitmentViolation('OFFER_EXISTS', 'An offer is already in progress.', 409);
      if (input.probationEndDate && input.probationEndDate <= input.startDate)
        throw new ValidationFailedError([
          {
            path: 'probationEndDate',
            code: 'invalid',
            message: 'The probation must end after the start date.',
          },
        ]);
      if (
        input.contractTypeId &&
        !(await tx.contractType.findUnique({
          where: { id: input.contractTypeId },
          select: { id: true },
        }))
      )
        throw new ResourceNotFoundError('Unknown contract type.');
      const requisition = await tx.jobRequisition.findUniqueOrThrow({
        where: { id: a.opening.requisition.id },
        select: { salaryMax: true, currencyCode: true, company: { select: { code: true } } },
      });
      const aboveBudget =
        requisition.salaryMax !== null && input.salary > Number(requisition.salaryMax);
      const definition = await this.workflows.activeDefinitionFor(tx, 'JOB_OFFER');
      if (!definition)
        throw recruitmentViolation(
          'APPROVAL_REQUIRED',
          'No approval workflow is active for job offers: ask your HR department.',
        );
      const id = uuidv7();
      const instanceId = uuidv7();
      await tx.jobOffer.create({
        data: {
          id,
          tenantId: actor.tenantId,
          applicationId,
          salaryEnc: await this.cipher.encrypt(
            tx,
            actor.tenantId,
            String(input.salary),
            `job-offer:${id}`,
          ),
          currencyCode: requisition.currencyCode,
          startDate: toDay(input.startDate),
          contractTypeId: input.contractTypeId,
          probationEndDate: input.probationEndDate ? toDay(input.probationEndDate) : null,
          conditions: input.conditions,
          aboveBudget,
          status: 'PENDING_APPROVAL',
          workflowInstanceId: instanceId,
          createdBy: actor.userId,
        },
      });
      await this.workflows.start(tx, {
        ...definition,
        instanceId,
        subjectType: 'JOB_OFFER',
        subjectId: id,
        initiatorUserId: actor.userId,
        context: { salary: input.salary, aboveBudget, companyCode: requisition.company.code },
        excludedUserIds: [actor.userId],
      });
      // Étape « proposition » du pipeline (la première de ce type), si elle est plus avancée
      const stages = stagesOf(a.opening.stages);
      const offerStage = stages.findIndex((s) => s.kind === 'OFFER');
      const current = stages.findIndex((s) => s.code === a.stageCode);
      if (offerStage > current) {
        const furthest = stages.findIndex((s) => s.code === a.furthestStage);
        const code = stages[offerStage]!.code;
        await tx.jobApplication.update({
          where: { id: applicationId },
          data: { stageCode: code, ...(offerStage > furthest && { furthestStage: code }) },
        });
      }
      await this.event(
        tx,
        applicationId,
        'OFFER_PROPOSED',
        offerStage >= 0 ? stages[offerStage]!.code : null,
      );
      await audit(
        tx,
        'recruitment.offer_proposed',
        { type: 'job_offer', id },
        { applicationId, aboveBudget },
      );
      return this.reload(tx, applicationId);
    });
  }

  private async currentOffer(tx: TenantTransaction, applicationId: string) {
    const offer = await tx.jobOffer.findFirst({
      where: { applicationId },
      orderBy: { createdAt: 'desc' },
    });
    if (!offer) throw new ResourceNotFoundError('No offer.');
    return offer;
  }

  /** Retrait de la proposition (avant acceptation) */
  cancel(applicationId: string): Promise<Application> {
    return this.db.run(async (tx) => {
      await this.active(tx, applicationId);
      const offer = await this.currentOffer(tx, applicationId);
      if (!['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(offer.status))
        throw recruitmentViolation(
          'OFFER_WRONG_STATUS',
          'This offer can no longer be withdrawn.',
          409,
        );
      if (offer.status === 'PENDING_APPROVAL' && offer.workflowInstanceId)
        await this.workflows.cancel(tx, offer.workflowInstanceId);
      await tx.jobOffer.update({ where: { id: offer.id }, data: { status: 'CANCELLED' } });
      await this.event(tx, applicationId, 'OFFER_CANCELLED', null);
      await audit(tx, 'recruitment.offer_cancelled', { type: 'job_offer', id: offer.id }, {});
      return this.reload(tx, applicationId);
    });
  }

  /** Réponse du candidat à une proposition approuvée (saisie par le recruteur) */
  respond(applicationId: string, accepted: boolean): Promise<Application> {
    return this.db.run(async (tx) => {
      await this.active(tx, applicationId);
      const offer = await this.currentOffer(tx, applicationId);
      if (offer.status !== 'APPROVED')
        throw recruitmentViolation(
          'OFFER_WRONG_STATUS',
          'Only an approved offer can be answered.',
          409,
        );
      await tx.jobOffer.update({
        where: { id: offer.id },
        data: { status: accepted ? 'ACCEPTED' : 'DECLINED', respondedAt: new Date() },
      });
      await this.event(tx, applicationId, accepted ? 'OFFER_ACCEPTED' : 'OFFER_DECLINED', null);
      await audit(
        tx,
        `recruitment.offer_${accepted ? 'accepted' : 'declined'}`,
        { type: 'job_offer', id: offer.id },
        {},
      );
      return this.reload(tx, applicationId);
    });
  }

  /** Promesse d'embauche (PDF) d'une proposition approuvée ou acceptée */
  pdf(applicationId: string): Promise<{ pdf: Buffer; fileName: string }> {
    const actor = currentTenantActor();
    this.assertManage();
    return this.db.run(async (tx) => {
      const a = await this.applications.load(tx, applicationId);
      const offer = await this.currentOffer(tx, applicationId);
      if (offer.status !== 'APPROVED' && offer.status !== 'ACCEPTED')
        throw recruitmentViolation('OFFER_WRONG_STATUS', 'The offer is not approved.', 409);
      const opening = await tx.jobOpening.findUniqueOrThrow({
        where: { id: a.opening.id },
        select: {
          reference: true,
          location: true,
          contractLabel: true,
          company: { select: { legalName: true, tradeName: true } },
        },
      });
      const contractType = offer.contractTypeId
        ? await tx.contractType.findUnique({
            where: { id: offer.contractTypeId },
            select: { labels: true },
          })
        : null;
      const branding = await tx.tenantBranding.findUnique({ where: { tenantId: actor.tenantId } });
      const name = candidateName(a.candidate);
      const pdf = await renderOfferPdf({
        companyName: opening.company.tradeName ?? opening.company.legalName,
        candidateName: name,
        positionTitle: a.opening.title,
        startDate: isoDay(offer.startDate),
        salary: Number(
          await this.cipher.decrypt(tx, actor.tenantId, offer.salaryEnc, `job-offer:${offer.id}`),
        ),
        currencyCode: offer.currencyCode,
        contractLabel: contractType
          ? (labelsOf(contractType.labels).fr ?? null)
          : opening.contractLabel,
        probationEndDate: offer.probationEndDate ? isoDay(offer.probationEndDate) : null,
        conditions: offer.conditions,
        location: opening.location,
        reference: opening.reference,
        issuedAt: offer.decidedAt ?? new Date(),
        accent: branding?.primaryColor ?? null,
      });
      await audit(tx, 'recruitment.offer_letter_issued', { type: 'job_offer', id: offer.id }, {});
      return {
        pdf,
        fileName: `promesse-${opening.reference}-${name.replace(/[^\w-]+/g, '_')}.pdf`,
      };
    });
  }

  // ---- Conversion en collaborateur ------------------------------------------------------
  async convert(
    applicationId: string,
    input: z.output<typeof convertSchema>,
  ): Promise<ConvertResult> {
    const actor = currentTenantActor();
    this.assertManage();
    // L'embauche relève de la gestion des dossiers (périmètre vérifié par l'embauche elle-même)
    if (!actor.capabilities.has('employee.record:manage')) throw new ForbiddenError();
    const done = await this.db.unitOfWork(async (tx) => {
      const a = await this.applications.load(tx, applicationId);
      if (a.status === 'HIRED') throw recruitmentViolation('ALREADY_HIRED', 'Already hired.', 409);
      if (a.status !== 'ACTIVE')
        throw recruitmentViolation('APPLICATION_CLOSED', 'This application is closed.', 409);
      const offer = await tx.jobOffer.findFirst({
        where: { applicationId },
        orderBy: { createdAt: 'desc' },
      });
      if (offer?.status !== 'ACCEPTED')
        throw recruitmentViolation('OFFER_NOT_ACCEPTED', 'The offer has not been accepted.', 409);
      const requisition = await tx.jobRequisition.findUniqueOrThrow({
        where: { id: a.opening.requisition.id },
        select: {
          id: true,
          companyId: true,
          jobId: true,
          orgUnitId: true,
          positionId: true,
          headcount: true,
          status: true,
        },
      });
      const detail = await this.employees.hire({
        firstName: a.candidate.firstName,
        lastName: a.candidate.lastName,
        ...(a.candidate.email && { personalEmail: a.candidate.email }),
        ...(a.candidate.phone && { personalPhone: a.candidate.phone }),
        companyId: requisition.companyId,
        hireDate: isoDay(offer.startDate),
        ...((requisition.orgUnitId || requisition.jobId) && {
          assignment: {
            ...(requisition.orgUnitId && { orgUnitId: requisition.orgUnitId }),
            ...(requisition.jobId && { jobId: requisition.jobId }),
          },
        }),
        ...(offer.contractTypeId && {
          contract: {
            contractTypeId: offer.contractTypeId,
            probationEndDate: offer.probationEndDate ? isoDay(offer.probationEndDate) : null,
          },
        }),
      });
      const employment =
        detail.employments.find((e) => e.company.id === requisition.companyId) ??
        detail.employments[0]!;
      const stages = stagesOf(a.opening.stages);
      const hired = stages.find((s) => s.kind === 'HIRED')!.code;
      await tx.jobApplication.update({
        where: { id: applicationId },
        data: {
          status: 'HIRED',
          stageCode: hired,
          furthestStage: hired,
          hiredAt: new Date(),
          employeeId: detail.id,
        },
      });
      await this.event(tx, applicationId, 'HIRED', hired);
      // Poste nominatif : pourvu s'il est vacant
      let positionFilled = false;
      if (requisition.positionId) {
        const filled = await tx.position.updateMany({
          where: { id: requisition.positionId, status: 'ACTIVE', incumbentEmploymentId: null },
          data: { incumbentEmploymentId: employment.id },
        });
        positionFilled = filled.count === 1;
      }
      // Demande pourvue quand l'effectif est atteint : ses offres sont closes
      const hiredCount = await tx.jobApplication.count({
        where: { status: 'HIRED', opening: { requisitionId: requisition.id } },
      });
      let requisitionFilled = false;
      if (hiredCount >= requisition.headcount && requisition.status === 'APPROVED') {
        await tx.jobRequisition.update({
          where: { id: requisition.id },
          data: { status: 'FILLED' },
        });
        await tx.jobOpening.updateMany({
          where: { requisitionId: requisition.id, status: { not: 'CLOSED' } },
          data: { status: 'CLOSED', closedAt: new Date() },
        });
        requisitionFilled = true;
      }
      await audit(
        tx,
        'recruitment.candidate_hired',
        { type: 'job_application', id: applicationId },
        {
          employeeId: detail.id,
          positionFilled,
          requisitionFilled,
        },
      );
      return {
        employeeId: detail.id,
        employmentId: employment.id,
        positionFilled,
        requisitionFilled,
        email: a.candidate.email,
        displayName: candidateName(a.candidate),
        locale: a.candidate.locale,
      };
    });
    // Compte : après validation de l'embauche (un e-mail déjà utilisé ne l'annule pas)
    let accountInvited = false;
    let invitationUrl: string | null = null;
    if (input.inviteAccount && done.email && actor.capabilities.has('iam.user:invite')) {
      try {
        const issued = await this.users.invite({
          email: done.email,
          displayName: done.displayName,
          ...(['fr', 'en', 'ar'].includes(done.locale) && {
            locale: done.locale as 'fr' | 'en' | 'ar',
          }),
        });
        await this.employees.update(done.employeeId, { userId: issued.userId });
        accountInvited = true;
        invitationUrl = issued.invitationUrl;
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
      }
    }
    return {
      employeeId: done.employeeId,
      employmentId: done.employmentId,
      accountInvited,
      invitationUrl,
      positionFilled: done.positionFilled,
      requisitionFilled: done.requisitionFilled,
    };
  }

  // ---- Circuit de validation (SubjectHandler) -----------------------------------------
  async summarize(tx: TenantTransaction, subjectId: string): Promise<string> {
    const o = await tx.jobOffer.findUnique({
      where: { id: subjectId },
      select: {
        application: {
          select: {
            candidate: { select: { firstName: true, lastName: true } },
            opening: { select: { title: true } },
          },
        },
      },
    });
    return o
      ? `${candidateName(o.application.candidate)} — ${o.application.opening.title}`
      : subjectId;
  }

  async onCompleted(tx: TenantTransaction, subjectId: string, status: CompletionStatus) {
    const o = await tx.jobOffer.findUnique({
      where: { id: subjectId },
      select: {
        status: true,
        createdBy: true,
        applicationId: true,
        application: {
          select: {
            candidate: { select: { firstName: true, lastName: true } },
            opening: { select: { title: true } },
          },
        },
      },
    });
    if (!o || o.status !== 'PENDING_APPROVAL') return;
    const next =
      status === 'APPROVED' ? 'APPROVED' : status === 'REJECTED' ? 'REJECTED' : 'CANCELLED';
    await tx.jobOffer.update({
      where: { id: subjectId },
      data: { status: next, decidedAt: new Date() },
    });
    if (next !== 'CANCELLED' && o.createdBy)
      await this.notifications.notify(tx, {
        eventType: 'recruitment.offer_decided',
        recipients: [o.createdBy],
        values: {
          candidateName: candidateName(o.application.candidate),
          openingTitle: o.application.opening.title,
          decision: {
            labels:
              next === 'APPROVED'
                ? { fr: 'approuvée', en: 'approved', ar: 'معتمد' }
                : { fr: 'refusée', en: 'rejected', ar: 'مرفوض' },
          },
        },
        link: `/app/recruitment/applications/${o.applicationId}`,
        entity: { type: 'job_offer', id: subjectId },
        dedupKey: `recruitment.offer_decided:${subjectId}`,
      });
  }
}
