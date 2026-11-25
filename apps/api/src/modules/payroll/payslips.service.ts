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
import { PayrollCalculator, type ResultPayload, cumulativeContext } from './payroll-calculator.js';
import { PayrollCorrectionsService } from './payroll-corrections.service.js';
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
    private readonly corrections: PayrollCorrectionsService,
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
    const payload = await this.calculator.readPayload(tx, result.id, result.payloadEnc);
    return this.documentFrom(
      tx,
      { period: result.run.period, employmentId: result.employmentId, payload },
      settings,
      watermark,
    );
  }

  /** Document à partir d'un bulletin déchiffré (bulletin de la paie ou rectificatif) */
  async documentFrom(
    tx: TenantTransaction,
    source: {
      period: ResultRow['run']['period'];
      employmentId: string;
      payload: ResultPayload;
      corrected?: { issuedAt: Date };
    },
    settings: PayslipTemplateSettings,
    watermark?: string,
  ): Promise<PayslipDocument> {
    const { period, payload } = source;
    const company = period.company;
    const { end } = monthBounds(period.period);
    const lang = settings.language;
    const employment = await tx.employment.findUniqueOrThrow({
      where: { id: source.employmentId },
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
      issuedAt: source.corrected?.issuedAt ?? period.closedAt ?? new Date(),
      ...(source.corrected && { corrected: true }),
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

  /** Corrections approuvées des bulletins (ADR-075), de la plus récente à la plus ancienne */
  private ownCorrections(tx: TenantTransaction, rows: ResultRow[]) {
    return tx.payrollCorrection.findMany({
      where: {
        status: { in: ['APPROVED', 'SETTLED'] },
        OR: rows.map((r) => ({ employmentId: r.employmentId, originPeriodId: r.run.periodId })),
      },
      orderBy: { decidedAt: 'desc' },
    });
  }

  async mine(): Promise<MyPayslip[]> {
    return this.db.run(async (tx) => {
      // Seul le calcul retenu à la clôture fait foi
      const rows = (await this.ownResults(tx)).filter(
        (row) => row.run.period.closedRunId === row.runId && row.payloadEnc,
      );
      const corrections = rows.length ? await this.ownCorrections(tx, rows) : [];
      const out: MyPayslip[] = [];
      for (const row of rows) {
        const payload = await this.calculator.readPayload(tx, row.id, row.payloadEnc!);
        const own = corrections.filter(
          (c) => c.employmentId === row.employmentId && c.originPeriodId === row.run.periodId,
        );
        const company = {
          code: row.run.period.company.code,
          legalName: row.run.period.company.legalName,
        };
        out.push({
          resultId: row.id,
          period: row.run.period.period,
          company,
          currency: payload.currency,
          netPay: payload.totals.NET_PAY ?? '0',
          closedAt: row.run.period.closedAt?.toISOString() ?? '',
          kind: 'PAYSLIP',
          status: own[0] ? (own[0].kind === 'CANCEL' ? 'CANCELLED' : 'REPLACED') : 'VALID',
        });
        // Bulletins rectificatifs : le plus récent fait foi, les précédents sont remplacés
        for (const [index, c] of own.entries()) {
          if (c.kind !== 'RECTIFY') continue;
          const corrected = await this.corrections.correctedPayload(tx, c.id, true);
          out.push({
            resultId: c.id,
            period: row.run.period.period,
            company,
            currency: corrected.payload.currency,
            netPay: corrected.payload.totals.NET_PAY ?? '0',
            closedAt: c.decidedAt?.toISOString() ?? '',
            kind: 'CORRECTED',
            status:
              index === 0 ? 'VALID' : own[index - 1]!.kind === 'CANCEL' ? 'CANCELLED' : 'REPLACED',
          });
        }
      }
      return out.sort((a, b) =>
        a.period === b.period ? (a.closedAt < b.closedAt ? 1 : -1) : a.period < b.period ? 1 : -1,
      );
    });
  }

  /** Bulletin rectificatif (gestionnaires de paie, ou le collaborateur pour lui-même) */
  async correctedPdf(id: string, own: boolean): Promise<{ pdf: Buffer; filename: string }> {
    return this.db.run(async (tx) => {
      const { correction, payload } = await this.corrections.correctedPayload(tx, id, own);
      if (own) {
        const mine = await this.ownResults(tx);
        if (!mine.some((r) => r.employmentId === correction.employmentId))
          throw new ResourceNotFoundError();
      }
      const period = await tx.payrollPeriod.findUniqueOrThrow({
        where: { id: correction.originPeriodId },
        include: { company: true },
      });
      const { settings } = await this.settingsFor(tx, period, period.company.countryCode);
      const document = await this.documentFrom(
        tx,
        {
          period,
          employmentId: correction.employmentId,
          payload,
          corrected: { issuedAt: correction.decidedAt ?? correction.requestedAt },
        },
        settings,
        ['APPROVED', 'SETTLED'].includes(correction.status) ? undefined : 'PROVISOIRE',
      );
      await recordUserAudit(tx, currentTenantActor().tenantId, {
        module: 'payroll',
        action: 'payroll.payslip_downloaded',
        entityType: 'payroll_correction',
        entityId: correction.id,
        after: { period: period.period, own, corrected: true },
      });
      return {
        pdf: await this.render(document),
        filename: `bulletin-rectificatif-${period.period}.pdf`,
      };
    });
  }

  async minePdf(resultId: string): Promise<{ pdf: Buffer; filename: string }> {
    return this.db.run(async (tx) => {
      const row = (await this.ownResults(tx)).find(
        (r) => r.id === resultId && r.run.period.closedRunId === r.runId,
      );
      if (!row) return this.correctedPdf(resultId, true);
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
