import {
  DEFAULT_PAYSLIP_SETTINGS,
  type PayslipTemplate,
  type PayslipTemplateSettings,
  type createPayslipTemplateSchema,
  payslipTemplateSettingsSchema,
  type previewPayslipSchema,
  type updatePayslipTemplateSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { calculatePayroll } from '@ghr/payroll-engine';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  ConflictError,
  ForbiddenError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../core/errors/domain-error.js';
import { allowedCountries, countryAllowed } from './payroll-access.js';
import { PreparedPayrollCache } from './payroll-definition.js';
import { storedContent } from './payroll-rules.service.js';
import { type PayslipDocument, renderPayslipPdf } from './payslip-pdf.js';

const READ = 'payroll.rules:read';
const MANAGE = 'payroll.rules:manage';

type TemplateRow = Prisma.PayslipTemplateGetPayload<{ include: { company: true } }>;

/** Modèle figé dans une période à la clôture */
export interface PayslipSnapshot {
  templateId: string | null;
  name: string;
  settings: PayslipTemplateSettings;
}

/**
 * Modèles de bulletin (ADR-064) : réglages guidés par pays, ou propres à une société
 * (prioritaire) ; à défaut, réglages par défaut. Gérés avec le droit de paramétrer les règles
 * de paie du pays (périmètre), lisibles avec le droit de les consulter.
 */
@Injectable()
export class PayslipTemplatesService {
  private readonly cache = new PreparedPayrollCache(8);

  constructor(private readonly db: TenantDatabase) {}

  private async toDto(tx: TenantTransaction, row: TemplateRow): Promise<PayslipTemplate> {
    return {
      id: row.id,
      countryCode: row.countryCode,
      company: row.company
        ? { id: row.company.id, code: row.company.code, legalName: row.company.legalName }
        : null,
      name: row.name,
      settings: payslipTemplateSettingsSchema.parse(row.settings),
      canManage: await countryAllowed(tx, MANAGE, row.countryCode),
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
    };
  }

  private audit(tx: TenantTransaction, action: string, entityId: string, after: unknown) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'payroll',
      action,
      entityType: 'payslip_template',
      entityId,
      after,
    });
  }

  async list(): Promise<PayslipTemplate[]> {
    return this.db.run(async (tx) => {
      const readable = await allowedCountries(tx, READ);
      const rows = await tx.payslipTemplate.findMany({
        include: { company: true },
        orderBy: [{ countryCode: 'asc' }, { createdAt: 'asc' }],
      });
      const out: PayslipTemplate[] = [];
      for (const row of rows) {
        if (readable === 'ALL' || readable.has(row.countryCode))
          out.push(await this.toDto(tx, row));
      }
      return out;
    });
  }

  private async checkCompany(tx: TenantTransaction, countryCode: string, companyId: string | null) {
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

  async create(input: z.infer<typeof createPayslipTemplateSchema>): Promise<PayslipTemplate> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      if (!(await countryAllowed(tx, MANAGE, input.countryCode))) {
        throw new ForbiddenError('Your scope does not cover the payroll of this country.');
      }
      await this.checkCompany(tx, input.countryCode, input.companyId);
      try {
        const row = await tx.payslipTemplate.create({
          data: {
            tenantId: actor.tenantId,
            countryCode: input.countryCode,
            companyId: input.companyId,
            name: input.name,
            settings: input.settings as unknown as Prisma.InputJsonValue,
            createdBy: actor.userId,
          },
          include: { company: true },
        });
        await this.audit(tx, 'payroll.payslip_template_created', row.id, {
          countryCode: input.countryCode,
          companyId: input.companyId,
        });
        return this.toDto(tx, row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError(
            input.companyId
              ? 'This company already has its payslip template.'
              : 'This country already has its payslip template.',
          );
        }
        throw error;
      }
    });
  }

  private async load(tx: TenantTransaction, id: string): Promise<TemplateRow> {
    const row = await tx.payslipTemplate.findUnique({ where: { id }, include: { company: true } });
    if (!row || !(await countryAllowed(tx, READ, row.countryCode)))
      throw new ResourceNotFoundError();
    if (!(await countryAllowed(tx, MANAGE, row.countryCode))) {
      throw new ForbiddenError('Your scope does not cover the payroll of this country.');
    }
    return row;
  }

  async update(
    id: string,
    input: z.infer<typeof updatePayslipTemplateSchema>,
  ): Promise<PayslipTemplate> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await this.load(tx, id);
      const updated = await tx.payslipTemplate.updateMany({
        where: { id, version: input.version },
        data: {
          name: input.name,
          settings: input.settings as unknown as Prisma.InputJsonValue,
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      if (!updated.count) {
        throw new ConflictError('This template was changed by someone else: reload it.');
      }
      await this.audit(tx, 'payroll.payslip_template_updated', id, { name: input.name });
      return this.toDto(tx, await this.load(tx, id));
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      await this.load(tx, id);
      await tx.payslipTemplate.delete({ where: { id } });
      await this.audit(tx, 'payroll.payslip_template_deleted', id, {});
    });
  }

  /** Modèle applicable à une société : le sien, sinon celui du pays, sinon les réglages par défaut */
  async resolve(
    tx: TenantTransaction,
    companyId: string,
    countryCode: string,
  ): Promise<PayslipSnapshot> {
    const rows = await tx.payslipTemplate.findMany({
      where: { countryCode, OR: [{ companyId }, { companyId: null }] },
    });
    const row =
      rows.find((r) => r.companyId === companyId) ?? rows.find((r) => r.companyId === null);
    return row
      ? {
          templateId: row.id,
          name: row.name,
          settings: payslipTemplateSettingsSchema.parse(row.settings),
        }
      : { templateId: null, name: 'default', settings: DEFAULT_PAYSLIP_SETTINGS };
  }

  /**
   * Aperçu d'un modèle avec des données FICTIVES (aucune donnée de collaborateur) : bulletin
   * calculé avec les règles publiées du pays (salaire de 10 000), filigrane « EXEMPLE ».
   */
  async preview(input: z.infer<typeof previewPayslipSchema>): Promise<Buffer> {
    const document = await this.db.run(async (tx): Promise<PayslipDocument> => {
      if (!(await countryAllowed(tx, READ, input.countryCode))) {
        throw new ForbiddenError('Your scope does not cover the payroll of this country.');
      }
      const company = input.companyId
        ? await tx.company.findUnique({ where: { id: input.companyId } })
        : await tx.company.findFirst({ where: { countryCode: input.countryCode } });
      const branding = await tx.tenantBranding.findUnique({
        where: { tenantId: currentTenantActor().tenantId },
      });
      const set = await tx.payrollRuleSet.findFirst({
        where: { countryCode: input.countryCode },
        include: {
          versions: {
            where: { status: { in: ['PUBLISHED', 'DRAFT'] } },
            orderBy: [{ status: 'desc' }, { effectiveFrom: 'desc' }],
            take: 1,
          },
        },
      });
      const version = set?.versions[0];
      let lines: PayslipDocument['lines'] = [];
      let totals: Record<string, string> = {};
      if (version) {
        const content = storedContent(version.content);
        const sample: Record<string, string> = {};
        for (const i of content.inputs) {
          if (i.type !== 'number') continue;
          if (i.code === 'BASE_SALARY') sample[i.code] = '10000';
          else if (i.default === undefined)
            sample[i.code] = i.code === 'SENIORITY_YEARS' ? '3' : '0';
        }
        try {
          const result = calculatePayroll(
            this.cache.get(version.id, version.version, content),
            sample,
          );
          const meta = new Map(content.components.map((c) => [c.code, c]));
          lines = result.lines.map((l) => ({
            ...l,
            label: meta.get(l.code)?.label ?? { fr: l.code, en: l.code, ar: l.code },
            legalReference: null,
          }));
          totals = result.totals;
        } catch {
          // Règles incomplètes : l'aperçu montre la mise en page sans lignes
        }
      }
      const fr = input.settings.language === 'fr';
      return {
        settings: input.settings,
        watermark: fr ? 'EXEMPLE' : 'SAMPLE',
        employer: {
          legalName: company?.legalName ?? (fr ? 'Société exemple' : 'Sample company'),
          identifiers: employerIdentifiers(input.settings, company),
          logo: branding?.logo ? Buffer.from(branding.logo) : null,
          accent: branding?.primaryColor ?? null,
        },
        employee: {
          displayName: fr ? 'Collaborateur exemple' : 'Sample employee',
          fields: input.settings.employeeFields.map((f) => ({
            label: fieldLabel(f, input.settings.language),
            value: '…',
          })),
        },
        period: new Date().toISOString().slice(0, 7),
        currency: set?.currency ?? '',
        lines,
        totals,
        cumulatives: input.settings.showCumulatives
          ? { year: new Date().getUTCFullYear(), totals }
          : null,
        issuedAt: new Date(),
      };
    });
    return renderPayslipPdf(document);
  }
}

