import { createHash } from 'node:crypto';
import {
  ErrorCode,
  type ExportIssue,
  type PayrollExportCheck,
  type PayrollExportDefinition,
  type PayrollExportLibraryItem,
  type PayrollExportLog,
  type PayrollExportRule,
  type PayrollExportTemplate,
  type RunPayrollExportInput,
  type createPayrollExportTemplateSchema,
  type installPayrollExportSchema,
  payrollExportDefinitionSchema,
  type previewPayrollExportSchema,
  type updatePayrollExportTemplateSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { calculatePayroll } from '@ghr/payroll-engine';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../core/errors/domain-error.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { accessibleAmong } from '../employee/index.js';
import { BankAccountsService } from './bank-accounts.service.js';
import { EXPORT_LIBRARY } from './export-library.js';
import {
  type ExportEmployee,
  compileDefinition,
  renderExport,
  vocabularyOf,
} from './export-render.js';
import { allowedCountries, countryAllowed } from './payroll-access.js';
import { PayrollCalculator } from './payroll-calculator.js';
import { PreparedPayrollCache, monthBounds } from './payroll-definition.js';
import { companyAllowed } from './payroll-periods.service.js';
import { storedContent } from './payroll-rules.service.js';

const MANAGE = 'payroll.export:manage' as const;
const RUN = 'payroll.export:run' as const;
const READ_PERMISSIONS = [MANAGE, RUN, 'payroll.rules:read'] as const;
const RESTRICTED = 'employee.record:read_restricted' as const;

type TemplateRow = Prisma.PayrollExportTemplateGetPayload<{ include: { company: true } }>;

export const exportViolation = (rule: PayrollExportRule, message: string, status = 422) =>
  new DomainError(ErrorCode.PAYROLL_EXPORT_VIOLATION, status, message, [
    { path: '', code: rule, message },
  ]);

/** Vocabulaire d'un contenu de règles : rubriques et entrées numériques */
/** Vocabulaire des règles (déplacé dans le rendu, ré-exporté pour compatibilité) */
export { vocabularyOf };

/** Fichier produit (contenu + métadonnées) */
export interface ExportFile {
  content: Buffer;
  fileName: string;
  contentType: string;
  sha256: string;
}

const CONTENT_TYPES: Record<string, string> = {
  CSV: 'text/csv',
  FIXED: 'text/plain',
  XML: 'application/xml',
};
const charset = (d: PayrollExportDefinition) => (d.encoding === 'LATIN1' ? 'iso-8859-1' : 'utf-8');

/**
 * Moteur d'exports de paie (ADR-065) : modèles paramétrables (par pays ou société), bibliothèque
 * de modèles pré-remplis À VÉRIFIER, aperçu sur données fictives, contrôle puis production des
 * fichiers d'une période CLÔTURÉE uniquement (montants définitifs). Chaque fichier produit est
 * journalisé avec son empreinte SHA-256 ; son contenu n'est pas conservé.
 */
@Injectable()
export class PayrollExportsService {
  private readonly cache = new PreparedPayrollCache(8);

  constructor(
    private readonly db: TenantDatabase,
    private readonly cipher: TenantDataCipher,
    private readonly calculator: PayrollCalculator,
    private readonly banks: BankAccountsService,
  ) {}

  // -------------------------------------------------------------------------
  // Modèles
  // -------------------------------------------------------------------------
  private async readable(tx: TenantTransaction, countryCode: string) {
    for (const p of READ_PERMISSIONS) if (await countryAllowed(tx, p, countryCode)) return true;
    return false;
  }

  private async toDto(tx: TenantTransaction, row: TemplateRow): Promise<PayrollExportTemplate> {
    return {
      id: row.id,
      countryCode: row.countryCode,
      company: row.company
        ? { id: row.company.id, code: row.company.code, legalName: row.company.legalName }
        : null,
      code: row.code,
      name: row.name,
      kind: row.kind,
      definition: payrollExportDefinitionSchema.parse(row.definition),
      sourceLibrary: row.sourceLibrary,
      active: row.active,
      canManage: await countryAllowed(tx, MANAGE, row.countryCode),
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
    };
  }

  private audit(tx: TenantTransaction, action: string, entityId: string, after: unknown) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'payroll',
      action,
      entityType: 'payroll_export_template',
      entityId,
      after,
    });
  }

  async list(): Promise<PayrollExportTemplate[]> {
    return this.db.run(async (tx) => {
      const countries = new Set<string>();
      let all = false;
      for (const p of READ_PERMISSIONS) {
        const allowed = await allowedCountries(tx, p);
        if (allowed === 'ALL') all = true;
        else for (const c of allowed) countries.add(c);
      }
      const rows = await tx.payrollExportTemplate.findMany({
        where: all ? {} : { countryCode: { in: [...countries] } },
        include: { company: true },
        orderBy: [{ countryCode: 'asc' }, { code: 'asc' }],
      });
      const out: PayrollExportTemplate[] = [];
      for (const row of rows) out.push(await this.toDto(tx, row));
      return out;
    });
  }

  library(): PayrollExportLibraryItem[] {
    return EXPORT_LIBRARY.map(({ definition: _definition, ...item }) => item);
  }

  /** Règles du pays (dernière version publiée, sinon brouillon) : vocabulaire des modèles */
  private async countryContent(tx: TenantTransaction, countryCode: string) {
    const set = await tx.payrollRuleSet.findFirst({
      where: { countryCode },
      include: {
        versions: {
          where: { status: { in: ['PUBLISHED', 'DRAFT'] } },
          orderBy: [{ status: 'desc' }, { effectiveFrom: 'desc' }],
          take: 1,
        },
      },
    });
    const version = set?.versions[0];
    return version
      ? { version, content: storedContent(version.content), currency: set.currency }
      : null;
  }

  private async assertValid(
    tx: TenantTransaction,
    countryCode: string,
    definition: PayrollExportDefinition,
  ) {
    const rules = await this.countryContent(tx, countryCode);
    const { issues } = compileDefinition(definition, vocabularyOf(rules?.content ?? null));
    if (issues.length) {
      throw new DomainError(
        ErrorCode.PAYROLL_EXPORT_INVALID,
        422,
        'The export template is invalid.',
        issues.map((i) => ({ path: `definition.${i.path}`, code: i.code, message: i.message })),
      );
    }
  }

  private async checkScope(tx: TenantTransaction, countryCode: string, companyId: string | null) {
    if (!(await countryAllowed(tx, MANAGE, countryCode))) {
      throw new ForbiddenError('Your scope does not cover the payroll of this country.');
    }
    if (!companyId) return;
    const company = await tx.company.findUnique({ where: { id: companyId } });
    if (!company || company.countryCode !== countryCode) {
      throw new ValidationFailedError([
        {
          path: 'companyId',
          code: 'company_country',
          message: 'The company must belong to the template country.',
        },
      ]);
    }
  }

  private async insert(
    tx: TenantTransaction,
    input: z.output<typeof createPayrollExportTemplateSchema>,
    sourceLibrary: string | null,
  ): Promise<PayrollExportTemplate> {
    const actor = currentTenantActor();
    await this.checkScope(tx, input.countryCode, input.companyId);
    await this.assertValid(tx, input.countryCode, input.definition);
    try {
      const row = await tx.payrollExportTemplate.create({
        data: {
          tenantId: actor.tenantId,
          countryCode: input.countryCode,
          companyId: input.companyId,
          code: input.code,
          name: input.name,
          kind: input.kind,
          definition: input.definition as unknown as Prisma.InputJsonValue,
          sourceLibrary,
          createdBy: actor.userId,
        },
        include: { company: true },
      });
      await this.audit(tx, 'payroll.export_template_created', row.id, {
        code: row.code,
        countryCode: row.countryCode,
        companyId: row.companyId,
        sourceLibrary,
      });
      return this.toDto(tx, row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictError('This template code is already used.');
      }
      throw error;
    }
  }

  async create(input: z.output<typeof createPayrollExportTemplateSchema>) {
    return this.db.run((tx) => this.insert(tx, input, null));
  }

  /** Installe un modèle de la bibliothèque : il devient un modèle du client, modifiable */
  async install(input: z.output<typeof installPayrollExportSchema>) {
    const item = EXPORT_LIBRARY.find((t) => t.code === input.libraryCode);
    if (!item) throw new ResourceNotFoundError();
    if (item.countryCode && item.countryCode !== input.countryCode) {
      throw new ValidationFailedError([
        {
          path: 'countryCode',
          code: 'library_country',
          message: `This template is meant for country ${item.countryCode}.`,
        },
      ]);
    }
    return this.db.run((tx) =>
      this.insert(
        tx,
        {
          countryCode: input.countryCode,
          companyId: input.companyId,
          code: input.code,
          name: item.labels.fr,
          kind: item.kind,
          definition: structuredClone(item.definition),
        },
        `${item.code}@${item.version}`,
      ),
    );
  }

  private async loadForManage(tx: TenantTransaction, id: string): Promise<TemplateRow> {
    const row = await tx.payrollExportTemplate.findUnique({
      where: { id },
      include: { company: true },
    });
    if (!row || !(await this.readable(tx, row.countryCode))) throw new ResourceNotFoundError();
    if (!(await countryAllowed(tx, MANAGE, row.countryCode))) {
      throw new ForbiddenError('Your scope does not cover the payroll of this country.');
    }
    return row;
  }

  async update(id: string, input: z.output<typeof updatePayrollExportTemplateSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await this.loadForManage(tx, id);
      await this.assertValid(tx, row.countryCode, input.definition);
      const updated = await tx.payrollExportTemplate.updateMany({
        where: { id, version: input.version },
        data: {
          name: input.name,
          kind: input.kind,
          definition: input.definition as unknown as Prisma.InputJsonValue,
          active: input.active,
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      if (!updated.count) {
        throw new ConflictError('This template was changed by someone else: reload it.');
      }
      await this.audit(tx, 'payroll.export_template_updated', id, {
        code: row.code,
        active: input.active,
      });
      return this.toDto(tx, await this.loadForManage(tx, id));
    });
  }

  /** Suppression : seulement si aucun fichier n'a été produit (sinon : désactiver) */
  async remove(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      const row = await this.loadForManage(tx, id);
      if (await tx.payrollExport.count({ where: { templateId: id } })) {
        throw new ConflictError('Files were produced with this template: deactivate it instead.');
      }
      await tx.payrollExportTemplate.delete({ where: { id } });
      await this.audit(tx, 'payroll.export_template_deleted', id, { code: row.code });
    });
  }

  /**
   * Aperçu sur données FICTIVES (aucune donnée de collaborateur) : deux salariés calculés avec
   * les règles du pays ; renvoie le texte du fichier et ses anomalies.
   */
  async preview(input: z.output<typeof previewPayrollExportSchema>) {
    return this.db.run(async (tx) => {
      if (!(await this.readable(tx, input.countryCode))) {
        throw new ForbiddenError('Your scope does not cover the payroll of this country.');
      }
      const rules = await this.countryContent(tx, input.countryCode);
      const vocabulary = vocabularyOf(rules?.content ?? null);
      const employees: ExportEmployee[] = [];
      if (rules) {
        const samples: [string, string, string, string][] = [
          ['000001', 'Collaborateur', 'Exemple', '10000'],
          ['000002', 'Collaboratrice', 'Exemple', '7500'],
        ];
        for (const [number, first, last, salary] of samples) {
          const values: Record<string, string> = {};
          for (const i of rules.content.inputs) {
            if (i.type !== 'number') continue;
            if (i.code === 'BASE_SALARY') values[i.code] = salary;
            else if (i.default === undefined)
              values[i.code] = i.code === 'SENIORITY_YEARS' ? '3' : '0';
          }
          try {
            const r = calculatePayroll(
              this.cache.get(rules.version.id, rules.version.version, rules.content),
              values,
            );
            employees.push({
              ref: { employeeNumber: number, displayName: `${first} ${last}` },
              values: {
                EMPLOYEE_NUMBER: number,
                FIRST_NAME: first,
                LAST_NAME: last,
                FULL_NAME: `${first} ${last}`,
                HIRE_DATE: '2020-01-01',
                TERMINATION_DATE: null,
                SOCIAL_SECURITY_NUMBER: '123456789',
                IBAN: `${input.countryCode}00EXEMPLE0000000000000000`,
                BIC: 'EXEMPLE0',
                BANK_ACCOUNT: 'EXEMPLE0000000000000000',
                BANK_NAME: 'Banque exemple',
                ACCOUNT_HOLDER: `${first} ${last}`,
              },
              lines: r.lines,
              totals: r.totals,
              inputs: r.inputs,
            });
          } catch {
            // Règles incomplètes : l'aperçu montre la structure sans ligne
          }
        }
      }
      const { start, end } = monthBounds(new Date().toISOString().slice(0, 7));
      const out = renderExport({
        definition: input.definition,
        vocabulary,
        file: {
          PERIOD: start.slice(0, 7),
          PERIOD_START: start,
          PERIOD_END: end,
          PAYMENT_DATE: end,
          CREATION_DATE: new Date().toISOString().slice(0, 10),
          CREATED_AT: new Date().toISOString(),
          EXPORT_ID: uuidv7(),
          COMPANY_CODE: 'EXEMPLE',
          COMPANY_NAME: 'Société exemple',
          COMPANY_REGISTRATION: '000000',
          COMPANY_TAX_ID: '000000',
          COMPANY_SOCIAL_SECURITY: '0000000',
          CURRENCY: rules?.currency ?? '',
        },
        employees,
      });
      const decoded = out.content.toString(
        input.definition.encoding === 'LATIN1' ? 'latin1' : 'utf8',
      );
      return {
        fileName: out.fileName,
        rowCount: out.rowCount,
        content: decoded.replace(/^\uFEFF/, '').slice(0, 64_000),
        anomalies: out.anomalies,
        warnings: out.warnings,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Production (période clôturée)
  // -------------------------------------------------------------------------
  private async prepare(tx: TenantTransaction, periodId: string, input: RunPayrollExportInput) {
    const period = await tx.payrollPeriod.findUnique({
      where: { id: periodId },
      include: { company: true },
    });
    if (!period || !companyAllowed(RUN, period.company)) throw new ResourceNotFoundError();
    if (period.status !== 'CLOSED' || !period.closedRunId) {
      throw exportViolation(
        'PERIOD_NOT_CLOSED',
        'Payroll files are produced for closed periods only (final amounts).',
      );
    }
    const template = await tx.payrollExportTemplate.findUnique({ where: { id: input.templateId } });
    if (!template) throw new ResourceNotFoundError();
    if (
      template.countryCode !== period.company.countryCode ||
      (template.companyId !== null && template.companyId !== period.companyId)
    ) {
      throw exportViolation(
        'TEMPLATE_NOT_APPLICABLE',
        'This template does not apply to this company.',
      );
    }
    if (!template.active) {
      throw exportViolation('TEMPLATE_INACTIVE', 'This template is deactivated.');
    }
    const definition = payrollExportDefinitionSchema.parse(template.definition);
    const run = await tx.payrollRun.findUniqueOrThrow({
      where: { id: period.closedRunId },
      include: { version: true },
    });
    const content = storedContent(run.version.content);
    const results = await tx.payrollResult.findMany({
      where: { runId: run.id, status: 'OK' },
    });
    const employments = await tx.employment.findMany({
      where: { id: { in: results.map((r) => r.employmentId) } },
      orderBy: { employeeNumber: 'asc' },
    });
    const employeeIds = [...new Set(employments.map((e) => e.employeeId))];
    const readable = await accessibleAmong(tx, RESTRICTED, employeeIds);
    const hidden = employeeIds.filter((id) => !readable.has(id)).length;
    if (hidden) {
      throw exportViolation(
        'RESTRICTED_EMPLOYEES',
        `${hidden} employee(s) of this period are outside your scope: the file would be incomplete.`,
        403,
      );
    }
    const { start, end } = monthBounds(period.period);
    const atEnd = new Date(`${end}T00:00:00.000Z`);
    const people = await tx.employee.findMany({
      where: { id: { in: employeeIds } },
      include: {
        personalInfo: {
          where: { OR: [{ validTo: null }, { validTo: { gt: atEnd } }] },
          orderBy: { validFrom: 'asc' },
          take: 1,
        },
        identityDocuments: { where: { docType: { in: ['SOCIAL_SECURITY', 'NATIONAL_ID'] } } },
      },
    });
    const person = new Map(people.map((p) => [p.id, p]));
    const { active, pending } = await this.banks.forTransfers(
      tx,
      employments.map((e) => e.id),
    );
    const byEmployment = new Map(results.map((r) => [r.employmentId, r]));
    const tenantId = currentTenantActor().tenantId;
    const warnings: ExportIssue[] = [];
    const employees: ExportEmployee[] = [];
    let currency: string | null = null;
    for (const employment of employments) {
      const result = byEmployment.get(employment.id)!;
      const payload = await this.calculator.readPayload(tx, result.id, result.payloadEnc!);
      currency ??= payload.currency;
      const p = person.get(employment.employeeId);
      const info = p?.personalInfo[0];
      const first = info ? (info.preferredName ?? info.firstName) : '';
      const last = info?.lastName ?? '';
      const ref = {
        employeeNumber: employment.employeeNumber,
        displayName: `${first} ${last}`.trim(),
      };
      const docOf = (type: string) => p?.identityDocuments.find((d) => d.docType === type);
      const reveal = async (doc: { id: string; numberEnc: string } | undefined) =>
        doc ? this.cipher.decrypt(tx, tenantId, doc.numberEnc, `identity-number:${doc.id}`) : null;
      const ssn = await reveal(docOf('SOCIAL_SECURITY'));
      const nationalId = await reveal(docOf('NATIONAL_ID'));
      const bank = active.get(employment.id);
      if (pending.has(employment.id)) {
        warnings.push({
          rule: 'PENDING_BANK_CHANGE',
          employee: ref,
          field: null,
          message: bank
            ? 'A bank detail change awaits approval: the current validated account is used.'
            : 'A bank detail change awaits approval: no validated account yet.',
        });
      }
      employees.push({
        ref,
        values: {
          EMPLOYEE_NUMBER: employment.employeeNumber,
          FIRST_NAME: first,
          LAST_NAME: last,
          FULL_NAME: ref.displayName,
          HIRE_DATE: employment.hireDate.toISOString().slice(0, 10),
          TERMINATION_DATE: employment.terminationDate?.toISOString().slice(0, 10) ?? null,
          SOCIAL_SECURITY_NUMBER: ssn,
          NATIONAL_ID: nationalId,
          IBAN: bank?.scheme === 'IBAN' ? bank.identifier : null,
          BIC: bank?.bic ?? null,
          BANK_ACCOUNT: bank
            ? bank.scheme === 'IBAN'
              ? bank.identifier.slice(4)
              : bank.identifier
            : null,
          BANK_NAME: bank?.bankName ?? null,
          ACCOUNT_HOLDER: bank?.holderName ?? null,
        },
        lines: payload.lines,
        totals: payload.totals,
        inputs: payload.inputs,
      });
    }
    const exportId = uuidv7();
    const now = new Date();
    const paymentDate = input.paymentDate ?? end;
    const out = renderExport({
      definition,
      vocabulary: vocabularyOf(content),
      file: {
        PERIOD: period.period,
        PERIOD_START: start,
        PERIOD_END: end,
        PAYMENT_DATE: paymentDate,
        CREATION_DATE: now.toISOString().slice(0, 10),
        CREATED_AT: now.toISOString(),
        EXPORT_ID: exportId,
        COMPANY_CODE: period.company.code,
        COMPANY_NAME: period.company.legalName,
        COMPANY_REGISTRATION: period.company.registrationNumber,
        COMPANY_TAX_ID: period.company.taxId,
        COMPANY_SOCIAL_SECURITY: period.company.socialSecurityNumber,
        CURRENCY: currency,
      },
      employees,
    });
    return {
      period,
      template,
      definition,
      exportId,
      paymentDate,
      out: { ...out, warnings: [...warnings, ...out.warnings] },
    };
  }

  /** Contrôle avant production : nom du fichier, lignes, anomalies et avertissements */
  async check(periodId: string, input: RunPayrollExportInput): Promise<PayrollExportCheck> {
    return this.db.run(async (tx) => {
      const { out } = await this.prepare(tx, periodId, input);
      return {
        fileName: out.fileName,
        rowCount: out.rowCount,
        anomalies: out.anomalies,
        warnings: out.warnings,
      };
    });
  }

  /** Production : refusée tant qu'il reste une anomalie ; journalisée avec son empreinte */
  async generate(periodId: string, input: RunPayrollExportInput): Promise<ExportFile> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const { period, template, definition, exportId, paymentDate, out } = await this.prepare(
        tx,
        periodId,
        input,
      );
      if (out.anomalies.length) {
        throw new DomainError(
          ErrorCode.PAYROLL_EXPORT_VIOLATION,
          422,
          `${out.anomalies.length} anomaly(ies) block the file: check it first.`,
          [
            { path: '', code: 'HAS_ANOMALIES', message: 'Anomalies block the file.' },
            ...out.anomalies.slice(0, 50).map((a) => ({
              path: a.employee?.employeeNumber ?? '',
              code: a.rule,
              message: a.message,
            })),
          ],
        );
      }
      const sha256 = createHash('sha256').update(out.content).digest('hex');
      await tx.payrollExport.create({
        data: {
          id: exportId,
          tenantId: actor.tenantId,
          periodId: period.id,
          templateId: template.id,
          templateVersion: template.version,
          definition: definition as unknown as Prisma.InputJsonValue,
          fileName: out.fileName,
          sha256,
          byteSize: out.content.length,
          rowCount: out.rowCount,
          paymentDate: new Date(`${paymentDate}T00:00:00.000Z`),
          createdBy: actor.userId,
        },
      });
      // Aucun montant journalisé : modèle, période, nombre de lignes, empreinte
      await recordUserAudit(tx, actor.tenantId, {
        module: 'payroll',
        action: 'payroll.export_generated',
        entityType: 'payroll_period',
        entityId: period.id,
        after: {
          exportId,
          templateCode: template.code,
          period: period.period,
          rowCount: out.rowCount,
          sha256,
        },
      });
      return {
        content: out.content,
        fileName: out.fileName,
        contentType: `${CONTENT_TYPES[definition.format]}; charset=${charset(definition)}`,
        sha256,
      };
    });
  }

  /** Fichiers produits pour une période */
  async history(periodId: string): Promise<PayrollExportLog[]> {
    return this.db.run(async (tx) => {
      const period = await tx.payrollPeriod.findUnique({
        where: { id: periodId },
        include: { company: true },
      });
      if (
        !period ||
        ![RUN, 'payroll.period:manage', 'payroll.period:close'].some((p) =>
          companyAllowed(p, period.company),
        )
      ) {
        throw new ResourceNotFoundError();
      }
      const rows = await tx.payrollExport.findMany({
        where: { periodId },
        include: { template: true },
        orderBy: { createdAt: 'desc' },
      });
      const ids = [...new Set(rows.map((r) => r.createdBy))];
      const users = ids.length
        ? await tx.user.findMany({
            where: { id: { in: ids } },
            select: { id: true, displayName: true },
          })
        : [];
      const names = new Map(users.map((u) => [u.id, u.displayName]));
      return rows.map((r) => ({
        id: r.id,
        template: {
          id: r.template.id,
          code: r.template.code,
          name: r.template.name,
          kind: r.template.kind,
        },
        templateVersion: r.templateVersion,
        fileName: r.fileName,
        sha256: r.sha256,
        byteSize: r.byteSize,
        rowCount: r.rowCount,
        paymentDate: r.paymentDate?.toISOString().slice(0, 10) ?? null,
        createdAt: r.createdAt.toISOString(),
        createdBy: { id: r.createdBy, displayName: names.get(r.createdBy) ?? '—' },
      }));
    });
  }
}
