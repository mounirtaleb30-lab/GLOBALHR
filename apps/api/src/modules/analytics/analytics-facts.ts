import {
  type AnalyticsIndicatorCode,
  HIGH_POTENTIAL_BOXES,
  nineBox,
  yearsBetween,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { PayrollFiguresService } from '../payroll/index.js';
import {
  type Attributes,
  type EmploymentFrame,
  type Fact,
  type Spec,
  addDays,
  attributesAt,
  birthDateAt,
  eventFact,
  fteAt,
  genderAt,
  lastDay,
  referenceDay,
  stockFacts,
  theoreticalDays,
} from './analytics-engine.js';

/** Sujet d'un détail qui n'est pas un emploi (demande, candidature, poste) */
export interface SubjectInfo {
  kind: 'REQUISITION' | 'APPLICATION' | 'POSITION' | 'SESSION';
  label: string;
  detail: string | null;
}

export interface FactSet {
  facts: Fact[];
  spec: Spec;
  subjects?: Map<string, SubjectInfo>;
}

export interface FactContext {
  tx: TenantTransaction;
  /** Tous les mois utiles (comparaison comprise), triés */
  months: string[];
  today: string;
  /** Emplois de la population de l'indicateur (dossiers accessibles avec sa permission) */
  frames: EmploymentFrame[];
  locale: 'fr' | 'en' | 'ar';
}

/** Absences comptées dans l'absentéisme : maladie et absences sans solde */
export const ABSENTEEISM_CATEGORIES = ['SICK', 'UNPAID'] as const;
const FALLBACK_SCHEDULE = [2, 2, 2, 2, 2, 0, 0];
const SUM: Spec = { combine: 'SUM', ratio: false, scale: 1 };
const SUM_RATIO: Spec = { combine: 'SUM', ratio: true, scale: 1 };
const END: Spec = { combine: 'END', ratio: false, scale: 1 };
const END_RATIO: Spec = { combine: 'END', ratio: true, scale: 1 };
const PCT: Spec = { combine: 'END', ratio: true, scale: 100 };
const day = (d: Date) => d.toISOString().slice(0, 10);
const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const labelOf = (labels: Prisma.JsonValue, locale: string) => {
  const l = (labels ?? {}) as Record<string, string>;
  return l[locale] ?? l['fr'] ?? Object.values(l)[0] ?? '';
};

/**
 * Faits des indicateurs (ADR-077) : lecture seule, sur la population fournie. Chaque domaine
 * lit SES données dans la fenêtre de mois demandée ; aucune donnée n'est copiée ni conservée.
 */
@Injectable()
export class AnalyticsFacts {
  constructor(private readonly payroll: PayrollFiguresService) {}

  // -------------------------------------------------------------------------
  // Emplois (cadre commun)
  // -------------------------------------------------------------------------
  async loadFrames(
    tx: TenantTransaction,
    employeeIds: ReadonlySet<string> | 'ALL',
    sensitive: ReadonlySet<string> | 'ALL',
    months: readonly string[],
    today: string,
  ): Promise<EmploymentFrame[]> {
    if (employeeIds !== 'ALL' && !employeeIds.size) return [];
    const start = toDate(`${months[0]}-01`);
    const end = toDate(referenceDay(months[months.length - 1]!, today));
    const rows = await tx.employment.findMany({
      where: {
        ...(employeeIds === 'ALL' ? {} : { employeeId: { in: [...employeeIds] } }),
        hireDate: { lte: end },
        OR: [{ terminationDate: null }, { terminationDate: { gt: start } }],
      },
      select: {
        id: true,
        employeeId: true,
        employeeNumber: true,
        companyId: true,
        hireDate: true,
        terminationDate: true,
        seniorityDate: true,
        company: { select: { countryCode: true } },
        assignments: {
          select: {
            validFrom: true,
            validTo: true,
            orgUnitId: true,
            establishmentId: true,
            jobId: true,
            fte: true,
          },
          orderBy: { validFrom: 'asc' },
        },
        contracts: {
          where: { status: 'ACTIVE' },
          select: { startDate: true, endDate: true, contractTypeId: true },
          orderBy: { startDate: 'asc' },
        },
        employee: {
          select: {
            personalInfo: {
              select: {
                firstName: true,
                lastName: true,
                preferredName: true,
                gender: true,
                birthDate: true,
                validFrom: true,
                validTo: true,
              },
              orderBy: { validFrom: 'asc' },
            },
          },
        },
      },
    });
    return rows.map((r) => {
      const info = r.employee.personalInfo;
      const current = info[info.length - 1];
      const readable = sensitive === 'ALL' || sensitive.has(r.employeeId);
      return {
        id: r.id,
        employeeId: r.employeeId,
        employeeNumber: r.employeeNumber,
        name: current
          ? `${current.preferredName ?? current.firstName} ${current.lastName}`.trim()
          : r.employeeNumber,
        companyId: r.companyId,
        countryCode: r.company.countryCode,
        hireDate: day(r.hireDate),
        terminationDate: r.terminationDate ? day(r.terminationDate) : null,
        seniorityDate: day(r.seniorityDate),
        assignments: r.assignments.map((a) => ({
          from: day(a.validFrom),
          to: a.validTo ? day(a.validTo) : null,
          orgUnitId: a.orgUnitId,
          establishmentId: a.establishmentId,
          jobId: a.jobId,
          fte: Number(a.fte),
        })),
        contracts: r.contracts.map((c) => ({
          from: day(c.startDate),
          to: c.endDate ? day(c.endDate) : null,
          contractTypeId: c.contractTypeId,
        })),
        personal: readable
          ? info.map((p) => ({
              from: day(p.validFrom),
              to: p.validTo ? day(p.validTo) : null,
              gender: p.gender,
              birthDate: p.birthDate ? day(p.birthDate) : null,
            }))
          : null,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Faits par indicateur
  // -------------------------------------------------------------------------
  async facts(code: AnalyticsIndicatorCode, ctx: FactContext): Promise<FactSet> {
    const { frames, months, today } = ctx;
    const first = `${months[0]}-01`;
    const last = referenceDay(months[months.length - 1]!, today);
    const inWindow = (d: string | null): d is string => !!d && d >= first && d <= last;
    const headcount = () => stockFacts(frames, months, today, () => ({ v: 0, d: 1 }));
    const byId = new Map(frames.map((e) => [e.id, e]));
    const ids = [...byId.keys()];
    const span = { gte: toDate(first), lt: toDate(addDays(last, 1)) };
    switch (code) {
      // ---- Effectifs ------------------------------------------------------------------------
      case 'HEADCOUNT':
        return { facts: stockFacts(frames, months, today, () => ({ v: 1, d: 0 })), spec: END };
      case 'FTE':
        return {
          facts: stockFacts(frames, months, today, (e, d) => ({ v: fteAt(e, d), d: 0 })),
          spec: END,
        };
      case 'AVERAGE_AGE':
        return {
          facts: stockFacts(frames, months, today, (e, d) => {
            const birth = birthDateAt(e, d);
            return birth ? { v: yearsBetween(birth, d), d: 1 } : null;
          }),
          spec: END_RATIO,
        };
      case 'WOMEN_SHARE':
        return {
          facts: stockFacts(frames, months, today, (e, d) => {
            const g = genderAt(e, d);
            return g && g !== 'UNDISCLOSED' ? { v: g === 'FEMALE' ? 1 : 0, d: 1 } : null;
          }),
          spec: PCT,
        };
      case 'AVERAGE_SENIORITY':
        return {
          facts: stockFacts(frames, months, today, (e, d) => ({
            v: Math.max(0, yearsBetween(e.seniorityDate, d)),
            d: 1,
          })),
          spec: END_RATIO,
        };
      case 'MANAGEMENT_RATE':
      case 'SPAN_OF_CONTROL': {
        const reportsAt = await this.reports(ctx.tx, first, last);
        return code === 'MANAGEMENT_RATE'
          ? {
              facts: stockFacts(frames, months, today, (e, d) => ({
                v: reportsAt(e.id, d) > 0 ? 1 : 0,
                d: 1,
              })),
              spec: PCT,
            }
          : {
              facts: stockFacts(frames, months, today, (e, d) => {
                const n = reportsAt(e.id, d);
                return n > 0 ? { v: n, d: 1 } : null;
              }),
              spec: END_RATIO,
            };
      }
      case 'PART_TIME_SHARE':
        return {
          facts: stockFacts(frames, months, today, (e, d) => ({
            v: fteAt(e, d) < 1 ? 1 : 0,
            d: 1,
          })),
          spec: PCT,
        };
      case 'FIXED_TERM_SHARE': {
        const fixed = new Set(
          (
            await ctx.tx.contractType.findMany({
              where: { isFixedTerm: true },
              select: { id: true },
            })
          ).map((t) => t.id),
        );
        return {
          facts: stockFacts(frames, months, today, (e, d) => {
            const contract = attributesAt(e, d).CONTRACT_TYPE;
            return contract ? { v: fixed.has(contract) ? 1 : 0, d: 1 } : null;
          }),
          spec: PCT,
        };
      }
      // ---- Mouvements -----------------------------------------------------------------------
      case 'HIRES':
        return {
          facts: frames.filter((e) => inWindow(e.hireDate)).map((e) => eventFact(e, e.hireDate, 1)),
          spec: SUM,
        };
      case 'EXITS':
      case 'TURNOVER_RATE':
      case 'EARLY_EXIT_RATE':
      case 'NET_CHANGE': {
        const reasons = await this.terminationReasons(ctx.tx, ids);
        const exits = frames
          .map((e) => [e, lastDay(e)] as const)
          .filter(([, d]) => inWindow(d))
          .map(([e, d]) =>
            eventFact(e, d!, 1, 0, null, { TERMINATION_REASON: reasons.get(e.id) ?? null }),
          );
        if (code === 'EXITS') return { facts: exits, spec: SUM };
        if (code === 'TURNOVER_RATE')
          return {
            facts: [...exits, ...headcount()],
            spec: { combine: 'AVG_DEN', ratio: true, scale: 100 },
          };
        if (code === 'EARLY_EXIT_RATE')
          return {
            facts: exits.map((f) => {
              const e = byId.get(f.key)!;
              return { ...f, v: yearsBetween(e.hireDate, lastDay(e)!) < 1 ? 1 : 0, d: 1 };
            }),
            spec: { ...SUM_RATIO, scale: 100 },
          };
        const hires = frames
          .filter((e) => inWindow(e.hireDate))
          .map((e) => eventFact(e, e.hireDate, 1));
        return { facts: [...hires, ...exits.map((f) => ({ ...f, v: -1 }))], spec: SUM };
      }
      case 'INTERNAL_MOBILITY': {
        const movements = await ctx.tx.employeeMovement.findMany({
          where: {
            employmentId: { in: ids },
            status: 'APPLIED',
            effectiveDate: { gte: toDate(first), lte: toDate(last) },
          },
          select: { employmentId: true, kind: true, effectiveDate: true },
        });
        return {
          facts: movements.map((m) => {
            const e = byId.get(m.employmentId)!;
            return eventFact(
              e,
              clampDay(e, day(m.effectiveDate)),
              m.kind === 'TRANSFER' || m.kind === 'PROMOTION' ? 1 : 0,
              0,
              null,
              { MOVEMENT_KIND: m.kind },
            );
          }),
          spec: SUM,
        };
      }
      // ---- Absences -------------------------------------------------------------------------
      case 'LEAVE_DAYS':
      case 'ABSENCE_DAYS':
      case 'ABSENTEEISM_RATE':
      case 'ABSENCE_FREQUENCY':
        return this.absences(code, ctx, first, last);
      case 'SICK_LEAVES':
      case 'AVERAGE_SICK_DURATION': {
        const requests = await ctx.tx.leaveRequest.findMany({
          where: {
            employmentId: { in: ids },
            status: 'APPROVED',
            leaveType: { category: 'SICK' },
            startDate: { gte: toDate(first), lte: toDate(last) },
          },
          select: { employmentId: true, startDate: true, quantity: true, leaveTypeId: true },
        });
        return {
          facts: requests.map((r) => {
            const e = byId.get(r.employmentId)!;
            return eventFact(
              e,
              clampDay(e, day(r.startDate)),
              code === 'SICK_LEAVES' ? 1 : Number(r.quantity),
              code === 'SICK_LEAVES' ? 0 : 1,
              null,
              { LEAVE_TYPE: r.leaveTypeId },
            );
          }),
          spec: code === 'SICK_LEAVES' ? SUM : SUM_RATIO,
        };
      }
      // ---- Paie -----------------------------------------------------------------------------
      case 'GROSS_PAYROLL':
      case 'EMPLOYER_COST':
      case 'AVERAGE_GROSS':
      case 'AVERAGE_NET':
      case 'EMPLOYER_CHARGE_RATE':
        return this.payrollFacts(code, ctx);
      // ---- Temps ----------------------------------------------------------------------------
      case 'OVERTIME_HOURS':
      case 'OVERTIME_PER_EMPLOYEE': {
        const weeks = await ctx.tx.overtimeWeek.findMany({
          where: {
            employmentId: { in: ids },
            status: 'APPROVED',
            period: { gte: months[0], lte: months[months.length - 1] },
          },
          select: {
            employmentId: true,
            period: true,
            approvedDay: true,
            approvedNight: true,
            approvedRestDay: true,
            approvedRestNight: true,
          },
        });
        return {
          facts: weeks.map((w) => {
            const minutes =
              (w.approvedDay ?? 0) +
              (w.approvedNight ?? 0) +
              (w.approvedRestDay ?? 0) +
              (w.approvedRestNight ?? 0);
            const e = byId.get(w.employmentId)!;
            return eventFact(e, clampDay(e, referenceDay(w.period, today)), minutes / 60);
          }),
          spec:
            code === 'OVERTIME_HOURS' ? SUM : { combine: 'PER_SUBJECT', ratio: false, scale: 1 },
        };
      }
      case 'WORKED_HOURS':
      case 'ANOMALY_DAYS':
      case 'ANOMALY_RATE': {
        const days = await ctx.tx.timeDay.findMany({
          where: {
            employmentId: { in: ids },
            date: { gte: toDate(first), lte: toDate(last) },
            ...(code === 'ANOMALY_DAYS' ? { status: { in: ['ANOMALY', 'RESOLVED'] } } : {}),
            ...(code === 'ANOMALY_RATE' ? { status: { not: 'REST' } } : {}),
          },
          select: { employmentId: true, date: true, workedMinutes: true, anomalies: true },
        });
        return {
          facts: days.map((d) => {
            const anomalies = (d.anomalies ?? []) as { code?: string }[];
            const type = anomalies[0]?.code ?? null;
            const e = byId.get(d.employmentId)!;
            if (code === 'WORKED_HOURS') return eventFact(e, day(d.date), d.workedMinutes / 60);
            if (code === 'ANOMALY_RATE')
              return eventFact(e, day(d.date), anomalies.length ? 1 : 0, 1);
            return eventFact(e, day(d.date), 1, 0, null, { ANOMALY_TYPE: type });
          }),
          spec: code === 'ANOMALY_RATE' ? { ...SUM_RATIO, scale: 100 } : SUM,
        };
      }
      // ---- Formation ------------------------------------------------------------------------
      case 'TRAINING_HOURS':
      case 'TRAINED_SHARE':
      case 'HOURS_PER_TRAINEE':
      case 'ATTENDANCE_RATE':
      case 'PASS_RATE': {
        const participants = await ctx.tx.trainingParticipant.findMany({
          where: {
            employmentId: { in: ids },
            ...(code === 'ATTENDANCE_RATE'
              ? { status: { in: ['ATTENDED', 'ABSENT'] } }
              : code === 'PASS_RATE'
                ? { result: { not: null } }
                : { status: 'ATTENDED' }),
            session: {
              status: { not: 'CANCELLED' },
              endDate: { gte: toDate(first), lte: toDate(last) },
            },
          },
          select: {
            employmentId: true,
            status: true,
            result: true,
            hoursAttended: true,
            session: {
              select: { endDate: true, hours: true, course: { select: { domainId: true } } },
            },
          },
        });
        const facts = participants.map((p) => {
          const e = byId.get(p.employmentId)!;
          const extra = { TRAINING_DOMAIN: p.session.course.domainId };
          const at = day(p.session.endDate);
          if (code === 'ATTENDANCE_RATE')
            return eventFact(e, at, p.status === 'ATTENDED' ? 1 : 0, 1, null, extra);
          if (code === 'PASS_RATE')
            return eventFact(e, at, p.result === 'PASSED' ? 1 : 0, 1, null, extra);
          return eventFact(e, at, Number(p.hoursAttended ?? p.session.hours), 0, null, extra);
        });
        if (code === 'TRAINED_SHARE')
          return {
            facts: [...facts, ...headcount()],
            spec: { combine: 'DISTINCT_END', ratio: true, scale: 100 },
          };
        if (code === 'HOURS_PER_TRAINEE')
          return { facts, spec: { combine: 'PER_SUBJECT', ratio: false, scale: 1 } };
        return {
          facts,
          spec: code === 'TRAINING_HOURS' ? SUM : { ...SUM_RATIO, scale: 100 },
        };
      }
      case 'SESSIONS_HELD':
      case 'TRAINING_COST': {
        const sessions = await ctx.tx.trainingSession.findMany({
          where: {
            status: code === 'SESSIONS_HELD' ? 'COMPLETED' : { not: 'CANCELLED' },
            endDate: { gte: toDate(first), lte: toDate(last) },
          },
          select: {
            id: true,
            reference: true,
            endDate: true,
            cost: true,
            currencyCode: true,
            companyId: true,
            company: { select: { countryCode: true } },
            course: { select: { title: true, domainId: true } },
          },
        });
        const subjects = new Map<string, SubjectInfo>();
        const facts = sessions.map((s) => {
          subjects.set(s.id, {
            kind: 'SESSION',
            label: `${s.reference} — ${s.course.title}`,
            detail: day(s.endDate),
          });
          return {
            key: s.id,
            month: day(s.endDate).slice(0, 7),
            attrs: {
              ...orgAttrs(s.companyId, s.company.countryCode, null, null),
              TRAINING_DOMAIN: s.course.domainId,
            },
            v: code === 'SESSIONS_HELD' ? 1 : Number(s.cost),
            d: 0,
            currency: code === 'TRAINING_COST' ? s.currencyCode : null,
          };
        });
        return { facts, spec: SUM, subjects };
      }
      // ---- Recrutement ----------------------------------------------------------------------
      case 'REQUISITIONS_OPENED':
      case 'APPLICATIONS':
      case 'RECRUITMENT_HIRES':
      case 'TIME_TO_HIRE':
      case 'CONVERSION_RATE':
      case 'APPLICATIONS_PER_REQUISITION':
        return this.recruitment(code, ctx, first, last);
      case 'OFFER_ACCEPTANCE_RATE': {
        const offers = await ctx.tx.jobOffer.findMany({
          where: { status: { in: ['ACCEPTED', 'DECLINED'] }, respondedAt: span },
          select: {
            id: true,
            status: true,
            respondedAt: true,
            application: {
              select: {
                opening: {
                  select: {
                    reference: true,
                    title: true,
                    requisition: {
                      select: {
                        companyId: true,
                        orgUnitId: true,
                        jobId: true,
                        company: { select: { countryCode: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        });
        const subjects = new Map<string, SubjectInfo>();
        const facts = offers.map((o) => {
          const op = o.application.opening;
          const req = op.requisition;
          subjects.set(o.id, {
            kind: 'APPLICATION',
            label: `${op.reference} — ${op.title}`,
            detail: day(o.respondedAt!),
          });
          return {
            key: o.id,
            month: day(o.respondedAt!).slice(0, 7),
            attrs: orgAttrs(req.companyId, req.company.countryCode, req.orgUnitId, req.jobId),
            v: o.status === 'ACCEPTED' ? 1 : 0,
            d: 1,
          };
        });
        return { facts, spec: { ...SUM_RATIO, scale: 100 }, subjects };
      }
      // ---- Entretiens -----------------------------------------------------------------------
      case 'REVIEW_COMPLETION_RATE': {
        const reviews = await ctx.tx.review.findMany({
          where: {
            employmentId: { in: ids },
            status: { not: 'CANCELLED' },
            campaign: {
              status: { not: 'DRAFT' },
              dueDate: { gte: toDate(first), lte: toDate(last) },
            },
          },
          select: { employmentId: true, status: true, campaign: { select: { dueDate: true } } },
        });
        return {
          facts: reviews.map((r) => {
            const e = byId.get(r.employmentId)!;
            return eventFact(
              e,
              clampDay(e, day(r.campaign.dueDate)),
              r.status === 'COMPLETED' ? 1 : 0,
              1,
            );
          }),
          spec: { ...SUM_RATIO, scale: 100 },
        };
      }
      case 'AVERAGE_RATING':
      case 'REVIEWS_COMPLETED': {
        const reviews = await ctx.tx.review.findMany({
          where: {
            employmentId: { in: ids },
            status: 'COMPLETED',
            ...(code === 'AVERAGE_RATING' ? { overallRating: { not: null } } : {}),
            completedAt: span,
          },
          select: { employmentId: true, overallRating: true, completedAt: true },
        });
        return {
          facts: reviews.map((r) => {
            const e = byId.get(r.employmentId)!;
            const at = clampDay(e, day(r.completedAt!));
            return code === 'AVERAGE_RATING'
              ? eventFact(e, at, r.overallRating!, 1)
              : eventFact(e, at, 1, 0, null, {
                  RATING: r.overallRating === null ? null : String(r.overallRating),
                });
          }),
          spec: code === 'AVERAGE_RATING' ? SUM_RATIO : SUM,
        };
      }
      case 'REVIEWS_IN_PROGRESS': {
        const reviews = await ctx.tx.review.findMany({
          where: {
            employmentId: { in: ids },
            status: { notIn: ['COMPLETED', 'CANCELLED'] },
            campaign: { status: { notIn: ['DRAFT', 'CLOSED'] } },
          },
          select: { employmentId: true, status: true },
        });
        const month = today.slice(0, 7);
        return {
          facts: reviews.map((r) => {
            const e = byId.get(r.employmentId)!;
            return {
              ...eventFact(e, clampDay(e, today), 1, 0, null, { REVIEW_STATUS: r.status }),
              month,
            };
          }),
          spec: SUM,
        };
      }
      case 'DEVELOPMENT_ACTIONS': {
        const actions = await ctx.tx.developmentAction.findMany({
          where: { employmentId: { in: ids }, createdAt: span },
          select: { employmentId: true, createdAt: true },
        });
        return {
          facts: actions.map((a) => {
            const e = byId.get(a.employmentId)!;
            return eventFact(e, clampDay(e, day(a.createdAt)), 1);
          }),
          spec: SUM,
        };
      }
      // ---- Talents --------------------------------------------------------------------------
      case 'ASSESSED_TALENTS':
      case 'HIGH_POTENTIAL_SHARE':
      case 'FLIGHT_RISK_SHARE': {
        const assessments = await ctx.tx.talentAssessment.findMany({
          where: {
            employmentId: { in: ids },
            status: 'CALIBRATED',
            finalPerformance: { not: null },
            finalPotential: { not: null },
            calibratedAt: span,
          },
          select: {
            employmentId: true,
            finalPerformance: true,
            finalPotential: true,
            flightRisk: true,
            calibratedAt: true,
          },
        });
        const facts = assessments.flatMap((a) => {
          const e = byId.get(a.employmentId)!;
          const at = clampDay(e, day(a.calibratedAt!));
          const box = nineBox(a.finalPerformance!, a.finalPotential!);
          if (code === 'HIGH_POTENTIAL_SHARE')
            return [eventFact(e, at, HIGH_POTENTIAL_BOXES.includes(box) ? 1 : 0, 1)];
          if (code === 'FLIGHT_RISK_SHARE')
            return a.flightRisk ? [eventFact(e, at, a.flightRisk === 'HIGH' ? 1 : 0, 1)] : [];
          return [
            eventFact(e, at, 1, 0, null, { NINE_BOX: String(box), FLIGHT_RISK: a.flightRisk }),
          ];
        });
        return {
          facts,
          spec: code === 'ASSESSED_TALENTS' ? SUM : { ...SUM_RATIO, scale: 100 },
        };
      }
      case 'MOBILITY_WISHES': {
        const wishes = await ctx.tx.mobilityWish.findMany({
          where: { employmentId: { in: ids }, status: 'ACTIVE', createdAt: span },
          select: { employmentId: true, createdAt: true },
        });
        return {
          facts: wishes.map((w) => {
            const e = byId.get(w.employmentId)!;
            return eventFact(e, clampDay(e, day(w.createdAt)), 1);
          }),
          spec: SUM,
        };
      }
      case 'KEY_POSITIONS':
      case 'KEY_POSITION_COVERAGE':
      case 'SUCCESSORS_PER_KEY_POSITION': {
        const positions = await ctx.tx.position.findMany({
          where: { isKey: true, status: 'ACTIVE' },
          select: {
            id: true,
            code: true,
            labels: true,
            companyId: true,
            orgUnitId: true,
            jobId: true,
            company: { select: { countryCode: true, tradeName: true, legalName: true } },
            successors: { select: { readiness: true } },
          },
        });
        // État actuel : un seul « mois », celui d'aujourd'hui
        const month = today.slice(0, 7);
        const subjects = new Map<string, SubjectInfo>();
        const facts = positions.map((p) => {
          const ready = (r: string) => p.successors.some((s) => s.readiness === r);
          const best = ready('NOW')
            ? 'NOW'
            : ready('ONE_TWO_YEARS')
              ? 'ONE_TWO_YEARS'
              : ready('THREE_FIVE_YEARS')
                ? 'THREE_FIVE_YEARS'
                : 'NONE';
          subjects.set(p.id, {
            kind: 'POSITION',
            label: `${p.code} — ${labelOf(p.labels, ctx.locale)}`,
            detail: p.company.tradeName ?? p.company.legalName,
          });
          const attrs = {
            ...orgAttrs(p.companyId, p.company.countryCode, p.orgUnitId, p.jobId),
            READINESS: best,
          };
          if (code === 'KEY_POSITIONS') return { key: p.id, month, attrs, v: 1, d: 0 };
          if (code === 'SUCCESSORS_PER_KEY_POSITION')
            return { key: p.id, month, attrs, v: p.successors.length, d: 1 };
          return {
            key: p.id,
            month,
            attrs,
            v: best === 'NOW' || best === 'ONE_TWO_YEARS' ? 1 : 0,
            d: 1,
          };
        });
        return {
          facts,
          spec:
            code === 'KEY_POSITIONS'
              ? SUM
              : code === 'KEY_POSITION_COVERAGE'
                ? { ...SUM_RATIO, scale: 100 }
                : SUM_RATIO,
          subjects,
        };
      }
    }
  }

  /**
   * Nombre de collaborateurs rattachés à un manager à une date (tout le client : être manager
   * n'est pas une donnée sensible, et l'équipe peut déborder du périmètre de l'utilisateur)
   */
  private async reports(
    tx: TenantTransaction,
    first: string,
    last: string,
  ): Promise<(managerEmploymentId: string, day: string) => number> {
    const slices = await tx.employeeAssignment.findMany({
      where: {
        managerEmploymentId: { not: null },
        validFrom: { lte: toDate(last) },
        OR: [{ validTo: null }, { validTo: { gt: toDate(first) } }],
      },
      select: {
        managerEmploymentId: true,
        validFrom: true,
        validTo: true,
        employment: { select: { hireDate: true, terminationDate: true } },
      },
    });
    const byManager = new Map<string, typeof slices>();
    for (const s of slices) {
      const list = byManager.get(s.managerEmploymentId!) ?? [];
      list.push(s);
      byManager.set(s.managerEmploymentId!, list);
    }
    return (managerId, at) =>
      (byManager.get(managerId) ?? []).filter(
        (s) =>
          day(s.validFrom) <= at &&
          (!s.validTo || day(s.validTo) > at) &&
          day(s.employment.hireDate) <= at &&
          (!s.employment.terminationDate || day(s.employment.terminationDate) > at),
      ).length;
  }

  /** Motif du départ de chaque emploi (départs non annulés) */
  private async terminationReasons(
    tx: TenantTransaction,
    employmentIds: string[],
  ): Promise<Map<string, string>> {
    if (!employmentIds.length) return new Map();
    const rows = await tx.employeeTermination.findMany({
      where: { employmentId: { in: employmentIds }, status: { not: 'CANCELLED' } },
      select: { employmentId: true, reasonId: true },
    });
    return new Map(rows.map((r) => [r.employmentId, r.reasonId]));
  }

  private async absences(
    code: 'LEAVE_DAYS' | 'ABSENCE_DAYS' | 'ABSENTEEISM_RATE' | 'ABSENCE_FREQUENCY',
    ctx: FactContext,
    first: string,
    last: string,
  ): Promise<FactSet> {
    const { frames, months, today } = ctx;
    const byId = new Map(frames.map((e) => [e.id, e]));
    const rows = await ctx.tx.leaveRequestDay.findMany({
      where: {
        date: { gte: toDate(first), lte: toDate(last) },
        request: {
          status: 'APPROVED',
          employmentId: { in: [...byId.keys()] },
          ...(code === 'LEAVE_DAYS'
            ? {}
            : { leaveType: { category: { in: [...ABSENTEEISM_CATEGORIES] } } }),
        },
      },
      select: {
        date: true,
        quantity: true,
        request: { select: { employmentId: true, leaveTypeId: true } },
      },
    });
    // Un fait par emploi, mois et type d'absence (attributs à la date de référence du mois)
    const perMonth = new Map<string, number>();
    for (const r of rows) {
      const k = `${r.request.employmentId}|${day(r.date).slice(0, 7)}|${r.request.leaveTypeId}`;
      perMonth.set(k, (perMonth.get(k) ?? 0) + Number(r.quantity));
    }
    const facts: Fact[] = [];
    const absentByMonth = new Map<string, number>();
    for (const [k, v] of perMonth) {
      const [id, month, type] = k.split('|') as [string, string, string];
      const e = byId.get(id)!;
      facts.push(
        eventFact(e, clampDay(e, referenceDay(month, today)), v, 0, null, { LEAVE_TYPE: type }),
      );
      absentByMonth.set(`${id}|${month}`, (absentByMonth.get(`${id}|${month}`) ?? 0) + v);
    }
    if (code === 'LEAVE_DAYS' || code === 'ABSENCE_DAYS') return { facts, spec: SUM };
    if (code === 'ABSENCE_FREQUENCY')
      return {
        facts: [...facts, ...stockFacts(frames, months, today, () => ({ v: 0, d: 1 }))],
        spec: { combine: 'DISTINCT_END', ratio: true, scale: 100 },
      };
    const scheduleOf = await this.schedules(ctx.tx);
    const rate: Fact[] = [];
    for (const e of frames)
      for (const month of months) {
        const theoretical = theoreticalDays(e, month, today, scheduleOf);
        const absent = absentByMonth.get(`${e.id}|${month}`) ?? 0;
        if (!theoretical && !absent) continue;
        rate.push(eventFact(e, clampDay(e, referenceDay(month, today)), absent, theoretical));
      }
    return { facts: rate, spec: { ...SUM_RATIO, scale: 100 } };
  }

  /** Horaire de travail par établissement (à défaut : horaire par défaut, puis lundi-vendredi) */
  private async schedules(tx: TenantTransaction) {
    const [establishments, fallback] = await Promise.all([
      tx.establishment.findMany({
        select: { id: true, workSchedule: { select: { dayHalves: true, isActive: true } } },
      }),
      tx.workSchedule.findFirst({ where: { isDefault: true }, select: { dayHalves: true } }),
    ]);
    const base = fallback?.dayHalves ?? FALLBACK_SCHEDULE;
    const map = new Map(
      establishments.map((e) => [e.id, e.workSchedule?.isActive ? e.workSchedule.dayHalves : base]),
    );
    return (id: string | null) => (id ? (map.get(id) ?? base) : base);
  }

  private async payrollFacts(
    code:
      'GROSS_PAYROLL' | 'EMPLOYER_COST' | 'AVERAGE_GROSS' | 'AVERAGE_NET' | 'EMPLOYER_CHARGE_RATE',
    ctx: FactContext,
  ): Promise<FactSet> {
    const byId = new Map(ctx.frames.map((e) => [e.id, e]));
    const figures = await this.payroll.monthlyTotals(
      ctx.tx,
      [...byId.keys()],
      ctx.months[0]!,
      ctx.months[ctx.months.length - 1]!,
    );
    const facts = figures.map((f) => {
      const e = byId.get(f.employmentId)!;
      const at = clampDay(e, referenceDay(f.period, ctx.today));
      const [v, d] =
        code === 'EMPLOYER_COST'
          ? [Number(f.employerCost), 0]
          : code === 'AVERAGE_GROSS'
            ? [Number(f.gross), 1]
            : code === 'AVERAGE_NET'
              ? [Number(f.net), 1]
              : code === 'EMPLOYER_CHARGE_RATE'
                ? [Number(f.employerContributions), Number(f.gross)]
                : [Number(f.gross), 0];
      return { ...eventFact(e, at, v, d, f.currency), month: f.period };
    });
    return {
      facts,
      spec:
        code === 'EMPLOYER_CHARGE_RATE'
          ? { ...SUM_RATIO, scale: 100 }
          : code === 'AVERAGE_GROSS' || code === 'AVERAGE_NET'
            ? SUM_RATIO
            : SUM,
    };
  }

  private async recruitment(
    code:
      | 'REQUISITIONS_OPENED'
      | 'APPLICATIONS'
      | 'RECRUITMENT_HIRES'
      | 'TIME_TO_HIRE'
      | 'CONVERSION_RATE'
      | 'APPLICATIONS_PER_REQUISITION',
    ctx: FactContext,
    first: string,
    last: string,
  ): Promise<FactSet> {
    const range = { gte: toDate(first), lt: toDate(addDays(last, 1)) };
    const subjects = new Map<string, SubjectInfo>();
    const requisitions = async (weight: 'v' | 'd') => {
      const rows = await ctx.tx.jobRequisition.findMany({
        where: { status: { in: ['APPROVED', 'FILLED'] }, decidedAt: range },
        select: {
          id: true,
          reference: true,
          title: true,
          companyId: true,
          orgUnitId: true,
          jobId: true,
          decidedAt: true,
          company: { select: { countryCode: true } },
        },
      });
      return rows.map((r): Fact => {
        subjects.set(r.id, {
          kind: 'REQUISITION',
          label: `${r.reference} — ${r.title}`,
          detail: day(r.decidedAt!),
        });
        return {
          key: r.id,
          month: day(r.decidedAt!).slice(0, 7),
          attrs: orgAttrs(r.companyId, r.company.countryCode, r.orgUnitId, r.jobId),
          v: weight === 'v' ? 1 : 0,
          d: weight === 'd' ? 1 : 0,
        };
      });
    };
    const applications = async (field: 'appliedAt' | 'hiredAt') => {
      const rows = await ctx.tx.jobApplication.findMany({
        where: { [field]: range, ...(field === 'hiredAt' ? { status: 'HIRED' } : {}) },
        select: {
          id: true,
          appliedAt: true,
          hiredAt: true,
          source: true,
          furthestStage: true,
          opening: {
            select: {
              reference: true,
              title: true,
              createdAt: true,
              requisition: {
                select: {
                  companyId: true,
                  orgUnitId: true,
                  jobId: true,
                  decidedAt: true,
                  company: { select: { countryCode: true } },
                },
              },
            },
          },
        },
      });
      return rows.map((a) => {
        const req = a.opening.requisition;
        const at = field === 'appliedAt' ? a.appliedAt : a.hiredAt!;
        subjects.set(a.id, {
          kind: 'APPLICATION',
          label: `${a.opening.reference} — ${a.opening.title}`,
          detail: day(at),
        });
        const opened = req.decidedAt ?? a.opening.createdAt;
        return {
          key: a.id,
          month: day(at).slice(0, 7),
          attrs: {
            ...orgAttrs(req.companyId, req.company.countryCode, req.orgUnitId, req.jobId),
            CANDIDATE_SOURCE: a.source,
            PIPELINE_STAGE: a.furthestStage,
          },
          delay: Math.max(0, Math.round((at.getTime() - opened.getTime()) / 86_400_000)),
        };
      });
    };
    switch (code) {
      case 'REQUISITIONS_OPENED':
        return { facts: await requisitions('v'), spec: SUM, subjects };
      case 'APPLICATIONS':
      case 'RECRUITMENT_HIRES':
        return {
          facts: (await applications(code === 'APPLICATIONS' ? 'appliedAt' : 'hiredAt')).map(
            ({ delay: _delay, ...f }) => ({ ...f, v: 1, d: 0 }),
          ),
          spec: SUM,
          subjects,
        };
      case 'TIME_TO_HIRE':
        return {
          facts: (await applications('hiredAt')).map(({ delay, ...f }) => ({
            ...f,
            v: delay,
            d: 1,
          })),
          spec: SUM_RATIO,
          subjects,
        };
      case 'CONVERSION_RATE': {
        const received = (await applications('appliedAt')).map(({ delay: _d, ...f }) => ({
          ...f,
          v: 0,
          d: 1,
        }));
        const hired = (await applications('hiredAt')).map(({ delay: _d, ...f }) => ({
          ...f,
          v: 1,
          d: 0,
        }));
        return { facts: [...received, ...hired], spec: { ...SUM_RATIO, scale: 100 }, subjects };
      }
      case 'APPLICATIONS_PER_REQUISITION': {
        const received = (await applications('appliedAt')).map(({ delay: _d, ...f }) => ({
          ...f,
          v: 1,
          d: 0,
        }));
        return { facts: [...received, ...(await requisitions('d'))], spec: SUM_RATIO, subjects };
      }
    }
  }
}

/** Date bornée à la présence de l'emploi (attributs lisibles même après la sortie) */
function clampDay(e: EmploymentFrame, d: string): string {
  const out = lastDay(e);
  if (out && d > out) return out;
  return d < e.hireDate ? e.hireDate : d;
}

function orgAttrs(
  companyId: string,
  countryCode: string,
  orgUnitId: string | null,
  jobId: string | null,
): Partial<Attributes> {
  return { COMPANY: companyId, COUNTRY: countryCode, ORG_UNIT: orgUnitId, JOB: jobId };
}
