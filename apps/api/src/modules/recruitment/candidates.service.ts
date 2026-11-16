import {
  type Candidate,
  CV_UPLOAD_TTL_MINUTES,
  type candidateInputSchema,
  type publicApplySchema,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { FileInfectedError } from '../../core/files/antivirus.js';
import { sanitizeFileName } from '../../core/files/file-inspection.js';
import { FilesService, type InspectedFile } from '../../core/files/files.service.js';
import { NotificationsService } from '../notifications/index.js';
import { WorkflowService } from '../workflow/index.js';
import { OpeningsService } from './openings.service.js';
import {
  MANAGE,
  addMonths,
  audit,
  isoDay,
  readSettings,
  recruitmentViolation,
  stagesOf,
  utcToday,
} from './recruitment-common.js';

const include = {
  referrer: { select: { id: true, displayName: true } },
  cvFile: { select: { originalName: true } },
  applications: {
    select: {
      id: true,
      stageCode: true,
      status: true,
      opening: { select: { id: true, title: true, reference: true } },
    },
    orderBy: { appliedAt: 'desc' },
  },
} as const satisfies Prisma.CandidateInclude;
type Row = Prisma.CandidateGetPayload<{ include: typeof include }>;

export const tokenHash = (token: string) =>
  new Uint8Array(createHash('sha256').update(token, 'utf8').digest());

/** Accès aux candidatures d'un candidat : recruteurs, demandeur de la demande, intervenants */
export function involvementWhere(userId: string): Prisma.JobApplicationWhereInput {
  return {
    OR: [
      { opening: { requisition: { requestedBy: userId } } },
      { interviews: { some: { interviewerUserIds: { has: userId } } } },
    ],
  };
}

/**
 * Candidats (CVthèque, ADR-072) : saisie RH ou candidature en ligne (consentement exigé),
 * CV contrôlé (type réel, antivirus) et chiffré, conservation limitée puis anonymisation
 * (manuelle ou automatique à échéance) ; jamais de suppression physique de l'historique.
 */
@Injectable()
export class CandidatesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly files: FilesService,
    private readonly openings: OpeningsService,
    private readonly notifications: NotificationsService,
    private readonly workflows: WorkflowService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(CandidatesService.name);
  }

  private assertManage() {
    if (!currentTenantActor().capabilities.has(MANAGE)) throw new ForbiddenError();
  }

  private toDto(c: Row): Candidate {
    return {
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      email: c.email,
      phone: c.phone,
      source: c.source,
      referrer: c.referrer,
      notes: c.notes,
      hasCv: c.cvFileId !== null,
      cvName: c.cvFile?.originalName ?? null,
      consentAt: c.consentAt?.toISOString() ?? null,
      retentionUntil: isoDay(c.retentionUntil),
      anonymizedAt: c.anonymizedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
      applications: c.applications.map((a) => ({
        id: a.id,
        opening: a.opening,
        stage: a.stageCode,
        status: a.status,
      })),
    };
  }

  /** CVthèque : recherche par nom ou e-mail (candidats non anonymisés) */
  list(q?: string): Promise<Candidate[]> {
    this.assertManage();
    return this.db.run(async (tx) => {
      const terms = (q ?? '').split(/\s+/).filter(Boolean).slice(0, 4);
      const rows = await tx.candidate.findMany({
        where: {
          anonymizedAt: null,
          AND: terms.map((t) => ({
            OR: [
              { firstName: { contains: t, mode: 'insensitive' as const } },
              { lastName: { contains: t, mode: 'insensitive' as const } },
              { email: { contains: t } },
            ],
          })),
        },
        include,
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      return rows.map((c) => this.toDto(c));
    });
  }

  async load(tx: TenantTransaction, id: string): Promise<Row> {
    const c = await tx.candidate.findUnique({ where: { id }, include });
    if (!c) throw new ResourceNotFoundError();
    return c;
  }

  get(id: string): Promise<Candidate> {
    this.assertManage();
    return this.db.run(async (tx) => this.toDto(await this.load(tx, id)));
  }

  /** Candidature d'un candidat à une offre (ouverte), première étape du pipeline */
  async createApplication(
    tx: TenantTransaction,
    input: {
      tenantId: string;
      candidateId: string;
      openingId: string;
      source: Candidate['source'];
      coverLetter?: string | null;
      token?: string;
      requirePublished?: boolean;
    },
  ): Promise<string> {
    const opening = await tx.jobOpening.findUnique({
      where: { id: input.openingId },
      select: { id: true, status: true, stages: true },
    });
    if (!opening) throw new ResourceNotFoundError('Unknown opening.');
    if (opening.status === 'CLOSED')
      throw recruitmentViolation('OPENING_CLOSED', 'This opening is closed.', 409);
    if (input.requirePublished && opening.status !== 'PUBLISHED')
      throw recruitmentViolation('OPENING_NOT_PUBLISHED', 'This opening is not published.', 409);
    const existing = await tx.jobApplication.findUnique({
      where: { openingId_candidateId: { openingId: opening.id, candidateId: input.candidateId } },
      select: { id: true },
    });
    if (existing)
      throw recruitmentViolation('ALREADY_APPLIED', 'Already applied to this opening.', 409);
    const first = stagesOf(opening.stages)[0]!.code;
    const id = uuidv7();
    await tx.jobApplication.create({
      data: {
        id,
        tenantId: input.tenantId,
        candidateId: input.candidateId,
        openingId: opening.id,
        stageCode: first,
        furthestStage: first,
        source: input.source,
        coverLetter: input.coverLetter ?? null,
        ...(input.token && {
          cvUploadTokenHash: tokenHash(input.token),
          cvUploadExpiresAt: new Date(Date.now() + CV_UPLOAD_TTL_MINUTES * 60_000),
        }),
      },
    });
    await tx.applicationEvent.create({
      data: {
        tenantId: input.tenantId,
        applicationId: id,
        kind: 'APPLIED',
        stageCode: first,
        createdBy: RequestContext.get()?.userId ?? null,
      },
    });
    return id;
  }

  /** Saisie RH : un candidat existant (même e-mail) est repris, pas dupliqué */
  create(input: z.output<typeof candidateInputSchema>): Promise<Candidate> {
    const actor = currentTenantActor();
    this.assertManage();
    if (!input.consent)
      throw recruitmentViolation('CONSENT_REQUIRED', "The candidate's consent is required.");
    return this.db.run(async (tx) => {
      if (input.referrerUserId) {
        const u = await tx.user.findUnique({
          where: { id: input.referrerUserId },
          select: { id: true },
        });
        if (!u) throw new ResourceNotFoundError('Unknown referrer.');
      }
      const settings = await readSettings(tx);
      const retentionUntil = addMonths(utcToday(), settings.retentionMonths);
      const existing = input.email
        ? await tx.candidate.findFirst({ where: { email: input.email }, select: { id: true } })
        : null;
      let id: string;
      if (existing) {
        id = existing.id;
        await tx.candidate.update({
          where: { id },
          data: {
            consentAt: new Date(),
            retentionUntil,
            ...(input.phone && { phone: input.phone }),
            ...(input.notes && { notes: input.notes }),
          },
        });
      } else {
        id = uuidv7();
        await tx.candidate.create({
          data: {
            id,
            tenantId: actor.tenantId,
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email,
            phone: input.phone,
            source: input.referrerUserId ? 'REFERRAL' : input.source,
            referrerUserId: input.referrerUserId,
            notes: input.notes,
            consentAt: new Date(),
            retentionUntil,
            createdBy: actor.userId,
          },
        });
      }
      if (input.openingId)
        await this.createApplication(tx, {
          tenantId: actor.tenantId,
          candidateId: id,
          openingId: input.openingId,
          source: input.referrerUserId ? 'REFERRAL' : input.source,
        });
      await audit(
        tx,
        existing ? 'recruitment.candidate_reused' : 'recruitment.candidate_created',
        { type: 'candidate', id },
        {
          source: input.source,
          openingId: input.openingId,
        },
      );
      return this.toDto(await this.load(tx, id));
    });
  }

  /** Candidature d'un candidat de la CVthèque à une autre offre */
  apply(candidateId: string, openingId: string): Promise<Candidate> {
    const actor = currentTenantActor();
    this.assertManage();
    return this.db.run(async (tx) => {
      const c = await this.load(tx, candidateId);
      if (c.anonymizedAt)
        throw recruitmentViolation('CANDIDATE_ANONYMIZED', 'This candidate was anonymized.', 409);
      const settings = await readSettings(tx);
      await tx.candidate.update({
        where: { id: c.id },
        data: { retentionUntil: addMonths(utcToday(), settings.retentionMonths) },
      });
      const applicationId = await this.createApplication(tx, {
        tenantId: actor.tenantId,
        candidateId: c.id,
        openingId,
        source: c.source,
      });
      await audit(
        tx,
        'recruitment.application_created',
        { type: 'job_application', id: applicationId },
        { openingId },
      );
      return this.toDto(await this.load(tx, c.id));
    });
  }

  // ---- CV ------------------------------------------------------------------------------
  /** Contrôle (hors transaction) puis stockage chiffré ; l'ancien CV est purgé après validation */
  private async storeCv(
    bytes: Buffer,
    rawName: string | undefined,
    attach: (tx: TenantTransaction, file: InspectedFile) => Promise<{ candidateId: string }>,
  ): Promise<void> {
    let file: InspectedFile;
    try {
      file = await this.files.inspectDocument(
        bytes,
        sanitizeFileName(rawName, 'cv'),
        'CANDIDATE_CV',
      );
    } catch (error) {
      if (error instanceof FileInfectedError)
        await this.db.run((tx) =>
          recordUserAudit(tx, RequestContext.get()!.tenantId!, {
            module: 'recruitment',
            action: 'recruitment.cv_rejected_infected',
            outcome: 'DENIED',
            after: { signature: error.signature },
            ...(!RequestContext.get()?.userId && { actorType: 'SYSTEM' as const }),
          }),
        );
      throw error;
    }
    let previous: string | null = null;
    try {
      await this.db.run(async (tx) => {
        await this.files.store(tx, file);
        const { candidateId } = await attach(tx, file);
        const c = await tx.candidate.findUniqueOrThrow({
          where: { id: candidateId },
          select: { cvFileId: true },
        });
        await tx.candidate.update({ where: { id: candidateId }, data: { cvFileId: file.id } });
        if (c.cvFileId) previous = await this.files.remove(tx, c.cvFileId);
        await recordUserAudit(tx, RequestContext.get()!.tenantId!, {
          module: 'recruitment',
          action: 'recruitment.cv_uploaded',
          entityType: 'candidate',
          entityId: candidateId,
          after: { mimeType: file.mimeType, size: file.bytes.length, scanStatus: file.scanStatus },
          ...(!RequestContext.get()?.userId && { actorType: 'SYSTEM' as const }),
        });
      });
    } catch (error) {
      await this.files.discard(file);
      throw error;
    }
    if (previous) await this.files.purge([previous]);
  }

  async uploadCv(id: string, bytes: Buffer, rawName: string | undefined): Promise<Candidate> {
    this.assertManage();
    await this.db.run(async (tx) => {
      const c = await this.load(tx, id);
      if (c.anonymizedAt)
        throw recruitmentViolation('CANDIDATE_ANONYMIZED', 'This candidate was anonymized.', 409);
    });
    await this.storeCv(bytes, rawName, async () => ({ candidateId: id }));
    return this.db.run(async (tx) => this.toDto(await this.load(tx, id)));
  }

  /** CV : recruteurs, demandeur d'une des offres, intervenants d'un entretien du candidat */
  cv(id: string) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const c = await tx.candidate.findUnique({
        where: { id },
        select: { id: true, cvFileId: true },
      });
      if (!c) throw new ResourceNotFoundError();
      if (!actor.capabilities.has(MANAGE)) {
        const involved = await tx.jobApplication.findFirst({
          where: { candidateId: id, ...involvementWhere(actor.userId) },
          select: { id: true },
        });
        if (!involved) throw new ResourceNotFoundError();
      }
      if (!c.cvFileId) throw new ResourceNotFoundError('No CV.');
      const file = await this.files.read(tx, c.cvFileId);
      await audit(tx, 'recruitment.cv_downloaded', { type: 'candidate', id }, {});
      return { bytes: file.bytes, mimeType: file.mimeType, fileName: file.originalName };
    });
  }

  // ---- Protection des données -----------------------------------------------------------
  /**
   * Anonymisation (droit à l'effacement ou échéance) : identité remplacée, coordonnées, notes,
   * lettre et CV effacés ; candidatures en cours retirées, propositions et entretiens annulés.
   * Refusée pour un candidat embauché (ses données vivent désormais dans son dossier).
   */
  private async anonymizeIn(tx: TenantTransaction, id: string): Promise<string | null> {
    const c = await tx.candidate.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        cvFileId: true,
        anonymizedAt: true,
        applications: { select: { id: true, status: true } },
      },
    });
    if (c.anonymizedAt) return null;
    if (c.applications.some((a) => a.status === 'HIRED'))
      throw recruitmentViolation(
        'ALREADY_HIRED',
        'A hired candidate cannot be anonymized here.',
        409,
      );
    const ids = c.applications.map((a) => a.id);
    const live = await tx.jobOffer.findMany({
      where: {
        applicationId: { in: ids },
        status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'] },
      },
      select: { id: true, workflowInstanceId: true, status: true },
    });
    for (const o of live) {
      if (o.status === 'PENDING_APPROVAL' && o.workflowInstanceId)
        await this.workflows.cancel(tx, o.workflowInstanceId);
      await tx.jobOffer.update({ where: { id: o.id }, data: { status: 'CANCELLED' } });
    }
    await tx.interview.updateMany({
      where: { applicationId: { in: ids }, status: 'PLANNED' },
      data: { status: 'CANCELLED' },
    });
    const tenantId = RequestContext.get()!.tenantId!;
    for (const a of c.applications.filter((x) => x.status === 'ACTIVE'))
      await tx.applicationEvent.create({
        data: { tenantId, applicationId: a.id, kind: 'WITHDRAWN', comment: 'anonymized' },
      });
    await tx.jobApplication.updateMany({
      where: { id: { in: ids }, status: 'ACTIVE' },
      data: { status: 'WITHDRAWN' },
    });
    await tx.jobApplication.updateMany({
      where: { id: { in: ids } },
      data: { coverLetter: null, cvUploadTokenHash: null, cvUploadExpiresAt: null },
    });
    await tx.candidate.update({
      where: { id },
      data: {
        firstName: 'Anonyme',
        lastName: id.slice(-6).toUpperCase(),
        email: null,
        phone: null,
        notes: null,
        cvFileId: null,
        referrerUserId: null,
        anonymizedAt: new Date(),
      },
    });
    return c.cvFileId ? this.files.remove(tx, c.cvFileId) : null;
  }

  async anonymize(id: string): Promise<Candidate> {
    this.assertManage();
    const key = await this.db.run(async (tx) => {
      await this.load(tx, id);
      const k = await this.anonymizeIn(tx, id);
      await audit(
        tx,
        'recruitment.candidate_anonymized',
        { type: 'candidate', id },
        { reason: 'request' },
      );
      return k;
    });
    if (key) await this.files.purge([key]);
    return this.db.run(async (tx) => this.toDto(await this.load(tx, id)));
  }

  /**
   * Échéance de conservation (client du contexte, sans utilisateur) : anonymise les candidats
   * arrivés à échéance sans candidature en cours ni embauche. Renvoie le nombre traité.
   */
  async anonymizeExpired(): Promise<number> {
    const tenantId = RequestContext.get()!.tenantId!;
    const due = await this.db.run((tx) =>
      tx.candidate.findMany({
        where: {
          anonymizedAt: null,
          retentionUntil: { lt: utcToday() },
          applications: { none: { status: { in: ['ACTIVE', 'HIRED'] } } },
        },
        select: { id: true },
        take: 500,
      }),
    );
    const keys: string[] = [];
    for (const { id } of due) {
      const key = await this.db.run(async (tx) => {
        const k = await this.anonymizeIn(tx, id);
        await recordUserAudit(tx, tenantId, {
          module: 'recruitment',
          action: 'recruitment.candidate_anonymized',
          entityType: 'candidate',
          entityId: id,
          actorType: 'SYSTEM',
          after: { reason: 'retention' },
        });
        return k;
      });
      if (key) keys.push(key);
    }
    if (keys.length) await this.files.purge(keys);
    return due.length;
  }

  // ---- Candidature en ligne (page carrière, sans authentification) ----------------------
  /**
   * Candidature : consentement exigé, candidat existant repris par son e-mail (rien n'est
   * modifié par une requête anonyme, hors consentement et échéance). Une candidature déjà
   * déposée n'est pas révélée : la réponse est identique (jeton sans effet).
   */
  async publicApply(
    slug: string,
    openingId: string,
    input: z.output<typeof publicApplySchema>,
  ): Promise<{ uploadToken: string }> {
    const tenant = await this.openings.careersTenant(slug);
    const token = randomBytes(32).toString('base64url');
    return this.openings.inCareers(tenant.id, async (tx) => {
      const settings = await readSettings(tx);
      if (!settings.careersEnabled) throw new ResourceNotFoundError();
      const opening = await tx.jobOpening.findFirst({
        where: { id: openingId, status: 'PUBLISHED', isPublic: true },
        select: { id: true, title: true },
      });
      if (!opening) throw new ResourceNotFoundError();
      const retentionUntil = addMonths(utcToday(), settings.retentionMonths);
      const existing = await tx.candidate.findFirst({
        where: { email: input.email },
        select: { id: true, applications: { where: { openingId }, select: { id: true } } },
      });
      if (existing?.applications.length) return { uploadToken: token };
      let candidateId: string;
      if (existing) {
        candidateId = existing.id;
        await tx.candidate.update({
          where: { id: candidateId },
          data: { consentAt: new Date(), retentionUntil },
        });
      } else {
        candidateId = uuidv7();
        await tx.candidate.create({
          data: {
            id: candidateId,
            tenantId: tenant.id,
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email,
            phone: input.phone,
            locale: input.locale,
            source: 'CAREERS_PAGE',
            consentAt: new Date(),
            retentionUntil,
          },
        });
      }
      const applicationId = await this.createApplication(tx, {
        tenantId: tenant.id,
        candidateId,
        openingId,
        source: 'CAREERS_PAGE',
        coverLetter: input.coverLetter,
        token,
        requirePublished: true,
      });
      await recordUserAudit(tx, tenant.id, {
        module: 'recruitment',
        action: 'recruitment.application_received',
        entityType: 'job_application',
        entityId: applicationId,
        actorType: 'SYSTEM',
        after: { openingId, reused: !!existing },
      });
      if (settings.notifyCandidates)
        await this.notifications.emailExternal(tx, {
          tenantId: tenant.id,
          eventType: 'recruitment.application_received',
          to: {
            email: input.email,
            name: `${input.firstName} ${input.lastName}`,
            locale: input.locale,
          },
          values: { openingTitle: opening.title },
          dedupKey: `recruitment.application_received:${applicationId}`,
        });
      return { uploadToken: token };
    });
  }

  /** Dépôt du CV d'une candidature en ligne (jeton à usage unique, 30 minutes) */
  async publicUploadCv(
    slug: string,
    token: string,
    bytes: Buffer,
    rawName: string | undefined,
  ): Promise<void> {
    const tenant = await this.openings.careersTenant(slug);
    await this.openings.inCareers(tenant.id, async () => {
      const hash = tokenHash(token);
      const application = await this.db.run((tx) =>
        tx.jobApplication.findUnique({
          where: { cvUploadTokenHash: hash },
          select: { id: true, candidateId: true, cvUploadExpiresAt: true },
        }),
      );
      if (
        !application ||
        !application.cvUploadExpiresAt ||
        application.cvUploadExpiresAt < new Date()
      )
        throw recruitmentViolation('UPLOAD_EXPIRED', 'This upload link has expired.', 410);
      await this.storeCv(bytes, rawName, async (tx) => {
        // Usage unique : le jeton est consommé dans la même transaction que le dépôt
        const consumed = await tx.jobApplication.updateMany({
          where: { id: application.id, cvUploadTokenHash: hash },
          data: { cvUploadTokenHash: null, cvUploadExpiresAt: null },
        });
        if (consumed.count !== 1)
          throw recruitmentViolation('UPLOAD_EXPIRED', 'This upload link has expired.', 410);
        return { candidateId: application.candidateId };
      });
    });
  }
}
