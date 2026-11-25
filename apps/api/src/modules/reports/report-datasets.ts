import {
  type ReportDataset,
  type ReportFieldDefinition,
  type ReportRow,
  CUSTOM_FIELD_PREFIX,
  nineBox,
  isHighPotential,
  yearsBetween,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { PayrollFiguresService } from '../payroll/index.js';

/** Population : tous les dossiers, ou ceux-là seulement */
export type Population = ReadonlySet<string> | 'ALL';
type Locale = 'fr' | 'en' | 'ar';

export interface DatasetContext {
  tx: TenantTransaction;
  /** Collaborateurs (employee_id) accessibles avec la permission de la source */
  population: Population;
  today: string;
  period: { from: string; to: string } | null;
  /** Présents aujourd'hui seulement (sources rattachées à un emploi) */
  activeOnly: boolean;
  locale: Locale;
  /** Champs personnalisés retenus (clé → définition) */
  custom: ReadonlyMap<string, ReportFieldDefinition>;
  maxRows: number;
}

/** Plafond de lignes lues (garde-fou mémoire) */
export const MAX_SOURCE_ROWS = 20_000;
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const labelOf = (labels: Prisma.JsonValue | null | undefined, locale: Locale) => {
  const l = (labels ?? {}) as Record<string, string>;
  return l[locale] ?? l['fr'] ?? Object.values(l)[0] ?? null;
};
const hours = (minutes: number | null | undefined) =>
  minutes === null || minutes === undefined ? null : Math.round((minutes / 60) * 100) / 100;

/** Prochaine occurrence (aujourd'hui compris) d'une date anniversaire */
export function nextAnniversary(date: string, today: string): string {
  const year = Number(today.slice(0, 4));
  const md = date.slice(5);
  const candidate = (y: number) => (md === '02-29' && !isLeap(y) ? `${y}-02-28` : `${y}-${md}`);
  const thisYear = candidate(year);
  return thisYear >= today ? thisYear : candidate(year + 1);
}
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/**
 * Sources des rapports (ADR-078) : lecture seule, lignes « à plat » (codes de champs du
 * catalogue), limitées à la population fournie. Les champs du collaborateur reflètent son
 * dossier aujourd'hui (ou au départ pour un collaborateur sorti).
 */
@Injectable()
export class ReportDatasets {
  constructor(private readonly payroll: PayrollFiguresService) {}

  async rows(dataset: ReportDataset, ctx: DatasetContext): Promise<ReportRow[]> {
    if (dataset === 'APPLICATIONS') return this.applications(ctx);
    const people = await this.people(ctx);
    if (dataset === 'EMPLOYEES') return [...people.values()].map((p) => p.row);
    const ids = [...people.keys()];
    if (!ids.length) return [];
    const span = ctx.period
      ? { gte: toDate(ctx.period.from), lt: new Date(toDate(ctx.period.to).getTime() + 86_400_000) }
      : undefined;
    const person = (employmentId: string) => people.get(employmentId)!.row;
    const take = ctx.maxRows;
    switch (dataset) {
      case 'ABSENCES': {
        const requests = await ctx.tx.leaveRequest.findMany({
          where: { employmentId: { in: ids }, ...(span ? { startDate: span } : {}) },
          select: {
            employmentId: true,
            startDate: true,
            endDate: true,
            quantity: true,
            status: true,
            directEntry: true,
            createdAt: true,
            leaveType: { select: { labels: true, category: true } },
          },
          orderBy: { startDate: 'asc' },
          take,
        });
        return requests.map((r) => ({
          ...person(r.employmentId),
          LEAVE_TYPE: labelOf(r.leaveType.labels, ctx.locale),
          LEAVE_CATEGORY: r.leaveType.category,
          START_DATE: day(r.startDate),
          END_DATE: day(r.endDate),
          DAYS: Number(r.quantity),
          REQUEST_STATUS: r.status,
          DIRECT_ENTRY: r.directEntry,
          REQUESTED_AT: day(r.createdAt),
        }));
      }
      case 'LEAVE_BALANCES': {
        const today = toDate(ctx.today);
        const balances = await ctx.tx.leaveBalance.findMany({
          where: {
            employmentId: { in: ids },
            periodStart: { lte: today },
            periodEnd: { gte: today },
          },
          select: {
            employmentId: true,
            periodStart: true,
            periodEnd: true,
            balance: true,
            leaveType: { select: { labels: true } },
          },
          take,
        });
        return balances.map((b) => ({
          ...person(b.employmentId),
          LEAVE_TYPE: labelOf(b.leaveType.labels, ctx.locale),
          PERIOD_START: day(b.periodStart),
          PERIOD_END: day(b.periodEnd),
          BALANCE: Number(b.balance),
        }));
      }
      case 'OVERTIME': {
        const weeks = await ctx.tx.overtimeWeek.findMany({
          where: { employmentId: { in: ids }, ...(span ? { weekStart: span } : {}) },
          select: {
            employmentId: true,
            weekStart: true,
            period: true,
            workedMinutes: true,
            totalMinutes: true,
            approvedDay: true,
            approvedNight: true,
            approvedRestDay: true,
            approvedRestNight: true,
            status: true,
            compensation: true,
          },
          orderBy: { weekStart: 'asc' },
          take,
        });
        return weeks.map((w) => ({
          ...person(w.employmentId),
          WEEK_START: day(w.weekStart),
          PAY_PERIOD: w.period,
          WORKED_HOURS: hours(w.workedMinutes),
          OVERTIME_HOURS: hours(w.totalMinutes),
          APPROVED_HOURS:
            w.status === 'APPROVED'
              ? hours(
                  (w.approvedDay ?? 0) +
                    (w.approvedNight ?? 0) +
                    (w.approvedRestDay ?? 0) +
                    (w.approvedRestNight ?? 0),
                )
              : 0,
          WEEK_STATUS: w.status,
          COMPENSATION: w.compensation,
        }));
      }
      case 'PAYROLL': {
        const from = ctx.period?.from.slice(0, 7) ?? '2000-01';
        const to = ctx.period?.to.slice(0, 7) ?? ctx.today.slice(0, 7);
        const figures = await this.payroll.monthlyTotals(ctx.tx, ids, from, to);
        const amount = (t: Record<string, string>, k: string) =>
          t[k] === undefined ? null : Number(t[k]);
        return figures
          .sort((a, b) => a.period.localeCompare(b.period))
          .slice(0, take)
          .map((p) => ({
            ...person(p.employmentId),
            PAY_MONTH: `${p.period}-01`,
            PAY_PERIOD: p.period,
            CURRENCY: p.currency,
            GROSS: amount(p.totals, 'GROSS'),
            GROSS_TAXABLE: amount(p.totals, 'GROSS_TAXABLE'),
            EMPLOYEE_CONTRIBUTIONS: amount(p.totals, 'EMPLOYEE_CONTRIBUTIONS'),
            EMPLOYER_CONTRIBUTIONS: amount(p.totals, 'EMPLOYER_CONTRIBUTIONS'),
            TAXES: amount(p.totals, 'TAXES'),
            NET_PAY: amount(p.totals, 'NET_PAY'),
            EMPLOYER_COST: amount(p.totals, 'EMPLOYER_COST'),
          }));
      }
      case 'TRAINING': {
        const [participants, domains] = await Promise.all([
          ctx.tx.trainingParticipant.findMany({
            where: { employmentId: { in: ids }, ...(span ? { session: { endDate: span } } : {}) },
            select: {
              employmentId: true,
              status: true,
              result: true,
              hoursAttended: true,
              session: {
                select: {
                  reference: true,
                  startDate: true,
                  endDate: true,
                  hours: true,
                  course: { select: { title: true, domainId: true } },
                },
              },
            },
            take,
          }),
          ctx.tx.trainingDomain.findMany({ select: { id: true, labels: true } }),
        ]);
        const domain = new Map(domains.map((d) => [d.id, labelOf(d.labels, ctx.locale)]));
        return participants.map((p) => ({
          ...person(p.employmentId),
          COURSE: p.session.course.title,
          TRAINING_DOMAIN: p.session.course.domainId
            ? (domain.get(p.session.course.domainId) ?? null)
            : null,
          SESSION: p.session.reference,
          SESSION_START: day(p.session.startDate),
          SESSION_END: day(p.session.endDate),
          HOURS: p.status === 'ATTENDED' ? Number(p.hoursAttended ?? p.session.hours) : null,
          PARTICIPANT_STATUS: p.status,
          RESULT: p.result,
        }));
      }
      case 'REVIEWS': {
        const reviews = await ctx.tx.review.findMany({
          where: {
            employmentId: { in: ids },
            ...(span ? { campaign: { dueDate: span } } : {}),
          },
          select: {
            employmentId: true,
            status: true,
            overallRating: true,
            objectivesScore: true,
            completedAt: true,
            campaign: { select: { labels: true, year: true, dueDate: true } },
          },
          take,
        });
        return reviews.map((r) => ({
          ...person(r.employmentId),
          CAMPAIGN: labelOf(r.campaign.labels, ctx.locale),
          CAMPAIGN_YEAR: r.campaign.year,
          REVIEW_STATUS: r.status,
          RATING: r.overallRating,
          OBJECTIVES_SCORE: r.objectivesScore === null ? null : Number(r.objectivesScore),
          DUE_DATE: day(r.campaign.dueDate),
          COMPLETED_AT: day(r.completedAt),
        }));
      }
      case 'TALENT': {
        const assessments = await ctx.tx.talentAssessment.findMany({
          where: { employmentId: { in: ids }, ...(span ? { calibratedAt: span } : {}) },
          select: {
            employmentId: true,
            finalPerformance: true,
            finalPotential: true,
            proposedPerformance: true,
            proposedPotential: true,
            flightRisk: true,
            departureImpact: true,
            calibratedAt: true,
            session: { select: { name: true } },
          },
          take,
        });
        return assessments.map((a) => {
          const perf = a.finalPerformance ?? a.proposedPerformance;
          const pot = a.finalPotential ?? a.proposedPotential;
          const box = perf && pot ? nineBox(perf, pot) : null;
          return {
            ...person(a.employmentId),
            TALENT_SESSION: a.session.name,
            PERFORMANCE_LEVEL: perf,
            POTENTIAL_LEVEL: pot,
            NINE_BOX: box,
            HIGH_POTENTIAL: box === null ? null : isHighPotential(box),
            FLIGHT_RISK: a.flightRisk,
            DEPARTURE_IMPACT: a.departureImpact,
            CALIBRATED_AT: day(a.calibratedAt),
          };
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Collaborateurs : une ligne par emploi
  // -------------------------------------------------------------------------
  private async people(ctx: DatasetContext): Promise<Map<string, { row: ReportRow }>> {
    if (ctx.population !== 'ALL' && !ctx.population.size) return new Map();
    const today = toDate(ctx.today);
    const rows = await ctx.tx.employment.findMany({
      where: {
        ...(ctx.population === 'ALL' ? {} : { employeeId: { in: [...ctx.population] } }),
        ...(ctx.activeOnly
          ? {
              hireDate: { lte: today },
              OR: [{ terminationDate: null }, { terminationDate: { gt: today } }],
            }
          : {}),
      },
      take: ctx.maxRows,
      select: {
        id: true,
        employeeNumber: true,
        hireDate: true,
        seniorityDate: true,
        terminationDate: true,
        company: { select: { legalName: true, tradeName: true, countryCode: true } },
        assignments: {
          select: {
            validFrom: true,
            validTo: true,
            fte: true,
            establishment: { select: { name: true } },
            orgUnitId: true,
            job: { select: { labels: true } },
            manager: {
              select: {
                employee: {
                  select: {
                    personalInfo: {
                      select: {
                        firstName: true,
                        lastName: true,
                        preferredName: true,
                        validTo: true,
                      },
                    },
                  },
                },
              },
            },
          },
          orderBy: { validFrom: 'asc' },
        },
        contracts: {
          where: { status: 'ACTIVE' },
          select: {
            startDate: true,
            endDate: true,
            contractType: { select: { labels: true } },
          },
          orderBy: { startDate: 'asc' },
        },
        terminations: {
          where: { status: { not: 'CANCELLED' } },
          select: { reason: { select: { labels: true } } },
        },
        employee: {
          select: {
            customAttributes: true,
            personalInfo: {
              select: {
                firstName: true,
                lastName: true,
                preferredName: true,
                birthDate: true,
                gender: true,
                nationalityCode: true,
                maritalStatus: true,
                personalEmail: true,
                personalPhone: true,
                validFrom: true,
                validTo: true,
              },
              orderBy: { validFrom: 'asc' },
            },
          },
        },
      },
    });
    const unitLabels = await this.unitLabels(ctx.tx, ctx.locale);
    const out = new Map<string, { row: ReportRow }>();
    for (const e of rows) {
      const hire = day(e.hireDate)!;
      const left = e.terminationDate ? day(e.terminationDate)! : null;
      // Situation : aujourd'hui, ou la veille du départ pour un collaborateur sorti
      const at =
        left && left <= ctx.today ? addDays(left, -1) : ctx.today < hire ? hire : ctx.today;
      const within = <T extends { validFrom: Date; validTo: Date | null }>(list: T[]) =>
        list
          .filter((x) => day(x.validFrom)! <= at && (!x.validTo || day(x.validTo)! > at))
          .at(-1) ?? list.at(-1);
      const a = within(e.assignments);
      const contract = e.contracts
        .filter((c) => day(c.startDate)! <= at && (!c.endDate || day(c.endDate)! >= at))
        .at(-1);
      const info =
        e.employee.personalInfo.filter((p) => !p.validTo || day(p.validTo)! > at).at(-1) ??
        e.employee.personalInfo.at(-1);
      const managerInfo =
        a?.manager?.employee.personalInfo.find((p) => !p.validTo) ??
        a?.manager?.employee.personalInfo.at(-1);
      const name = (
        p: { firstName: string; lastName: string; preferredName: string | null } | undefined,
      ) => (p ? `${p.preferredName ?? p.firstName} ${p.lastName}`.trim() : null);
      const birth = day(info?.birthDate);
      const row: ReportRow = {
        EMPLOYEE_NUMBER: e.employeeNumber,
        LAST_NAME: info?.lastName ?? null,
        FIRST_NAME: info ? (info.preferredName ?? info.firstName) : null,
        FULL_NAME: name(info),
        COMPANY: e.company.tradeName ?? e.company.legalName,
        COUNTRY: e.company.countryCode,
        ESTABLISHMENT: a?.establishment?.name ?? null,
        ORG_UNIT: a?.orgUnitId ? (unitLabels.get(a.orgUnitId) ?? null) : null,
        JOB: labelOf(a?.job?.labels, ctx.locale),
        MANAGER: name(managerInfo),
        CONTRACT_TYPE: labelOf(contract?.contractType.labels, ctx.locale),
        HIRE_DATE: hire,
        SENIORITY_YEARS: Math.round(Math.max(0, yearsBetween(day(e.seniorityDate)!, at)) * 10) / 10,
        EMPLOYMENT_STATUS:
          left && left <= ctx.today ? 'LEFT' : hire > ctx.today ? 'FUTURE' : 'ACTIVE',
        FTE: a ? Number(a.fte) : null,
        GENDER: info?.gender ?? null,
        AGE: birth ? Math.floor(yearsBetween(birth, ctx.today)) : null,
        SENIORITY_DATE: day(e.seniorityDate),
        TERMINATION_DATE: left,
        TERMINATION_REASON: labelOf(e.terminations[0]?.reason.labels, ctx.locale),
        CONTRACT_END_DATE: day(contract?.endDate),
        NEXT_WORK_ANNIVERSARY: left && left <= ctx.today ? null : nextAnniversary(hire, ctx.today),
        BIRTH_DATE: birth,
        NEXT_BIRTHDAY: birth ? nextAnniversary(birth, ctx.today) : null,
        NATIONALITY: info?.nationalityCode ?? null,
        MARITAL_STATUS: info?.maritalStatus ?? null,
        PERSONAL_EMAIL: info?.personalEmail ?? null,
        PERSONAL_PHONE: info?.personalPhone ?? null,
      };
      const attrs = (e.employee.customAttributes ?? {}) as Record<string, unknown>;
      for (const code of ctx.custom.keys()) {
        const value = attrs[code.slice(CUSTOM_FIELD_PREFIX.length)];
        row[code] = Array.isArray(value)
          ? value.join(', ')
          : value === undefined || value === null
            ? null
            : typeof value === 'number' || typeof value === 'boolean'
              ? value
              : String(value);
      }
      out.set(e.id, { row });
    }
    return out;
  }

  private async unitLabels(tx: TenantTransaction, locale: Locale): Promise<Map<string, string>> {
    const today = new Date();
    const rows = await tx.orgUnitVersion.findMany({
      where: { validFrom: { lte: today } },
      orderBy: { validFrom: 'asc' },
      select: { orgUnitId: true, labels: true },
    });
    const out = new Map<string, string>();
    for (const r of rows) out.set(r.orgUnitId, labelOf(r.labels, locale) ?? '');
    return out;
  }

  // -------------------------------------------------------------------------
  // Candidatures (sans donnée de candidat)
  // -------------------------------------------------------------------------
  private async applications(ctx: DatasetContext): Promise<ReportRow[]> {
    const span = ctx.period
      ? { gte: toDate(ctx.period.from), lt: new Date(toDate(ctx.period.to).getTime() + 86_400_000) }
      : undefined;
    const [rows, settings, units] = await Promise.all([
      ctx.tx.jobApplication.findMany({
        where: span ? { appliedAt: span } : {},
        select: {
          source: true,
          stageCode: true,
          status: true,
          appliedAt: true,
          hiredAt: true,
          rejectedAt: true,
          opening: {
            select: {
              title: true,
              requisition: {
                select: {
                  reference: true,
                  orgUnitId: true,
                  company: { select: { legalName: true, tradeName: true, countryCode: true } },
                  job: { select: { labels: true } },
                },
              },
            },
          },
        },
        orderBy: { appliedAt: 'asc' },
        take: ctx.maxRows,
      }),
      ctx.tx.recruitmentSettings.findFirst({ select: { stages: true } }),
      this.unitLabels(ctx.tx, ctx.locale),
    ]);
    const stages = new Map(
      ((settings?.stages ?? []) as unknown as { code: string; labels: Prisma.JsonValue }[]).map(
        (s) => [s.code, labelOf(s.labels, ctx.locale)],
      ),
    );
    return rows.map((a) => {
      const req = a.opening.requisition;
      return {
        REQUISITION: req.reference,
        OPENING: a.opening.title,
        COMPANY: req.company.tradeName ?? req.company.legalName,
        COUNTRY: req.company.countryCode,
        ORG_UNIT: req.orgUnitId ? (units.get(req.orgUnitId) ?? null) : null,
        JOB: labelOf(req.job?.labels, ctx.locale),
        SOURCE: a.source,
        STAGE: stages.get(a.stageCode) ?? a.stageCode,
        APPLICATION_STATUS: a.status,
        APPLIED_AT: day(a.appliedAt),
        HIRED_AT: day(a.hiredAt),
        REJECTED_AT: day(a.rejectedAt),
      };
    });
  }
}

function addDays(d: string, n: number) {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}
