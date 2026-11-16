import {
  type MyPayslip,
  type PayslipTemplateSettings,
  payslipTemplateSettingsSchema,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { accessibleAmong } from '../employee/index.js';
import { PayrollCalculator, cumulativeContext } from './payroll-calculator.js';
import { completedYears, monthBounds } from './payroll-definition.js';
import { type PayslipDocument, renderPayslipPdf } from './payslip-pdf.js';
import {
  type PayslipSnapshot,
  PayslipTemplatesService,
  employerIdentifiers,
  fieldLabel,
} from './payslip-templates.service.js';

const READ_OWN = 'payroll.payslip:read';
const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

type ResultRow = Prisma.PayrollResultGetPayload<{
  include: { run: { include: { period: { include: { company: true } } } } };
}>;

/**
 * Bulletins de paie (ADR-064) : document assemblé à partir du résultat CHIFFRÉ du calcul et du
 * modèle (figé à la clôture) ; rendu PDF à la demande. Aucun montant n'est recalculé ici.
 */
@Injectable()
export class PayslipsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly calculator: PayrollCalculator,
    private readonly templates: PayslipTemplatesService,
  ) {}

  /** Modèle d'une période : figé à la clôture, sinon celui qui s'appliquerait aujourd'hui */
  async settingsFor(
    tx: TenantTransaction,
    period: { payslipSnapshot: Prisma.JsonValue | null; companyId: string },
    countryCode: string,
  ): Promise<PayslipSnapshot> {
    if (period.payslipSnapshot && typeof period.payslipSnapshot === 'object') {
      const snapshot = period.payslipSnapshot as unknown as PayslipSnapshot;
      return { ...snapshot, settings: payslipTemplateSettingsSchema.parse(snapshot.settings) };
    }
    return this.templates.resolve(tx, period.companyId, countryCode);
  }

  /** Document d'un bulletin (aucun contrôle d'accès : à faire par l'appelant) */
  async document(
    tx: TenantTransaction,
    result: ResultRow,
    settings: PayslipTemplateSettings,
    watermark?: string,
  ): Promise<PayslipDocument> {
    if (!result.payloadEnc) throw new ResourceNotFoundError();
    const period = result.run.period;
    const company = period.company;
    const { end } = monthBounds(period.period);
    const lang = settings.language;
    const payload = await this.calculator.readPayload(tx, result.id, result.payloadEnc);
    const employment = await tx.employment.findUniqueOrThrow({
      where: { id: result.employmentId },
      include: {
        employee: {
          include: {
            personalInfo: {
              where: { OR: [{ validTo: null }, { validTo: { gt: day(end) } }] },
              orderBy: { validFrom: 'asc' },
              take: 1,
            },
            identityDocuments: { where: { docType: 'SOCIAL_SECURITY' }, take: 1 },
          },
        },
        assignments: {
          where: {
            validFrom: { lte: day(end) },
            OR: [{ validTo: null }, { validTo: { gt: day(end) } }],
          },
          include: { job: true, orgUnit: { include: { versions: true } } },
          take: 1,
        },
      },
    });
    const person = employment.employee.personalInfo[0];
    const assignment = employment.assignments[0];
    const label = (labels: unknown) => {
      const l = (labels ?? {}) as Record<string, string>;
      return l[lang] ?? l.fr ?? '';
    };
    const dateFormat = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', {
      dateStyle: 'short',
      timeZone: 'UTC',
    });
    const years = completedYears(iso(employment.seniorityDate), end);
    const unitVersion = assignment?.orgUnit?.versions.find(
      (v) => v.validFrom <= day(end) && (v.validTo === null || v.validTo > day(end)),
    );
    const money = new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const values: Record<string, string | null> = {
      employeeNumber: employment.employeeNumber,
      hireDate: dateFormat.format(employment.hireDate),
      seniority:
        lang === 'fr'
          ? `${years} an${years > 1 ? 's' : ''}`
          : `${years} year${years > 1 ? 's' : ''}`,
      jobTitle: assignment?.job ? label(assignment.job.labels) : null,
      orgUnit: unitVersion ? label(unitVersion.labels) : null,
      dependents:
        payload.inputs.DEPENDENTS !== undefined ? String(payload.inputs.DEPENDENTS) : null,
      baseSalary:
        typeof payload.inputs.BASE_SALARY === 'string'
          ? `${money.format(Number(payload.inputs.BASE_SALARY))} ${payload.currency}`
          : null,
      // Numéro C3 : jamais en clair sur un document, 4 derniers chiffres seulement
      socialSecurityNumber: employment.employee.identityDocuments[0]
        ? `•••• ${employment.employee.identityDocuments[0].numberLast4}`
        : null,
    };
    const branding = await tx.tenantBranding.findUnique({
      where: { tenantId: currentTenantActor().tenantId },
    });
    let cumulatives: PayslipDocument['cumulatives'] = null;
    if (settings.showCumulatives && period.status === 'CLOSED') {
      const year = Number(period.period.slice(0, 4));
      const row = await tx.payrollCumulative.findUnique({
        where: { employmentId_year: { employmentId: employment.id, year } },
      });
      if (row) {
        const data = JSON.parse(
          await this.calculator.decrypt(tx, row.payloadEnc, cumulativeContext(row.id)),
        ) as { totals: Record<string, string> };
        cumulatives = { year, totals: data.totals };
      }
    }
    return {
      settings,
      ...(watermark ? { watermark } : {}),
      employer: {
        legalName: company.legalName,
        identifiers: employerIdentifiers(settings, company),
        logo: branding?.logo ? Buffer.from(branding.logo) : null,
        accent: branding?.primaryColor ?? null,
      },
      employee: {
        displayName: person
          ? `${person.preferredName ?? person.firstName} ${person.lastName}`
          : '—',
        fields: settings.employeeFields
          .map((f) => ({ label: fieldLabel(f, lang), value: values[f] ?? null }))
          .filter((f): f is { label: string; value: string } => !!f.value),
      },
      period: period.period,
      currency: payload.currency,
      lines: payload.lines,
      totals: payload.totals,
      cumulatives,
      issuedAt: period.closedAt ?? new Date(),
    };
  }

  /** Résultat avec sa période (pour le rendu) */
  loadResult(tx: TenantTransaction, resultId: string) {
    return tx.payrollResult.findUnique({
      where: { id: resultId },
      include: { run: { include: { period: { include: { company: true } } } } },
    });
  }

  render(document: PayslipDocument): Promise<Buffer> {
    return renderPayslipPdf(document);
  }

  // -------------------------------------------------------------------------
  // Espace du collaborateur : ses bulletins des périodes CLÔTURÉES
  // -------------------------------------------------------------------------
  private async ownResults(tx: TenantTransaction) {
    const actor = currentTenantActor();
    const employees = await tx.employee.findMany({
      where: { userId: actor.userId },
      select: { id: true },
    });
    // Périmètre « soi-même » (ou plus large) du droit de consulter les bulletins
    const allowed = await accessibleAmong(
      tx,
      READ_OWN,
      employees.map((e) => e.id),
    );
    if (!allowed.size) return [];
    return tx.payrollResult.findMany({
      where: {
        status: 'OK',
        employment: { employeeId: { in: [...allowed] } },
        run: { period: { status: 'CLOSED' } },
      },
      include: { run: { include: { period: { include: { company: true } } } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async mine(): Promise<MyPayslip[]> {
    return this.db.run(async (tx) => {
      const rows = await this.ownResults(tx);
      const out: MyPayslip[] = [];
      for (const row of rows) {
        // Seul le calcul retenu à la clôture fait foi
        if (row.run.period.closedRunId !== row.runId || !row.payloadEnc) continue;
        const payload = await this.calculator.readPayload(tx, row.id, row.payloadEnc);
        out.push({
          resultId: row.id,
          period: row.run.period.period,
          company: {
            code: row.run.period.company.code,
            legalName: row.run.period.company.legalName,
          },
          currency: payload.currency,
          netPay: payload.totals.NET_PAY ?? '0',
          closedAt: row.run.period.closedAt?.toISOString() ?? '',
        });
      }
      return out.sort((a, b) => (a.period < b.period ? 1 : -1));
    });
  }

  async minePdf(resultId: string): Promise<{ pdf: Buffer; filename: string }> {
    return this.db.run(async (tx) => {
      const row = (await this.ownResults(tx)).find(
        (r) => r.id === resultId && r.run.period.closedRunId === r.runId,
      );
      if (!row) throw new ResourceNotFoundError();
      const period = row.run.period;
      const { settings } = await this.settingsFor(tx, period, period.company.countryCode);
      const pdf = await this.render(await this.document(tx, row, settings));
      await recordUserAudit(tx, currentTenantActor().tenantId, {
        module: 'payroll',
        action: 'payroll.payslip_downloaded',
        entityType: 'payroll_result',
        entityId: row.id,
        after: { period: period.period, own: true },
      });
      return { pdf, filename: `bulletin-${period.period}.pdf` };
    });
  }
}
