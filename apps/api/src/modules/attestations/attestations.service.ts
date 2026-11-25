import {
  type AttestationLanguage,
  type AttestationRequest,
  type AttestationRule,
  type AttestationTemplate,
  type AttestationVerification,
  ErrorCode,
  HR_ATTESTATION_VARIABLES,
  type HrAttestationVariable,
  type IssuedAttestation,
  STANDARD_ATTESTATIONS,
  attestationSensitivity,
  attestationTemplateInputSchema,
  attestationVariables,
  type decideAttestationRequestSchema,
  type issueAttestationSchema,
  renderAttestationText,
  type requestAttestationSchema,
  type updateAttestationTemplateSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { accessHolders, accessibleAmong, employeeWhere } from '../employee/index.js';
import { NotificationsService } from '../notifications/index.js';
import { primaryEmploymentOfUser } from '../workflow/index.js';
import { type AttestationDocument, renderAttestationPdf } from './attestation-pdf.js';

const MANAGE = 'employee.attestation:manage' as const;
const ISSUE = 'employee.attestation:issue' as const;
const RESTRICTED = 'employee.record:read_restricted' as const;
const contentContext = (id: string) => `attestation:${id}`;
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const sha256 = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
/** Code de vérification lisible (sans caractères ambigus) */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const verificationCode = () =>
  [...randomBytes(12)]
    .map((b) => ALPHABET[b % ALPHABET.length])
    .join('')
    .replace(/(.{4})(?=.)/g, '$1-');

export const attestationViolation = (rule: AttestationRule, message: string, status = 422) =>
  new DomainError(ErrorCode.VALIDATION_FAILED, status, message, [
    { path: '', code: rule, message },
  ]);

type TemplateRow = Prisma.AttestationTemplateGetPayload<object>;
type Bodies = { fr: { title: string; body: string }; en?: { title: string; body: string } };
interface Content {
  title: string;
  body: string;
  place: string | null;
  issuedOn: string;
  signatoryName: string | null;
  signatoryTitle: string | null;
  companyName: string;
  companyLines: string[];
  /** Code de vérification imprimé (seule son empreinte est indexée) */
  verificationCode: string;
}

/**
 * Attestations et documents RH (ADR-076) : modèles paramétrables à variables (catalogue fermé,
 * sensibilité contrôlée), délivrance par les RH dans leur périmètre, libre-service ou demande
 * du collaborateur, registre en ajout seul (référence, empreinte, code de vérification publié
 * sur le document, vérifiable sans connexion), PDF régénéré à l'identique.
 */
@Injectable()
export class AttestationsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly db: TenantDatabase,
    private readonly prisma: PrismaService,
    private readonly cipher: TenantDataCipher,
    private readonly capabilities: CapabilityService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---- Modèles -------------------------------------------------------------------------------
  private toTemplate(t: TemplateRow): AttestationTemplate {
    const bodies = t.bodies as Bodies;
    return {
      id: t.id,
      code: t.code,
      labels: t.labels as Record<string, string>,
      category: t.category,
      bodies,
      selfService: t.selfService,
      needsYear: t.needsYear,
      signatoryName: t.signatoryName,
      signatoryTitle: t.signatoryTitle,
      isActive: t.isActive,
      version: t.version,
      sensitivity: this.sensitivity(t),
      languages: bodies.en ? ['fr', 'en'] : ['fr'],
    };
  }

  private sensitivity(t: TemplateRow) {
    const b = t.bodies as Bodies;
    return attestationSensitivity(
      [b.fr, b.en]
        .filter((x): x is { title: string; body: string } => !!x)
        .flatMap((x) => [x.title, x.body]),
    );
  }

  /** Modèles : tous pour les RH ; actifs pour les autres (libre-service ou à demander) */
  templates(): Promise<AttestationTemplate[]> {
    const caps = currentTenantActor().capabilities;
    const all = caps.has(MANAGE) || caps.has(ISSUE);
    return this.db.run(async (tx) =>
      (
        await tx.attestationTemplate.findMany({
          where: all ? {} : { isActive: true },
          orderBy: { code: 'asc' },
        })
      ).map((t) => this.toTemplate(t)),
    );
  }

  createTemplate(
    input: z.output<typeof attestationTemplateInputSchema>,
  ): Promise<AttestationTemplate> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await tx.attestationTemplate
        .create({
          data: {
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            category: input.category,
            bodies: input.bodies as Prisma.InputJsonValue,
            selfService: input.selfService,
            needsYear: input.needsYear,
            signatoryName: input.signatoryName,
            signatoryTitle: input.signatoryTitle,
            isActive: input.isActive,
            createdBy: actor.userId,
          },
        })
        .catch((e: unknown) => {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
            throw new ConflictError('A template with this code already exists.');
          throw e;
        });
      await this.audit(
        tx,
        'employee.attestation_template_created',
        'attestation_template',
        row.id,
        {
          code: row.code,
        },
      );
      return this.toTemplate(row);
    });
  }

  updateTemplate(
    id: string,
    input: z.output<typeof updateAttestationTemplateSchema>,
  ): Promise<AttestationTemplate> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const current = await tx.attestationTemplate.findUnique({ where: { id } });
      if (!current) throw new ResourceNotFoundError();
      const row = await tx.attestationTemplate.update({
        where: { id },
        data: {
          ...(input.labels && { labels: input.labels }),
          ...(input.category && { category: input.category }),
          ...(input.bodies && { bodies: input.bodies as Prisma.InputJsonValue }),
          ...(input.selfService !== undefined && { selfService: input.selfService }),
          ...(input.needsYear !== undefined && { needsYear: input.needsYear }),
          ...(input.signatoryName !== undefined && { signatoryName: input.signatoryName }),
          ...(input.signatoryTitle !== undefined && { signatoryTitle: input.signatoryTitle }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
          version: { increment: 1 },
          updatedBy: actor.userId,
        },
      });
      await this.audit(tx, 'employee.attestation_template_updated', 'attestation_template', id, {
        code: row.code,
        version: row.version,
      });
      return this.toTemplate(row);
    });
  }

  /** Modèles standard (point de départ) : ajoutés s'ils n'existent pas encore */
  installStandard(): Promise<AttestationTemplate[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      let added = 0;
      for (const std of STANDARD_ATTESTATIONS) {
        const t = attestationTemplateInputSchema.parse(std);
        const created = await tx.attestationTemplate.createMany({
          data: [
            {
              tenantId: actor.tenantId,
              code: t.code,
              labels: t.labels,
              category: t.category,
              bodies: t.bodies as Prisma.InputJsonValue,
              selfService: t.selfService,
              needsYear: t.needsYear,
              createdBy: actor.userId,
            },
          ],
          skipDuplicates: true,
        });
        added += created.count;
      }
      await this.audit(
        tx,
        'employee.attestation_templates_installed',
        'attestation_template',
        actor.tenantId,
        { added },
      );
      return (await tx.attestationTemplate.findMany({ orderBy: { code: 'asc' } })).map((t) =>
        this.toTemplate(t),
      );
    });
  }

  // ---- Valeurs du dossier ----------------------------------------------------------------------
  private async employment(tx: TenantTransaction, id: string) {
    const e = await tx.employment.findUnique({
      where: { id },
      include: {
        company: true,
        employee: {
          include: {
            personalInfo: {
              where: { validTo: null },
              orderBy: { validFrom: 'desc' },
              take: 1,
            },
            identityDocuments: { where: { docType: 'NATIONAL_ID' }, take: 1 },
          },
        },
        assignments: {
          where: { OR: [{ validTo: null }, { validTo: { gt: new Date() } }] },
          orderBy: { validFrom: 'desc' },
          take: 1,
          include: {
            job: true,
            establishment: true,
            orgUnit: { include: { versions: { orderBy: { validFrom: 'desc' }, take: 1 } } },
          },
        },
      },
    });
    if (!e) throw new ResourceNotFoundError();
    return e;
  }

  /** Valeurs des variables citées (les données C3 ne sont lues que si le modèle les cite) */
  private async values(
    tx: TenantTransaction,
    e: Awaited<ReturnType<AttestationsService['employment']>>,
    used: Set<string>,
    language: AttestationLanguage,
    year: number | null,
    extra: { reference: string; signatoryName: string | null; signatoryTitle: string | null },
  ): Promise<Record<string, string | null>> {
    const tenantId = currentTenantActor().tenantId;
    const locale = language === 'fr' ? 'fr-FR' : 'en-GB';
    const date = (d: Date | null) =>
      d ? new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(d) : null;
    const money = (v: string | null | undefined) =>
      v === null || v === undefined
        ? null
        : new Intl.NumberFormat(locale, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }).format(Number(v));
    const label = (labels: unknown) => {
      const l = (labels ?? {}) as Record<string, string>;
      return l[language] ?? l['fr'] ?? null;
    };
    const p = e.employee.personalInfo[0];
    const a = e.assignments[0];
    const first = p ? (p.preferredName ?? p.firstName) : '';
    const civility =
      p?.gender === 'FEMALE'
        ? language === 'fr'
          ? 'Mme'
          : 'Ms'
        : p?.gender === 'MALE'
          ? language === 'fr'
            ? 'M.'
            : 'Mr'
          : null;
    const years = Math.max(
      0,
      Math.floor((Date.now() - e.seniorityDate.getTime()) / (365.25 * 86_400_000)),
    );
    const out: Record<string, string | null> = {
      'employee.fullName': `${first} ${p?.lastName ?? ''}`.trim(),
      'employee.firstName': first,
      'employee.lastName': p?.lastName ?? null,
      'employee.civility': civility,
      'employee.number': e.employeeNumber,
      'employee.birthDate': date(p?.birthDate ?? null),
      'employment.hireDate': date(e.hireDate),
      'employment.terminationDate': date(e.terminationDate),
      'employment.seniority':
        language === 'fr'
          ? `${years} an${years > 1 ? 's' : ''}`
          : `${years} year${years > 1 ? 's' : ''}`,
      'job.title': a?.job ? label(a.job.labels) : null,
      'unit.name': a?.orgUnit?.versions[0] ? label(a.orgUnit.versions[0].labels) : null,
      'company.name': e.company.legalName,
      'company.registration': e.company.registrationNumber,
      'company.taxId': e.company.taxId,
      'company.socialSecurity': e.company.socialSecurityNumber,
      'establishment.address': a?.establishment
        ? [a.establishment.addressLine1, a.establishment.addressLine2].filter(Boolean).join(', ') ||
          null
        : null,
      'establishment.city': a?.establishment?.city ?? null,
      'salary.currency': e.company.currencyCode,
      year: year ? String(year) : null,
      today: date(new Date()),
      'document.reference': extra.reference,
      'signatory.name': extra.signatoryName,
      'signatory.title': extra.signatoryTitle,
    };
    const missing = (what: string) =>
      attestationViolation(
        'MISSING_DATA',
        `The record has no ${what}: the document cannot be issued.`,
      );
    if (used.has('employee.nationalId')) {
      const doc = e.employee.identityDocuments[0];
      if (!doc) throw missing('national ID number');
      out['employee.nationalId'] = await this.cipher.decrypt(
        tx,
        tenantId,
        doc.numberEnc,
        `identity-number:${doc.id}`,
      );
    }
    if (used.has('salary.base')) {
      const profile = await tx.employeePayProfile.findFirst({
        where: { employmentId: e.id, validFrom: { lte: new Date() } },
        orderBy: { validFrom: 'desc' },
      });
      if (!profile) throw missing('pay data');
      out['salary.base'] = money(
        await this.cipher.decrypt(tx, tenantId, profile.baseSalaryEnc, `pay-profile:${profile.id}`),
      );
      out['salary.currency'] = profile.currency;
    }
    if (used.has('bank.account') || used.has('bank.name')) {
      const bank = await tx.employeeBankAccount.findFirst({
        where: { employmentId: e.id, status: 'ACTIVE' },
      });
      if (!bank && used.has('bank.account')) throw missing('validated bank account');
      if (bank) {
        const { identifier } = JSON.parse(
          await this.cipher.decrypt(tx, tenantId, bank.accountEnc, `bank-account:${bank.id}`),
        ) as { identifier: string };
        out['bank.account'] = identifier;
        out['bank.name'] = bank.bankName;
      }
    }
    if ([...used].some((v) => v.startsWith('year.'))) {
      if (!year)
        throw attestationViolation('YEAR_REQUIRED', 'Choose the year of the document.', 400);
      const row = await tx.payrollCumulative.findUnique({
        where: { employmentId_year: { employmentId: e.id, year } },
      });
      if (!row) throw missing(`payroll for ${year}`);
      const c = JSON.parse(
        await this.cipher.decrypt(tx, tenantId, row.payloadEnc, `payroll-cumulative:${row.id}`),
      ) as { totals: Record<string, string>; components: Record<string, { employee: string }> };
      out['year.grossTaxable'] = money(c.totals['GROSS_TAXABLE']);
      out['year.netPay'] = money(c.totals['NET_PAY']);
      out['year.tax'] = money(c.totals['TAXES']);
      out['year.netTaxable'] = money(c.components['NET_TAXABLE']?.employee ?? null);
    }
    return out;
  }

  // ---- Délivrance ----------------------------------------------------------------------------
  private async nextReference(tx: TenantTransaction): Promise<string> {
    const year = new Date().getUTCFullYear();
    const count = await tx.attestation.count({
      where: { reference: { startsWith: `ATT-${year}-` } },
    });
    return `ATT-${year}-${String(count + 1).padStart(5, '0')}`;
  }

  /** Crée le document : texte rendu figé (chiffré), référence, code de vérification */
  private async create(
    tx: TenantTransaction,
    template: TemplateRow,
    employmentId: string,
    input: { language: AttestationLanguage; year: number | null; selfService: boolean },
  ): Promise<{ id: string; code: string }> {
    const actor = currentTenantActor();
    if (!template.isActive)
      throw attestationViolation('TEMPLATE_INACTIVE', 'This template is deactivated.');
    if (template.needsYear && !input.year)
      throw attestationViolation('YEAR_REQUIRED', 'Choose the year of the document.', 400);
    const bodies = template.bodies as Bodies;
    const text = bodies[input.language] ?? bodies.fr;
    const language = bodies[input.language] ? input.language : 'fr';
    const e = await this.employment(tx, employmentId);
    const used = new Set(attestationVariables(`${text.title}\n${text.body}`));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const id = uuidv7();
      const reference = await this.nextReference(tx);
      const values = await this.values(tx, e, used, language, input.year, {
        reference,
        signatoryName: template.signatoryName,
        signatoryTitle: template.signatoryTitle,
      });
      const code = verificationCode();
      const content: Content = {
        verificationCode: code,
        title: renderAttestationText(text.title, values),
        body: renderAttestationText(text.body, values),
        place: values['establishment.city'] ?? null,
        issuedOn: values['today']!,
        signatoryName: template.signatoryName,
        signatoryTitle: template.signatoryTitle,
        companyName: e.company.legalName,
        companyLines: [
          values['establishment.address'],
          [
            e.company.registrationNumber && `RC ${e.company.registrationNumber}`,
            e.company.taxId && `IF ${e.company.taxId}`,
            e.company.socialSecurityNumber && `CNSS ${e.company.socialSecurityNumber}`,
          ]
            .filter(Boolean)
            .join(' · '),
        ].filter((l): l is string => !!l),
      };
      const json = JSON.stringify(content);
      try {
        await tx.attestation.create({
          data: {
            id,
            tenantId: actor.tenantId,
            templateId: template.id,
            templateVersion: template.version,
            employmentId,
            reference,
            verificationHash: sha256(code),
            language,
            year: input.year,
            contentEnc: await this.cipher.encrypt(tx, actor.tenantId, json, contentContext(id)),
            sha256: sha256(json),
            selfService: input.selfService,
            issuedBy: actor.userId,
          },
        });
      } catch (error) {
        // Référence prise par une délivrance simultanée : nouvelle tentative
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          continue;
        throw error;
      }
      await this.audit(tx, 'employee.attestation_issued', 'employee', e.employeeId, {
        attestationId: id,
        template: template.code,
        reference,
        selfService: input.selfService,
        sensitivity: this.sensitivity(template),
      });
      return { id, code };
    }
    throw new ConflictError('Could not allocate a document reference, try again.');
  }

  /** Droit de délivrer pour une personne : périmètre, et lecture restreinte pour un modèle C3 */
  private async assertIssuer(tx: TenantTransaction, employeeId: string, template: TemplateRow) {
    if (!(await accessibleAmong(tx, ISSUE, [employeeId])).has(employeeId))
      throw new ResourceNotFoundError();
    if (
      this.sensitivity(template) === 'C3' &&
      !(await accessibleAmong(tx, RESTRICTED, [employeeId])).has(employeeId)
    )
      throw new ForbiddenError('This document contains confidential data of the record.');
  }

  /** Délivrance par les RH ; le PDF est rendu et le code de vérification n'est montré qu'ici */
  issue(input: z.output<typeof issueAttestationSchema>) {
    return this.db.run(async (tx) => {
      const template = await tx.attestationTemplate.findUnique({ where: { id: input.templateId } });
      if (!template) throw new ResourceNotFoundError();
      const employment = await tx.employment.findUnique({ where: { id: input.employmentId } });
      if (!employment) throw new ResourceNotFoundError();
      await this.assertIssuer(tx, employment.employeeId, template);
      const { id, code } = await this.create(tx, template, employment.id, {
        language: input.language,
        year: input.year ?? null,
        selfService: false,
      });
      return this.pdfOf(tx, id, code);
    });
  }

  private async myEmployment(tx: TenantTransaction) {
    const actor = currentTenantActor();
    const id = await primaryEmploymentOfUser(tx, actor.userId, day(iso(new Date())));
    if (!id)
      throw attestationViolation(
        'NO_EMPLOYEE_RECORD',
        'Your account is not linked to an employee record.',
      );
    return id;
  }

  /** Libre-service : le collaborateur obtient lui-même un document autorisé */
  selfIssue(input: z.output<typeof requestAttestationSchema>) {
    return this.db.run(async (tx) => {
      const template = await tx.attestationTemplate.findUnique({ where: { id: input.templateId } });
      if (!template) throw new ResourceNotFoundError();
      if (!template.selfService)
        throw attestationViolation('NOT_SELF_SERVICE', 'This document is requested from HR.', 403);
      const employmentId = await this.myEmployment(tx);
      const { id, code } = await this.create(tx, template, employmentId, {
        language: input.language,
        year: input.year ?? null,
        selfService: true,
      });
      return this.pdfOf(tx, id, code);
    });
  }

  // ---- Demandes --------------------------------------------------------------------------------
  request(input: z.output<typeof requestAttestationSchema>): Promise<AttestationRequest> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const template = await tx.attestationTemplate.findUnique({ where: { id: input.templateId } });
      if (!template?.isActive) throw new ResourceNotFoundError();
      if (template.needsYear && !input.year)
        throw attestationViolation('YEAR_REQUIRED', 'Choose the year of the document.', 400);
      const employmentId = await this.myEmployment(tx);
      const employment = await tx.employment.findUniqueOrThrow({
        where: { id: employmentId },
        include: { employee: { include: { personalInfo: { where: { validTo: null }, take: 1 } } } },
      });
      const row = await tx.attestationRequest.create({
        data: {
          tenantId: actor.tenantId,
          templateId: template.id,
          employmentId,
          language: input.language,
          year: input.year ?? null,
          comment: input.comment,
          requestedBy: actor.userId,
        },
      });
      const recipients = await accessHolders(tx, this.capabilities, ISSUE, employment.employeeId);
      const info = employment.employee.personalInfo[0];
      await this.notifications.notify(tx, {
        eventType: 'employee.attestation_requested',
        recipients,
        exclude: [actor.userId],
        values: {
          employeeName: info ? `${info.preferredName ?? info.firstName} ${info.lastName}` : '',
          documentName: { labels: template.labels as Record<string, string> },
        },
        link: '/app/attestations?tab=requests',
        entity: { type: 'attestation_request', id: row.id },
        dedupKey: `employee.attestation_requested:${row.id}`,
      });
      await this.audit(tx, 'employee.attestation_requested', 'attestation_request', row.id, {
        template: template.code,
      });
      return (await this.toRequests(tx, { id: row.id }))[0]!;
    });
  }

  private async toRequests(tx: TenantTransaction, where: Prisma.AttestationRequestWhereInput) {
    const actor = currentTenantActor();
    const rows = await tx.attestationRequest.findMany({
      where,
      include: {
        template: true,
        employment: {
          include: {
            employee: { include: { personalInfo: { where: { validTo: null }, take: 1 } } },
          },
        },
      },
      orderBy: { requestedAt: 'desc' },
      take: 300,
    });
    const issuable = await accessibleAmong(
      tx,
      ISSUE,
      rows.map((r) => r.employment.employeeId),
    );
    const users = await tx.user.findMany({
      where: { id: { in: rows.map((r) => r.decidedBy).filter((v): v is string => !!v) } },
      select: { id: true, displayName: true },
    });
    return rows.map((r): AttestationRequest => {
      const info = r.employment.employee.personalInfo[0];
      const own = r.employment.employee.userId === actor.userId;
      return {
        id: r.id,
        template: {
          id: r.template.id,
          code: r.template.code,
          labels: r.template.labels as Record<string, string>,
        },
        person: {
          employeeId: r.employment.employeeId,
          employmentId: r.employmentId,
          displayName: info ? `${info.preferredName ?? info.firstName} ${info.lastName}` : '—',
          employeeNumber: r.employment.employeeNumber,
        },
        language: r.language as AttestationLanguage,
        year: r.year,
        comment: r.comment,
        status: r.status,
        requestedAt: r.requestedAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decidedBy: users.find((u) => u.id === r.decidedBy)?.displayName ?? null,
        decisionComment: r.decisionComment,
        documentId: r.documentId,
        canDecide: r.status === 'PENDING' && !own && issuable.has(r.employment.employeeId),
        canCancel: r.status === 'PENDING' && r.requestedBy === actor.userId,
      };
    });
  }

  requests(status?: string): Promise<AttestationRequest[]> {
    return this.db.run(async (tx) => {
      const where = currentTenantActor().capabilities.has(ISSUE)
        ? await employeeWhere(tx, ISSUE)
        : null;
      if (!where) return [];
      return this.toRequests(tx, {
        employment: { employee: where },
        ...(status && { status: status as AttestationRequest['status'] }),
      });
    });
  }

  decideRequest(
    id: string,
    input: z.output<typeof decideAttestationRequestSchema>,
  ): Promise<AttestationRequest> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const r = await tx.attestationRequest.findUnique({
        where: { id },
        include: { template: true, employment: { include: { employee: true } } },
      });
      if (!r) throw new ResourceNotFoundError();
      if (r.employment.employee.userId === actor.userId)
        throw new DomainError(
          ErrorCode.SOD_VIOLATION,
          403,
          'Your own request is handled by someone else.',
        );
      if (input.decision === 'ISSUE')
        await this.assertIssuer(tx, r.employment.employeeId, r.template);
      else if (
        !(await accessibleAmong(tx, ISSUE, [r.employment.employeeId])).has(r.employment.employeeId)
      )
        throw new ResourceNotFoundError();
      if (r.status !== 'PENDING')
        throw attestationViolation('REQUEST_NOT_PENDING', 'This request was already handled.', 409);
      const document =
        input.decision === 'ISSUE'
          ? await this.create(tx, r.template, r.employmentId, {
              language: r.language as AttestationLanguage,
              year: r.year,
              selfService: false,
            })
          : null;
      await tx.attestationRequest.update({
        where: { id },
        data: {
          status: input.decision === 'ISSUE' ? 'ISSUED' : 'REJECTED',
          decidedAt: new Date(),
          decidedBy: actor.userId,
          decisionComment: input.comment,
          documentId: document?.id ?? null,
        },
      });
      await this.notifications.notify(tx, {
        eventType: 'employee.attestation_decided',
        recipients: [r.requestedBy],
        values: {
          documentName: { labels: r.template.labels as Record<string, string> },
          decision: {
            labels:
              input.decision === 'ISSUE'
                ? { fr: 'document disponible', en: 'document available', ar: 'الوثيقة متاحة' }
                : { fr: 'refusée', en: 'rejected', ar: 'مرفوضة' },
          },
          comment: input.comment,
        },
        link: '/app/attestations',
        entity: { type: 'attestation_request', id },
        dedupKey: `employee.attestation_decided:${id}`,
      });
      await this.audit(tx, 'employee.attestation_request_decided', 'attestation_request', id, {
        decision: input.decision,
      });
      return (await this.toRequests(tx, { id }))[0]!;
    });
  }

  cancelRequest(id: string): Promise<AttestationRequest> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const r = await tx.attestationRequest.findUnique({ where: { id } });
      if (!r || r.requestedBy !== actor.userId) throw new ResourceNotFoundError();
      if (r.status !== 'PENDING')
        throw attestationViolation('REQUEST_NOT_PENDING', 'This request was already handled.', 409);
      await tx.attestationRequest.update({ where: { id }, data: { status: 'CANCELLED' } });
      return (await this.toRequests(tx, { id }))[0]!;
    });
  }

  // ---- Registre et documents -------------------------------------------------------------------
  private async toIssued(tx: TenantTransaction, where: Prisma.AttestationWhereInput) {
    const rows = await tx.attestation.findMany({
      where,
      include: {
        template: true,
        employment: {
          include: {
            employee: { include: { personalInfo: { where: { validTo: null }, take: 1 } } },
          },
        },
      },
      orderBy: { issuedAt: 'desc' },
      take: 300,
    });
    const users = await tx.user.findMany({
      where: { id: { in: rows.map((r) => r.issuedBy) } },
      select: { id: true, displayName: true },
    });
    return rows.map((r): IssuedAttestation => {
      const info = r.employment.employee.personalInfo[0];
      return {
        id: r.id,
        reference: r.reference,
        verificationCode: '',
        template: {
          id: r.template.id,
          code: r.template.code,
          labels: r.template.labels as Record<string, string>,
        },
        person: {
          employeeId: r.employment.employeeId,
          employmentId: r.employmentId,
          displayName: info ? `${info.preferredName ?? info.firstName} ${info.lastName}` : '—',
          employeeNumber: r.employment.employeeNumber,
        },
        language: r.language as AttestationLanguage,
        year: r.year,
        issuedAt: r.issuedAt.toISOString(),
        issuedBy: users.find((u) => u.id === r.issuedBy)?.displayName ?? '',
        selfService: r.selfService,
      };
    });
  }

  documents(employmentId?: string): Promise<IssuedAttestation[]> {
    return this.db.run(async (tx) => {
      const where = currentTenantActor().capabilities.has(ISSUE)
        ? await employeeWhere(tx, ISSUE)
        : null;
      if (!where) return [];
      return this.toIssued(tx, {
        employment: { employee: where },
        ...(employmentId && { employmentId }),
      });
    });
  }

  mine(): Promise<{ documents: IssuedAttestation[]; requests: AttestationRequest[] }> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => ({
      documents: await this.toIssued(tx, { employment: { employee: { userId: actor.userId } } }),
      requests: await this.toRequests(tx, { employment: { employee: { userId: actor.userId } } }),
    }));
  }

  /** PDF d'un document déjà délivré (régénéré à l'identique) : le collaborateur ou les RH */
  pdf(id: string) {
    return this.db.run(async (tx) => {
      const row = await tx.attestation.findUnique({
        where: { id },
        include: { template: true, employment: { include: { employee: true } } },
      });
      if (!row) throw new ResourceNotFoundError();
      const own = row.employment.employee.userId === currentTenantActor().userId;
      if (!own) await this.assertIssuer(tx, row.employment.employeeId, row.template);
      return this.pdfOf(tx, id, null);
    });
  }

  private async pdfOf(tx: TenantTransaction, id: string, code: string | null) {
    const actor = currentTenantActor();
    const row = await tx.attestation.findUniqueOrThrow({ where: { id } });
    const json = await this.cipher.decrypt(tx, actor.tenantId, row.contentEnc, contentContext(id));
    if (sha256(json) !== row.sha256)
      throw new ConflictError('The stored document is inconsistent.');
    const content = JSON.parse(json) as Content;
    const [branding, tenant] = await Promise.all([
      tx.tenantBranding.findUnique({ where: { tenantId: actor.tenantId } }),
      this.prisma.client.tenant.findUnique({
        where: { id: actor.tenantId },
        select: { slug: true },
      }),
    ]);
    const document: AttestationDocument = {
      language: row.language as AttestationLanguage,
      company: {
        name: content.companyName,
        lines: content.companyLines,
        logo: branding?.logo ? Buffer.from(branding.logo) : null,
        accent: branding?.primaryColor ?? null,
      },
      title: content.title,
      body: content.body,
      reference: row.reference,
      place: content.place,
      issuedOn: content.issuedOn,
      signatoryName: content.signatoryName,
      signatoryTitle: content.signatoryTitle,
      verification: {
        code: content.verificationCode,
        url: tenant ? `${this.config.WEB_ORIGIN}/verify/${tenant.slug}` : null,
      },
      issuedAt: row.issuedAt,
    };
    await recordUserAudit(tx, actor.tenantId, {
      module: 'employee',
      action: 'employee.attestation_downloaded',
      entityType: 'attestation',
      entityId: id,
      after: { reference: row.reference, issue: !!code },
    });
    return {
      id,
      reference: row.reference,
      verificationCode: code ?? content.verificationCode,
      pdf: await renderAttestationPdf(document),
      filename: `${row.reference}.pdf`,
    };
  }

  // ---- Vérification publique ---------------------------------------------------------------------
  /** Vérification d'un document (sans connexion) : référence, date, société, nature — rien d'autre */
  async verify(slug: string, code: string): Promise<AttestationVerification> {
    const none = { valid: false, reference: null, issuedAt: null, company: null, template: null };
    const tenant = await this.prisma.client.tenant.findUnique({
      where: { slug },
      select: { id: true, status: true },
    });
    if (!tenant || tenant.status !== 'ACTIVE') return none;
    const normalized = code
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .replace(/(.{4})(?=.)/g, '$1-');
    const context = RequestContext.get();
    return RequestContext.run(
      {
        requestId: context?.requestId ?? randomUUID(),
        ...(context?.ip && { ip: context.ip }),
        tenantId: tenant.id,
      },
      () =>
        this.db.run(async (tx) => {
          const row = await tx.attestation.findUnique({
            where: { verificationHash: sha256(normalized) },
            include: { template: true, employment: { include: { company: true } } },
          });
          if (!row || row.tenantId !== tenant.id) return none;
          await recordUserAudit(tx, tenant.id, {
            module: 'employee',
            action: 'employee.attestation_verified',
            entityType: 'attestation',
            entityId: row.id,
            actorType: 'SYSTEM',
            after: { reference: row.reference },
          });
          return {
            valid: true,
            reference: row.reference,
            issuedAt: row.issuedAt.toISOString(),
            company: row.employment.company.tradeName ?? row.employment.company.legalName,
            template: (row.template.labels as Record<string, string>)['fr'] ?? row.template.code,
          };
        }),
    );
  }

  private audit(
    tx: TenantTransaction,
    action: string,
    entityType: string,
    entityId: string,
    after: unknown,
  ) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'employee',
      action,
      entityType,
      entityId,
      after,
    });
  }
}

export const ATTESTATION_VARIABLE_LIST = Object.entries(HR_ATTESTATION_VARIABLES).map(
  ([code, sensitivity]) => ({ code: code as HrAttestationVariable, sensitivity }),
);
