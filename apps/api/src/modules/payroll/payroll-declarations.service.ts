import {
  DECLARATION_TYPES,
  DEFAULT_DUE_RULES,
  DEFAULT_PREESTABLISHED_LAYOUT,
  type DeclarationCalendar,
  type DeclarationIssue,
  type DeclarationRule,
  type DeclarationSettings,
  type DeclarationType,
  ErrorCode,
  type PayrollContent,
  type PayrollDeclaration,
  type PreestablishedLayout,
  addAmounts,
  dueDate,
  type fileDeclarationSchema,
  isAnnual,
  parsePreestablished,
  type payDeclarationSchema,
  payrollExportDefinitionSchema,
  reconcilePreestablished,
  type updateDeclarationSettingsSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { accessibleAmong } from '../employee/index.js';
import { type ExportEmployee, renderExport, vocabularyOf } from './export-render.js';
import { PayrollCalculator, type ResultPayload, cumulativeContext } from './payroll-calculator.js';
import { correctionContext } from './payroll-corrections.service.js';
import { monthBounds } from './payroll-definition.js';
import { companyAllowed, inForceVersion } from './payroll-period-helpers.js';
import { storedContent } from './payroll-rules.service.js';

const MANAGE = 'payroll.declaration:manage' as const;
const RESTRICTED = 'employee.record:read_restricted' as const;
const declarationContext = (id: string) => `payroll-declaration:${id}`;
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const LABELS: Record<DeclarationType, { fr: string; en: string; ar: string }> = {
  CNSS_MONTHLY: { fr: 'CNSS mensuelle', en: 'monthly CNSS', ar: 'الضمان الاجتماعي الشهري' },
  IR_MONTHLY: { fr: 'IR mensuel', en: 'monthly income tax', ar: 'الضريبة على الدخل الشهرية' },
  IR_ANNUAL: { fr: 'état 9421', en: '9421 statement', ar: 'بيان 9421' },
};

export const declarationViolation = (rule: DeclarationRule, message: string, status = 422) =>
  new DomainError(ErrorCode.PAYROLL_PERIOD_VIOLATION, status, message, [
    { path: '', code: rule, message },
  ]);

type Row = Prisma.PayrollDeclarationGetPayload<{ include: { company: true } }>;
type Company = Prisma.CompanyGetPayload<object>;
interface Summary {
  employees: number;
  base: string;
  employee: string;
  employer: string;
  total: string;
  components: { code: string; base: string; employee: string; employer: string }[];
  months: string[];
}
interface Preestablished {
  entries: number;
  ignored: number;
  matched: number;
  notListed: { employeeNumber: string; displayName: string; number: string | null }[];
  missingNumber: { employeeNumber: string; displayName: string; number: string | null }[];
  notPaid: { number: string; name: string }[];
}
interface Source {
  employees: ExportEmployee[];
  sourceAt: Date;
  months: string[];
  content: PayrollContent | null;
  currency: string;
}

/**
 * Déclarations sociales et fiscales (ADR-076) : CNSS mensuelle (rapprochement du préétabli),
 * IR mensuel, état annuel 9421. Données : bulletins de la période clôturée (bulletins
 * rectifiés ou annulés pris en compte) ou cumuls de l'année ; contrôles, fichier par le moteur
 * d'exports (modèle paramétré), cycle préparée → contrôlée → déposée → payée, rectificatives.
 */
@Injectable()
export class PayrollDeclarationsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly calculator: PayrollCalculator,
    private readonly cipher: TenantDataCipher,
  ) {}

  // ---- Paramètres ----------------------------------------------------------------------------
  async readSettings(tx: TenantTransaction): Promise<DeclarationSettings> {
    const tenantId = currentTenantActor().tenantId;
    const row = await tx.payrollDeclarationSettings.findUnique({ where: { tenantId } });
    const templates = (row?.templates ?? {}) as Partial<Record<DeclarationType, string | null>>;
    return {
      dueRules: { ...DEFAULT_DUE_RULES, ...((row?.dueRules ?? {}) as object) },
      reminderDays: row?.reminderDays ?? 5,
      templates: Object.fromEntries(
        DECLARATION_TYPES.map((t) => [t, templates[t] ?? null]),
      ) as Record<DeclarationType, string | null>,
      preestablishedLayout:
        (row?.preestablishedLayout as PreestablishedLayout | undefined) ??
        DEFAULT_PREESTABLISHED_LAYOUT,
      socialComponents: row?.socialComponents ?? [
        'CNSS',
        'AMO',
        'FAMILY_ALLOWANCES',
        'VOCATIONAL_TRAINING',
      ],
      taxComponents: row?.taxComponents ?? ['INCOME_TAX'],
    };
  }

  private assertManager() {
    if (!currentTenantActor().capabilities.has(MANAGE)) throw new ForbiddenError();
  }

  settings(): Promise<DeclarationSettings> {
    this.assertManager();
    return this.db.run((tx) => this.readSettings(tx));
  }

  updateSettings(
    input: z.output<typeof updateDeclarationSettingsSchema>,
  ): Promise<DeclarationSettings> {
    this.assertManager();
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const current = await this.readSettings(tx);
      const next = { ...current, ...input } as DeclarationSettings;
      for (const id of Object.values(next.templates).filter((v): v is string => !!v)) {
        const t = await tx.payrollExportTemplate.findUnique({ where: { id } });
        if (!t || t.kind !== 'DECLARATION')
          throw declarationViolation(
            'PREESTABLISHED_INVALID',
            'Choose a declaration template.',
            400,
          );
      }
      const data = {
        dueRules: next.dueRules as unknown as Prisma.InputJsonValue,
        reminderDays: next.reminderDays,
        templates: next.templates as unknown as Prisma.InputJsonValue,
        preestablishedLayout: next.preestablishedLayout as unknown as Prisma.InputJsonValue,
        socialComponents: next.socialComponents,
        taxComponents: next.taxComponents,
        updatedBy: actor.userId,
      };
      await tx.payrollDeclarationSettings.upsert({
        where: { tenantId: actor.tenantId },
        create: { tenantId: actor.tenantId, ...data },
        update: data,
      });
      await this.audit(
        tx,
        'payroll.declaration_settings_updated',
        'payroll_declaration_settings',
        actor.tenantId,
        input,
      );
      return this.readSettings(tx);
    });
  }

  // ---- Données sources -----------------------------------------------------------------------
  private async company(tx: TenantTransaction, companyId: string) {
    const company = await tx.company.findUnique({ where: { id: companyId } });
    if (!company || !companyAllowed(MANAGE, company)) throw new ResourceNotFoundError();
    return company;
  }

  /** Identité des salariés (noms, n° de sécurité sociale, CIN) pour les fichiers */
  private async identities(tx: TenantTransaction, employmentIds: string[], at: string) {
    const employments = await tx.employment.findMany({
      where: { id: { in: employmentIds } },
      orderBy: { employeeNumber: 'asc' },
      include: {
        employee: {
          include: {
            personalInfo: {
              where: { OR: [{ validTo: null }, { validTo: { gt: day(at) } }] },
              orderBy: { validFrom: 'asc' },
              take: 1,
            },
            identityDocuments: { where: { docType: { in: ['SOCIAL_SECURITY', 'NATIONAL_ID'] } } },
          },
        },
      },
    });
    const readable = await accessibleAmong(
      tx,
      RESTRICTED,
      employments.map((e) => e.employeeId),
    );
    if (readable.size < new Set(employments.map((e) => e.employeeId)).size)
      throw new DomainError(
        ErrorCode.FORBIDDEN,
        403,
        'Some employees of this company are outside your scope: the declaration would be incomplete.',
      );
    const tenantId = currentTenantActor().tenantId;
    const out = [];
    for (const e of employments) {
      const info = e.employee.personalInfo[0];
      const reveal = async (type: string) => {
        const doc = e.employee.identityDocuments.find((d) => d.docType === type);
        return doc
          ? this.cipher.decrypt(tx, tenantId, doc.numberEnc, `identity-number:${doc.id}`)
          : null;
      };
      const first = info ? (info.preferredName ?? info.firstName) : '';
      const last = info?.lastName ?? '';
      out.push({
        employment: e,
        values: {
          EMPLOYEE_NUMBER: e.employeeNumber,
          FIRST_NAME: first,
          LAST_NAME: last,
          FULL_NAME: `${first} ${last}`.trim(),
          HIRE_DATE: iso(e.hireDate),
          TERMINATION_DATE: e.terminationDate ? iso(e.terminationDate) : null,
          SOCIAL_SECURITY_NUMBER: await reveal('SOCIAL_SECURITY'),
          NATIONAL_ID: await reveal('NATIONAL_ID'),
          IBAN: null,
          BIC: null,
          BANK_ACCOUNT: null,
          BANK_NAME: null,
          ACCOUNT_HOLDER: null,
        } as Record<string, string | null>,
      });
    }
    return out;
  }

  /** Mois : bulletins de la clôture, remplacés par le dernier bulletin rectifié (ou annulé) */
  private async monthly(tx: TenantTransaction, company: Company, period: string): Promise<Source> {
    const row = await tx.payrollPeriod.findUnique({
      where: {
        tenantId_companyId_period: { tenantId: company.tenantId, companyId: company.id, period },
      },
    });
    if (!row || row.status !== 'CLOSED' || !row.closedRunId)
      throw declarationViolation(
        'PERIOD_NOT_CLOSED',
        'Declarations are prepared from a closed payroll period.',
      );
    const [results, corrections, run] = await Promise.all([
      tx.payrollResult.findMany({ where: { runId: row.closedRunId, status: 'OK' } }),
      tx.payrollCorrection.findMany({
        where: { originPeriodId: row.id, status: { in: ['APPROVED', 'SETTLED'] } },
        orderBy: { decidedAt: 'desc' },
      }),
      tx.payrollRun.findUniqueOrThrow({
        where: { id: row.closedRunId },
        include: { version: true },
      }),
    ]);
    const payloads = new Map<string, ResultPayload>();
    for (const r of results)
      payloads.set(r.employmentId, await this.calculator.readPayload(tx, r.id, r.payloadEnc!));
    let sourceAt = row.closedAt!;
    const latest = new Map<string, (typeof corrections)[number]>();
    for (const c of corrections) if (!latest.has(c.employmentId)) latest.set(c.employmentId, c);
    for (const c of latest.values()) {
      if (c.decidedAt && c.decidedAt > sourceAt) sourceAt = c.decidedAt;
      if (c.kind === 'CANCEL' || !c.payloadEnc) payloads.delete(c.employmentId);
      else
        payloads.set(
          c.employmentId,
          JSON.parse(await this.calculator.decrypt(tx, c.payloadEnc, correctionContext(c.id))),
        );
    }
    const people = await this.identities(tx, [...payloads.keys()], monthBounds(period).end);
    let currency = company.currencyCode;
    const employees: ExportEmployee[] = people.map((p) => {
      const payload = payloads.get(p.employment.id)!;
      currency = payload.currency;
      return {
        ref: { employeeNumber: p.employment.employeeNumber, displayName: p.values['FULL_NAME']! },
        values: p.values,
        lines: payload.lines,
        totals: payload.totals,
        inputs: payload.inputs,
      };
    });
    return {
      employees,
      sourceAt,
      months: [period],
      content: storedContent(run.version.content),
      currency,
    };
  }

  /** Année : cumuls de l'année (bulletins clôturés, rappels et corrections compris) */
  private async annual(tx: TenantTransaction, company: Company, year: string): Promise<Source> {
    const periods = await tx.payrollPeriod.findMany({
      where: { companyId: company.id, status: 'CLOSED', period: { startsWith: `${year}-` } },
      orderBy: { period: 'asc' },
    });
    if (!periods.length)
      throw declarationViolation('NOTHING_TO_DECLARE', 'No closed payroll period this year.');
    const employments = await tx.employment.findMany({
      where: { companyId: company.id },
      select: { id: true },
    });
    const cumulatives = await tx.payrollCumulative.findMany({
      where: { employmentId: { in: employments.map((e) => e.id) }, year: Number(year) },
    });
    let sourceAt = periods.at(-1)!.closedAt!;
    const data = new Map<
      string,
      {
        totals: Record<string, string>;
        components: Record<string, { employee: string; employer: string }>;
      }
    >();
    for (const c of cumulatives) {
      if (c.updatedAt > sourceAt) sourceAt = c.updatedAt;
      data.set(
        c.employmentId,
        JSON.parse(await this.calculator.decrypt(tx, c.payloadEnc, cumulativeContext(c.id))),
      );
    }
    const people = await this.identities(tx, [...data.keys()], `${year}-12-31`);
    const version = await inForceVersion(tx, periods.at(-1)!.ruleSetId, `${year}-12`);
    const set = await tx.payrollRuleSet.findUnique({ where: { id: periods.at(-1)!.ruleSetId } });
    return {
      employees: people.map((p) => {
        const d = data.get(p.employment.id)!;
        return {
          ref: { employeeNumber: p.employment.employeeNumber, displayName: p.values['FULL_NAME']! },
          values: p.values,
          lines: Object.entries(d.components).map(([code, v]) => ({
            code,
            base: null,
            employeeAmount: v.employee,
            employerAmount: v.employer,
          })),
          totals: d.totals,
          inputs: {},
        };
      }),
      sourceAt,
      months: periods.map((p) => p.period),
      content: version ? storedContent(version.content) : null,
      currency: set?.currency ?? company.currencyCode,
    };
  }

  private source(tx: TenantTransaction, company: Company, type: DeclarationType, period: string) {
    return isAnnual(type) ? this.annual(tx, company, period) : this.monthly(tx, company, period);
  }

  /** Montants de la déclaration */
  private summarize(type: DeclarationType, source: Source, settings: DeclarationSettings): Summary {
    const codes = type === 'CNSS_MONTHLY' ? settings.socialComponents : settings.taxComponents;
    const components = codes.map((code) => {
      const c = { code, base: '0.00', employee: '0.00', employer: '0.00' };
      for (const e of source.employees)
        for (const l of e.lines.filter((x) => x.code === code)) {
          c.base = addAmounts(c.base, l.base ?? '0');
          c.employee = addAmounts(c.employee, l.employeeAmount);
          c.employer = addAmounts(c.employer, l.employerAmount);
        }
      return c;
    });
    const baseKey = type === 'CNSS_MONTHLY' ? 'GROSS_SOCIAL' : 'GROSS_TAXABLE';
    const employee = components.reduce((a, c) => addAmounts(a, c.employee), '0.00');
    const employer = components.reduce((a, c) => addAmounts(a, c.employer), '0.00');
    return {
      employees: source.employees.length,
      base: source.employees.reduce((a, e) => addAmounts(a, e.totals[baseKey] ?? '0'), '0.00'),
      employee,
      employer,
      total: addAmounts(employee, employer),
      components,
      months: source.months,
    };
  }

  /** Contrôles et fichier (modèle paramétré) */
  private async check(
    tx: TenantTransaction,
    input: {
      id: string;
      company: Company;
      type: DeclarationType;
      period: string;
      source: Source;
      settings: DeclarationSettings;
      preestablished: Preestablished | null;
      preparedAt: Date;
    },
  ) {
    const { company, type, source } = input;
    const issues: DeclarationIssue[] = [];
    const add = (
      code: DeclarationIssue['code'],
      blocking: boolean,
      message: string,
      employee: string | null = null,
    ) => issues.push({ code, blocking, employee, message });
    if (type === 'CNSS_MONTHLY') {
      if (!company.socialSecurityNumber)
        add('EMPLOYER_NUMBER', true, 'The company has no CNSS affiliation number.');
      for (const e of source.employees)
        if (!e.values['SOCIAL_SECURITY_NUMBER'])
          add(
            'EMPLOYEE_NUMBER',
            true,
            'No CNSS registration number in the record.',
            e.ref.displayName,
          );
      if (input.preestablished) {
        for (const p of input.preestablished.notListed)
          add(
            'NOT_LISTED',
            false,
            'Paid but not in the pre-established file: declare as a new hire.',
            p.displayName,
          );
        for (const p of input.preestablished.notPaid)
          add(
            'NOT_PAID',
            false,
            `Insured ${p.number} not paid this month: declare the exit or zero days.`,
            p.name,
          );
      }
    } else {
      if (!company.taxId) add('EMPLOYER_TAX_ID', true, 'The company has no tax identifier.');
      if (isAnnual(type)) {
        for (const e of source.employees)
          if (!e.values['NATIONAL_ID'])
            add(
              'EMPLOYEE_ID_DOCUMENT',
              false,
              'No national ID number in the record.',
              e.ref.displayName,
            );
        if (source.months.length < 12)
          add(
            'MISSING_MONTHS',
            false,
            `${source.months.length} closed month(s) out of 12 this year.`,
          );
      }
    }
    let file: {
      templateId: string;
      definition: unknown;
      name: string;
      sha256: string;
      size: number;
      rows: number;
    } | null = null;
    const templateId = input.settings.templates[type];
    if (templateId) {
      const template = await tx.payrollExportTemplate.findUnique({ where: { id: templateId } });
      if (template?.active) {
        const definition = payrollExportDefinitionSchema.parse(template.definition);
        const out = this.render(definition, input);
        for (const a of out.anomalies)
          add('FILE', true, a.message, a.employee?.displayName ?? null);
        file = {
          templateId,
          definition,
          name: out.fileName,
          sha256: createHash('sha256').update(out.content).digest('hex'),
          size: out.content.length,
          rows: out.rowCount,
        };
      }
    }
    return { issues, file };
  }

  private render(
    definition: z.output<typeof payrollExportDefinitionSchema>,
    input: {
      id: string;
      company: Company;
      type: DeclarationType;
      period: string;
      source: Source;
      preparedAt: Date;
    },
  ) {
    const { company, period, source } = input;
    const bounds = isAnnual(input.type)
      ? { start: `${period}-01-01`, end: `${period}-12-31` }
      : monthBounds(period);
    return renderExport({
      definition,
      vocabulary: vocabularyOf(source.content),
      file: {
        PERIOD: period,
        PERIOD_START: bounds.start,
        PERIOD_END: bounds.end,
        PAYMENT_DATE: bounds.end,
        CREATION_DATE: iso(input.preparedAt),
        CREATED_AT: input.preparedAt.toISOString(),
        EXPORT_ID: input.id,
        COMPANY_CODE: company.code,
        COMPANY_NAME: company.legalName,
        COMPANY_REGISTRATION: company.registrationNumber,
        COMPANY_TAX_ID: company.taxId,
        COMPANY_SOCIAL_SECURITY: company.socialSecurityNumber,
        CURRENCY: source.currency,
      },
      employees: source.employees,
    });
  }

  private async reconcile(
    tx: TenantTransaction,
    row: Row,
    source: Source,
  ): Promise<Preestablished | null> {
    if (!row.preestablishedEnc) return null;
    const stored = JSON.parse(
      await this.calculator.decrypt(tx, row.preestablishedEnc, declarationContext(row.id)),
    ) as { entries: { number: string; name: string }[]; ignored: number };
    const r = reconcilePreestablished(
      stored.entries,
      source.employees.map((e) => ({
        employeeNumber: e.ref.employeeNumber,
        displayName: e.ref.displayName,
        number: e.values['SOCIAL_SECURITY_NUMBER'] ?? null,
      })),
    );
    return {
      entries: stored.entries.length,
      ignored: stored.ignored,
      matched: r.matched.length,
      notListed: r.notListed,
      missingNumber: r.missingNumber,
      notPaid: r.notPaid,
    };
  }

  // ---- Préparation ------------------------------------------------------------------------------
  /** Prépare (ou recalcule) la déclaration ; une déclaration déposée se corrige par une rectificative */
  prepare(input: {
    companyId: string;
    type: DeclarationType;
    period: string;
  }): Promise<PayrollDeclaration> {
    return this.db.run(
      async (tx) => {
        const company = await this.company(tx, input.companyId);
        const latest = await tx.payrollDeclaration.findFirst({
          where: { companyId: company.id, type: input.type, period: input.period },
          orderBy: { version: 'desc' },
          include: { company: true },
        });
        if (latest && (latest.status === 'FILED' || latest.status === 'PAID'))
          throw declarationViolation(
            'DECLARATION_LOCKED',
            'This declaration was filed: prepare an amending declaration if data changed.',
            409,
          );
        const id = await this.compute(tx, company, input.type, input.period, latest, null);
        await this.audit(tx, 'payroll.declaration_prepared', 'payroll_declaration', id, input);
        return this.toDto(tx, id);
      },
      { timeoutMs: 120_000 },
    );
  }

  /** Rectificative d'une déclaration déposée dont les données ont changé */
  amend(id: string): Promise<PayrollDeclaration> {
    return this.db.run(
      async (tx) => {
        const row = await this.load(tx, id);
        const latest = await tx.payrollDeclaration.findFirst({
          where: { companyId: row.companyId, type: row.type, period: row.period },
          orderBy: { version: 'desc' },
        });
        if (latest?.id !== row.id || (row.status !== 'FILED' && row.status !== 'PAID'))
          throw declarationViolation(
            'DECLARATION_NOT_FILED',
            'Only the latest filed declaration is amended.',
            409,
          );
        if (!(await this.isOutdated(tx, row)))
          throw declarationViolation(
            'DECLARATION_NOT_OUTDATED',
            'Nothing changed since the filing.',
            409,
          );
        const next = await this.compute(tx, row.company, row.type, row.period, null, row);
        await this.audit(tx, 'payroll.declaration_amended', 'payroll_declaration', next, {
          amends: id,
        });
        return this.toDto(tx, next);
      },
      { timeoutMs: 120_000 },
    );
  }

  private async compute(
    tx: TenantTransaction,
    company: Company,
    type: DeclarationType,
    period: string,
    existing: Row | null,
    amends: Row | null,
  ): Promise<string> {
    const actor = currentTenantActor();
    const settings = await this.readSettings(tx);
    const source = await this.source(tx, company, type, period);
    const id = existing?.id ?? uuidv7();
    const preparedAt = new Date();
    const preestablished = existing ? await this.reconcile(tx, existing, source) : null;
    const { issues, file } = await this.check(tx, {
      id,
      company,
      type,
      period,
      source,
      settings,
      preestablished,
      preparedAt,
    });
    const summary = this.summarize(type, source, settings);
    const data = {
      status: issues.some((i) => i.blocking) ? ('DRAFT' as const) : ('CHECKED' as const),
      dueDate: day(dueDate(type, period, settings.dueRules[type])),
      currency: source.currency,
      summaryEnc: await this.calculator.encrypt(
        tx,
        JSON.stringify(summary),
        declarationContext(id),
      ),
      issues: issues as unknown as Prisma.InputJsonValue,
      sourceAt: source.sourceAt,
      templateId: file?.templateId ?? null,
      definition: (file?.definition ?? Prisma.DbNull) as Prisma.InputJsonValue,
      fileName: file?.name ?? null,
      sha256: file?.sha256 ?? null,
      byteSize: file?.size ?? null,
      rowCount: file?.rows ?? null,
      preparedAt,
      preparedBy: actor.userId,
    };
    if (existing) await tx.payrollDeclaration.update({ where: { id }, data });
    else
      await tx.payrollDeclaration.create({
        data: {
          id,
          tenantId: actor.tenantId,
          companyId: company.id,
          type,
          period,
          version: amends ? amends.version + 1 : 1,
          amendsId: amends?.id ?? null,
          ...data,
        },
      });
    return id;
  }

  /** Fichier préétabli de la CNSS : lu, rapproché, conservé (chiffré) ; contrôles recalculés */
  uploadPreestablished(id: string, content: string): Promise<PayrollDeclaration> {
    return this.db.run(async (tx) => {
      const row = await this.load(tx, id);
      if (row.type !== 'CNSS_MONTHLY')
        throw declarationViolation(
          'PREESTABLISHED_INVALID',
          'Only for the monthly CNSS declaration.',
          400,
        );
      if (row.status === 'FILED' || row.status === 'PAID')
        throw declarationViolation('DECLARATION_LOCKED', 'This declaration was filed.', 409);
      const settings = await this.readSettings(tx);
      const parsed = parsePreestablished(content, settings.preestablishedLayout);
      if (!parsed.entries.length)
        throw declarationViolation(
          'PREESTABLISHED_INVALID',
          'No insured person found: check the file and its layout in the settings.',
          400,
        );
      await tx.payrollDeclaration.update({
        where: { id },
        data: {
          preestablishedEnc: await this.calculator.encrypt(
            tx,
            JSON.stringify(parsed),
            declarationContext(id),
          ),
        },
      });
      await this.compute(tx, row.company, row.type, row.period, await this.load(tx, id), null);
      await this.audit(tx, 'payroll.declaration_preestablished', 'payroll_declaration', id, {
        entries: parsed.entries.length,
        ignored: parsed.ignored,
      });
      return this.toDto(tx, id);
    });
  }

  // ---- Dépôt et paiement ---------------------------------------------------------------------
  file(id: string, input: z.output<typeof fileDeclarationSchema>): Promise<PayrollDeclaration> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await this.load(tx, id);
      if (row.status === 'DRAFT')
        throw declarationViolation(
          'DECLARATION_HAS_ANOMALIES',
          'Fix the blocking anomalies first.',
        );
      if (row.status !== 'CHECKED')
        throw declarationViolation(
          'DECLARATION_LOCKED',
          'This declaration was already filed.',
          409,
        );
      await tx.payrollDeclaration.update({
        where: { id },
        data: {
          status: 'FILED',
          filedOn: day(input.filedOn),
          filedBy: actor.userId,
          filingReference: input.reference,
          filingComment: input.comment,
        },
      });
      await this.audit(tx, 'payroll.declaration_filed', 'payroll_declaration', id, input);
      return this.toDto(tx, id);
    });
  }

  pay(id: string, input: z.output<typeof payDeclarationSchema>): Promise<PayrollDeclaration> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await this.load(tx, id);
      if (row.status !== 'FILED')
        throw declarationViolation(
          'DECLARATION_NOT_FILED',
          'Record the filing before the payment.',
          409,
        );
      await tx.payrollDeclaration.update({
        where: { id },
        data: {
          status: 'PAID',
          paidOn: day(input.paidOn),
          paidBy: actor.userId,
          paymentReference: input.reference,
          paidAmount: new Prisma.Decimal(input.amount),
        },
      });
      await this.audit(tx, 'payroll.declaration_paid', 'payroll_declaration', id, {
        reference: input.reference,
        paidOn: input.paidOn,
      });
      return this.toDto(tx, id);
    });
  }

  /** Fichier régénéré à l'identique (définition figée, données de la préparation) */
  download(id: string): Promise<{ content: Buffer; fileName: string; contentType: string }> {
    return this.db.run(async (tx) => {
      const row = await this.load(tx, id);
      if (!row.definition || !row.fileName)
        throw declarationViolation(
          'NOTHING_TO_DECLARE',
          'No file template for this declaration.',
          404,
        );
      const definition = payrollExportDefinitionSchema.parse(row.definition);
      const source = await this.source(tx, row.company, row.type, row.period);
      const out = this.render(definition, {
        id: row.id,
        company: row.company,
        type: row.type,
        period: row.period,
        source,
        preparedAt: row.preparedAt,
      });
      const sha = createHash('sha256').update(out.content).digest('hex');
      if (sha !== row.sha256)
        throw declarationViolation(
          'DECLARATION_NOT_OUTDATED',
          'The data changed since the preparation: prepare it again (or an amending declaration).',
          409,
        );
      await this.audit(tx, 'payroll.declaration_downloaded', 'payroll_declaration', id, {
        fileName: row.fileName,
      });
      const type =
        definition.format === 'XML'
          ? 'application/xml'
          : definition.format === 'CSV'
            ? 'text/csv'
            : 'text/plain';
      return {
        content: out.content,
        fileName: row.fileName,
        contentType: `${type}; charset=${definition.encoding === 'LATIN1' ? 'iso-8859-1' : 'utf-8'}`,
      };
    });
  }

  // ---- Lecture ---------------------------------------------------------------------------------
  private async load(tx: TenantTransaction, id: string): Promise<Row> {
    const row = await tx.payrollDeclaration.findUnique({
      where: { id },
      include: { company: true },
    });
    if (!row || !companyAllowed(MANAGE, row.company)) throw new ResourceNotFoundError();
    return row;
  }

  /** Données changées après le dépôt (correction d'un bulletin du mois, cumuls de l'année) */
  private async isOutdated(tx: TenantTransaction, row: Row): Promise<boolean> {
    if (row.status !== 'FILED' && row.status !== 'PAID') return false;
    if (isAnnual(row.type)) {
      const latest = await tx.payrollCumulative.findFirst({
        where: {
          year: Number(row.period),
          employment: { companyId: row.companyId },
          updatedAt: { gt: row.sourceAt },
        },
        select: { id: true },
      });
      return !!latest;
    }
    const changed = await tx.payrollCorrection.findFirst({
      where: {
        origin: { companyId: row.companyId, period: row.period },
        status: { in: ['APPROVED', 'SETTLED'] },
        decidedAt: { gt: row.sourceAt },
      },
      select: { id: true },
    });
    return !!changed;
  }

  private async toDto(tx: TenantTransaction, id: string): Promise<PayrollDeclaration> {
    const row = await this.load(tx, id);
    const summary = JSON.parse(
      await this.calculator.decrypt(tx, row.summaryEnc, declarationContext(row.id)),
    ) as Summary;
    let preestablished: Preestablished | null = null;
    if (row.preestablishedEnc) {
      const source = await this.source(tx, row.company, row.type, row.period).catch(() => null);
      preestablished = source ? await this.reconcile(tx, row, source) : null;
    }
    const users = await tx.user.findMany({
      where: {
        id: { in: [row.preparedBy, row.filedBy, row.paidBy].filter((v): v is string => !!v) },
      },
      select: { id: true, displayName: true },
    });
    const name = (u: string | null) => users.find((x) => x.id === u)?.displayName ?? null;
    const today = iso(new Date());
    return {
      id: row.id,
      type: row.type,
      company: { id: row.company.id, code: row.company.code, legalName: row.company.legalName },
      period: row.period,
      version: row.version,
      amends: row.amendsId,
      status: row.status,
      dueDate: iso(row.dueDate),
      overdue: (row.status === 'DRAFT' || row.status === 'CHECKED') && iso(row.dueDate) < today,
      outdated: await this.isOutdated(tx, row),
      currency: row.currency,
      summary,
      issues: row.issues as unknown as DeclarationIssue[],
      file: row.fileName
        ? {
            name: row.fileName,
            sha256: row.sha256!,
            size: row.byteSize ?? 0,
            rows: row.rowCount ?? 0,
          }
        : null,
      preestablished,
      preparedAt: row.preparedAt.toISOString(),
      preparedBy: name(row.preparedBy) ?? '',
      filedAt: row.filedOn ? iso(row.filedOn) : null,
      filedBy: name(row.filedBy),
      filingReference: row.filingReference,
      filingComment: row.filingComment,
      paidAt: row.paidOn ? iso(row.paidOn) : null,
      paidBy: name(row.paidBy),
      paymentReference: row.paymentReference,
      paidAmount: row.paidAmount?.toFixed(2) ?? null,
    };
  }

  get(id: string): Promise<PayrollDeclaration> {
    return this.db.run((tx) => this.toDto(tx, id));
  }

  list(q: {
    companyId?: string | undefined;
    year?: number | undefined;
  }): Promise<PayrollDeclaration[]> {
    this.assertManager();
    return this.db.run(async (tx) => {
      const rows = await tx.payrollDeclaration.findMany({
        where: {
          ...(q.companyId && { companyId: q.companyId }),
          ...(q.year && { period: { startsWith: String(q.year) } }),
        },
        include: { company: true },
        orderBy: [{ period: 'desc' }, { type: 'asc' }, { version: 'desc' }],
        take: 300,
      });
      const out: PayrollDeclaration[] = [];
      for (const r of rows.filter((r) => companyAllowed(MANAGE, r.company)))
        out.push(await this.toDto(tx, r.id));
      return out;
    });
  }

  /** Échéancier : déclarations attendues de l'année pour les sociétés du périmètre */
  calendar(q: {
    companyId?: string | undefined;
    year?: number | undefined;
  }): Promise<DeclarationCalendar> {
    this.assertManager();
    const year = q.year ?? new Date().getUTCFullYear();
    return this.db.run(async (tx) => {
      const settings = await this.readSettings(tx);
      const companies = (
        await tx.company.findMany({ where: q.companyId ? { id: q.companyId } : {} })
      ).filter((c) => companyAllowed(MANAGE, c));
      const [periods, declarations] = await Promise.all([
        tx.payrollPeriod.findMany({
          where: {
            companyId: { in: companies.map((c) => c.id) },
            OR: [
              { period: { startsWith: `${year}-` } },
              { period: { startsWith: `${year - 1}-` } },
            ],
          },
          select: { companyId: true, period: true, status: true },
        }),
        tx.payrollDeclaration.findMany({
          where: { companyId: { in: companies.map((c) => c.id) } },
          include: { company: true },
          orderBy: { version: 'desc' },
        }),
      ]);
      const today = iso(new Date());
      const out: DeclarationCalendar = [];
      for (const company of companies) {
        const entries: { type: DeclarationType; period: string; ready: boolean }[] = [];
        for (const p of periods.filter(
          (x) => x.companyId === company.id && x.period.startsWith(`${year}-`),
        ))
          for (const type of ['CNSS_MONTHLY', 'IR_MONTHLY'] as const)
            entries.push({ type, period: p.period, ready: p.status === 'CLOSED' });
        const previous = periods.filter(
          (x) =>
            x.companyId === company.id &&
            x.period.startsWith(`${year - 1}-`) &&
            x.status === 'CLOSED',
        );
        if (previous.length)
          entries.push({ type: 'IR_ANNUAL', period: String(year - 1), ready: true });
        for (const e of entries) {
          const d = declarations.find(
            (x) => x.companyId === company.id && x.type === e.type && x.period === e.period,
          );
          const due = dueDate(e.type, e.period, settings.dueRules[e.type]);
          out.push({
            type: e.type,
            company: { id: company.id, code: company.code, legalName: company.legalName },
            period: e.period,
            dueDate: due,
            overdue: due < today && (!d || d.status === 'DRAFT' || d.status === 'CHECKED'),
            ready: e.ready,
            declaration: d
              ? {
                  id: d.id,
                  status: d.status,
                  version: d.version,
                  outdated: await this.isOutdated(tx, d),
                }
              : null,
          });
        }
      }
      return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.type.localeCompare(b.type));
    });
  }

  /**
   * Relances (traitement quotidien, sans acteur) : déclarations mensuelles attendues pour les
   * périodes clôturées des trois derniers mois, et état 9421 de l'année passée, non déposés à
   * moins de N jours de l'échéance (ou en retard).
   */
  async dueSoon(tx: TenantTransaction, tenantId: string) {
    const row = await tx.payrollDeclarationSettings.findUnique({ where: { tenantId } });
    const rules = { ...DEFAULT_DUE_RULES, ...((row?.dueRules ?? {}) as object) } as Record<
      DeclarationType,
      { monthOffset: number; day: number }
    >;
    const limit = new Date();
    limit.setUTCDate(limit.getUTCDate() + (row?.reminderDays ?? 5));
    const horizon = iso(limit);
    const now = new Date();
    const from = `${now.getUTCFullYear() - 1}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const periods = await tx.payrollPeriod.findMany({
      where: { status: 'CLOSED', period: { gte: from } },
      include: { company: true },
    });
    const filed = await tx.payrollDeclaration.findMany({
      where: { status: { in: ['FILED', 'PAID'] } },
      select: { companyId: true, type: true, period: true },
    });
    const isFiled = (companyId: string, type: DeclarationType, period: string) =>
      filed.some((f) => f.companyId === companyId && f.type === type && f.period === period);
    const out: {
      key: string;
      company: Company;
      label: { fr: string; en: string; ar: string };
      period: string;
      dueDate: string;
    }[] = [];
    const push = (company: Company, type: DeclarationType, period: string) => {
      const due = dueDate(type, period, rules[type]);
      if (due > horizon || isFiled(company.id, type, period)) return;
      if (out.some((o) => o.key === `${company.id}:${type}:${period}`)) return;
      out.push({
        key: `${company.id}:${type}:${period}`,
        company,
        label: LABELS[type],
        period,
        dueDate: due,
      });
    };
    for (const p of periods) {
      push(p.company, 'CNSS_MONTHLY', p.period);
      push(p.company, 'IR_MONTHLY', p.period);
      push(p.company, 'IR_ANNUAL', p.period.slice(0, 4));
    }
    // L'état annuel n'est attendu qu'une fois l'année écoulée
    const year = String(now.getUTCFullYear());
    return out.filter((o) => !(o.label === LABELS.IR_ANNUAL && o.period >= year));
  }

  private audit(
    tx: TenantTransaction,
    action: string,
    entityType: string,
    entityId: string,
    after: unknown,
  ) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'payroll',
      action,
      entityType,
      entityId,
      after,
    });
  }
}