/** Identifiants employeur : ceux du modèle, sinon ceux de la société (RC, IF / ICE, CNSS…) */
export function employerIdentifiers(
  settings: PayslipTemplateSettings,
  company: {
    registrationNumber: string | null;
    taxId: string | null;
    socialSecurityNumber: string | null;
  } | null,
): { label: string; value: string }[] {
  if (settings.employerIdentifiers.length) return settings.employerIdentifiers;
  if (!company) return [];
  const fr = settings.language === 'fr';
  return [
    company.registrationNumber
      ? { label: fr ? 'N° registre' : 'Registration no.', value: company.registrationNumber }
      : null,
    company.taxId ? { label: fr ? 'Identifiant fiscal' : 'Tax ID', value: company.taxId } : null,
    company.socialSecurityNumber
      ? {
          label: fr ? 'N° affiliation sociale' : 'Social security no.',
          value: company.socialSecurityNumber,
        }
      : null,
  ].filter((x): x is { label: string; value: string } => x !== null);
}

const FIELD_LABELS: Record<string, { fr: string; en: string }> = {
  employeeNumber: { fr: 'Matricule', en: 'Employee no.' },
  hireDate: { fr: "Date d'entrée", en: 'Hire date' },
  seniority: { fr: 'Ancienneté', en: 'Seniority' },
  jobTitle: { fr: 'Emploi', en: 'Job' },
  orgUnit: { fr: 'Unité', en: 'Unit' },
  dependents: { fr: 'Personnes à charge', en: 'Dependents' },
  baseSalary: { fr: 'Salaire de base', en: 'Base salary' },
  socialSecurityNumber: { fr: 'N° sécurité sociale', en: 'Social security no.' },
};
export const fieldLabel = (field: string, language: 'fr' | 'en') =>
  FIELD_LABELS[field]?.[language] ?? field;
