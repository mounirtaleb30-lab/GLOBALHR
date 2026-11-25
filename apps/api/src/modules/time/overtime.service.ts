import {
  DEFAULT_OVERTIME_CATEGORIES,
  type MyOvertime,
  OVERTIME_CATEGORIES,
  type OvertimeAlert,
  type OvertimeCategory,
  type OvertimeCategorySettings,
  type OvertimeCounter,
  type OvertimeDashboard,
  type OvertimeMinutes,
  type OvertimeRequest,
  type OvertimeSettings,
  type OvertimeWeek,
  type PunchDirection,
  capLevel,
  computeOvertimeWeek,
  type decideOvertimeRequestSchema,
  type decideOvertimeWeekSchema,
  fromMinutes,
  overtimePeriodOf,
  type overtimeRequestInputSchema,
  overtimeTotal,
  type overtimeWeeksQuerySchema,
  restCreditMinutes,
  restHalfDays,
  toMinutes,
  type updateOvertimeSettingsSchema,
  weekStartOf,
  weightedHours,
  zeroOvertime,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { accessHolders, accessibleAmong, employeeWhere } from '../employee/index.js';
import { NotificationsService } from '../notifications/index.js';
import { managersOfEmployment, primaryEmploymentOfUser } from '../workflow/index.js';
import {
  type EmploymentRow,
  addDays,
  employedOn,
  employmentSelect,
  isoDay,
  labelsOf,
  loadEmployment,
  timeViolation,
  timezoneOf,
  toDay,
  toPerson,
  todayIn,
} from './time-common.js';
import { TimePlanningService } from './time-planning.service.js';

const READ = 'time.overtime:read' as const;
const MANAGE = 'time.overtime:manage' as const;
type WeekRow = Prisma.OvertimeWeekGetPayload<object>;
type RequestRow = Prisma.OvertimeRequestGetPayload<object>;
type SettingsRow = Prisma.OvertimeSettingsGetPayload<{
  include: { restLeaveType: { select: { id: true; code: true; labels: true } } };
}>;

/** Paramètres effectifs (valeurs par défaut tant que le client n'a rien enregistré) */
interface Effective {
  row: SettingsRow | null;
  threshold: number;
  night: { start: number; end: number };
  categories: OvertimeCategorySettings;
  rates: Record<OvertimeCategory, number>;
  autoApproveAuthorized: boolean;
  defaultCompensation: 'PAY' | 'REST';
  restLeaveTypeId: string | null;
  restMinutesPerDay: number;
  restWithPremium: boolean;
  annualCapMinutes: number | null;
  capAlertPercent: number;
  controls: {
    maxDailyMinutes: number | null;
    maxWeeklyMinutes: number | null;
    minRestMinutes: number | null;
  };
}

const hm = (minutes: number) =>
  `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
const detectedOf = (w: WeekRow): OvertimeMinutes => ({
  DAY: w.dayMinutes,
  NIGHT: w.nightMinutes,
  REST_DAY: w.restDayMinutes,
  REST_NIGHT: w.restNightMinutes,
});
const approvedOf = (w: WeekRow): OvertimeMinutes | null =>
  w.status === 'APPROVED'
    ? {
        DAY: w.approvedDay ?? 0,
        NIGHT: w.approvedNight ?? 0,
        REST_DAY: w.approvedRestDay ?? 0,
        REST_NIGHT: w.approvedRestNight ?? 0,
      }
    : null;
const DECISION_LABELS = {
  APPROVE: { fr: 'validées', en: 'approved', ar: 'معتمدة' },
  REJECT: { fr: 'refusées', en: 'rejected', ar: 'مرفوضة' },
} as const;
const COMPENSATION_LABELS = {
  PAY: { fr: 'payées', en: 'paid', ar: 'مؤداة' },
  REST: { fr: 'en repos compensateur', en: 'as time off', ar: 'كراحة تعويضية' },
} as const;

/** Plages travaillées d'une journée à partir des pointages valides (même appariement que les journées) */
export function punchIntervals(
  punches: readonly { minutes: number; direction: PunchDirection }[],
): [number, number][] {
  const pairs: [number, number][] = [];
  let open: number | null = null;
  for (const p of punches) {
    const inward = p.direction === 'IN' || (p.direction === 'UNKNOWN' && open === null);
    if (inward) open = p.minutes;
    else if (open !== null) {
      if (p.minutes > open) pairs.push([open, p.minutes]);
      open = null;
    }
  }
  return pairs;
}

/**
 * Heures supplémentaires (ADR-074) : détection à la semaine (recalculée avec les journées de
 * présence), demandes préalables, validation par le manager — jamais sur soi — avec ajustement
 * à la baisse, compensation en paie (variables de la période, envoyées par la paie) ou en repos
 * (crédit d'un compteur de congés), contingent annuel et alertes, compteurs.
 */
@Injectable()
export class OvertimeService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly planning: TimePlanningService,
    private readonly notifications: NotificationsService,
    private readonly capabilities: CapabilityService,
  ) {}

  // ---- Paramètres -------------------------------------------------------------------------
  private async effective(tx: TenantTransaction): Promise<Effective> {
    const tenantId = RequestContext.get()!.tenantId!;
    const row = await tx.overtimeSettings.findUnique({
      where: { tenantId },
      include: { restLeaveType: { select: { id: true, code: true, labels: true } } },
    });
    const categories = (row?.categories as OvertimeCategorySettings | undefined) ?? {
      ...DEFAULT_OVERTIME_CATEGORIES,
    };
    return {
      row,
      threshold: row?.weeklyThresholdMinutes ?? 2640,
      night: { start: row?.nightStart ?? 1260, end: row?.nightEnd ?? 360 },
      categories,
      rates: Object.fromEntries(
        OVERTIME_CATEGORIES.map((c) => [c, categories[c].ratePercent]),
      ) as Record<OvertimeCategory, number>,
      autoApproveAuthorized: row?.autoApproveAuthorized ?? true,
      defaultCompensation: row?.defaultCompensation ?? 'PAY',
      restLeaveTypeId: row?.restLeaveTypeId ?? null,
      restMinutesPerDay: row?.restMinutesPerDay ?? 480,
      restWithPremium: row?.restWithPremium ?? false,
      annualCapMinutes: row ? row.annualCapMinutes : 4800,
      capAlertPercent: row?.capAlertPercent ?? 80,
      controls: {
        maxDailyMinutes: row ? row.maxDailyMinutes : 600,
        maxWeeklyMinutes: row ? row.maxWeeklyMinutes : null,
        minRestMinutes: row ? row.minRestMinutes : 660,
      },
    };
  }

  private toSettings(s: Effective): OvertimeSettings {
    const type = s.row?.restLeaveType;
    return {
      weeklyThresholdMinutes: s.threshold,
      nightStart: fromMinutes(s.night.start),
      nightEnd: fromMinutes(s.night.end),
      categories: s.categories,
      autoApproveAuthorized: s.autoApproveAuthorized,
      defaultCompensation: s.defaultCompensation,
      restLeaveType: type ? { id: type.id, code: type.code, labels: labelsOf(type.labels) } : null,
      restMinutesPerDay: s.restMinutesPerDay,
      restWithPremium: s.restWithPremium,
      annualCapMinutes: s.annualCapMinutes,
      capAlertPercent: s.capAlertPercent,
      maxDailyMinutes: s.controls.maxDailyMinutes,
      maxWeeklyMinutes: s.controls.maxWeeklyMinutes,
      minRestMinutes: s.controls.minRestMinutes,
    };
  }

  settings(): Promise<OvertimeSettings> {
    return this.db.run(async (tx) => this.toSettings(await this.effective(tx)));
  }

  updateSettings(input: z.output<typeof updateOvertimeSettingsSchema>): Promise<OvertimeSettings> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const current = await this.effective(tx);
      if (input.restLeaveTypeId) {
        const type = await tx.leaveType.findUnique({ where: { id: input.restLeaveTypeId } });
        if (!type?.isActive || !type.tracksBalance)
          throw timeViolation(
            'REST_TYPE_REQUIRED',
            'Time off in lieu needs an active leave type counted against a balance.',
          );
      }
      const night = {
        start: input.nightStart !== undefined ? toMinutes(input.nightStart) : current.night.start,
        end: input.nightEnd !== undefined ? toMinutes(input.nightEnd) : current.night.end,
      };
      if (night.start === night.end)
        throw timeViolation('OVERTIME_ADJUSTMENT', 'The night range is empty.', 400);
      const data = {
        weeklyThresholdMinutes: input.weeklyThresholdMinutes ?? current.threshold,
        nightStart: night.start,
        nightEnd: night.end,
        categories: (input.categories ?? current.categories) as unknown as Prisma.InputJsonValue,
        autoApproveAuthorized: input.autoApproveAuthorized ?? current.autoApproveAuthorized,
        defaultCompensation: input.defaultCompensation ?? current.defaultCompensation,
        restLeaveTypeId:
          input.restLeaveTypeId !== undefined ? input.restLeaveTypeId : current.restLeaveTypeId,
        restMinutesPerDay: input.restMinutesPerDay ?? current.restMinutesPerDay,
        restWithPremium: input.restWithPremium ?? current.restWithPremium,
        annualCapMinutes:
          input.annualCapMinutes !== undefined ? input.annualCapMinutes : current.annualCapMinutes,
        capAlertPercent: input.capAlertPercent ?? current.capAlertPercent,
        maxDailyMinutes:
          input.maxDailyMinutes !== undefined
            ? input.maxDailyMinutes
            : current.controls.maxDailyMinutes,
        maxWeeklyMinutes:
          input.maxWeeklyMinutes !== undefined
            ? input.maxWeeklyMinutes
            : current.controls.maxWeeklyMinutes,
        minRestMinutes:
          input.minRestMinutes !== undefined
            ? input.minRestMinutes
            : current.controls.minRestMinutes,
        updatedBy: actor.userId,
      };
      if (data.defaultCompensation === 'REST' && !data.restLeaveTypeId)
        throw timeViolation(
          'REST_TYPE_REQUIRED',
          'Choose the leave type credited with time off in lieu.',
        );
      await tx.overtimeSettings.upsert({
        where: { tenantId: actor.tenantId },
        create: { tenantId: actor.tenantId, ...data },
        update: data,
      });
      await this.audit(tx, 'time.overtime_settings_updated', 'overtime_settings', actor.tenantId, {
        ...input,
      });
      return this.toSettings(await this.effective(tx));
    });
  }

  // ---- Détection ----------------------------------------------------------------------------
  /** Jours fériés de la semaine pour un contrat (calendrier de l'établissement, sinon du pays) */
  private async holidays(
    tx: TenantTransaction,
    e: EmploymentRow,
    from: string,
    to: string,
  ): Promise<Set<string>> {
    const [assignment, employment] = await Promise.all([
      tx.employeeAssignment.findFirst({
        where: {
          employmentId: e.id,
          validFrom: { lte: toDay(to) },
          OR: [{ validTo: null }, { validTo: { gt: toDay(from) } }],
        },
        orderBy: { validFrom: 'desc' },
        select: { establishment: { select: { countryCode: true, holidayCalendarId: true } } },
      }),
      tx.employment.findUnique({
        where: { id: e.id },
        select: { company: { select: { countryCode: true } } },
      }),
    ]);
    const est = assignment?.establishment;
    let calendarId = est?.holidayCalendarId ?? null;
    if (!calendarId) {
      const country = est?.countryCode ?? employment?.company.countryCode;
      const calendar = country
        ? await tx.holidayCalendar.findFirst({
            where: { isDefault: true, isActive: true, countryCode: country },
            select: { id: true },
          })
        : null;
      calendarId = calendar?.id ?? null;
    }
    if (!calendarId) return new Set();
    const rows = await tx.holiday.findMany({
      where: { calendarId, date: { gte: toDay(from), lte: toDay(to) } },
      select: { date: true },
    });
    return new Set(rows.map((h) => isoDay(h.date)));
  }

  /**
   * Recalcule les semaines touchées par des jours recalculés. Une semaine décidée (validée ou
   * refusée) n'est plus modifiée : il faut la rouvrir.
   */
  async recomputeWeeks(
    tx: TenantTransaction,
    e: EmploymentRow,
    dates: readonly string[],
    touched: readonly string[] = dates,
  ) {
    if (!dates.length) return;
    const weeks = new Set(touched.map(weekStartOf));
    // Semaines sans journée modifiée mais encore ouvertes : leur fin peut être passée
    const others = [...new Set(dates.map(weekStartOf))].filter((w) => !weeks.has(w));
    if (others.length) {
      const open = await tx.overtimeWeek.findMany({
        where: { employmentId: e.id, status: 'PENDING', weekStart: { in: others.map(toDay) } },
        select: { weekStart: true },
      });
      for (const o of open) weeks.add(isoDay(o.weekStart));
    }
    if (!weeks.size) return;
    const settings = await this.effective(tx);
    for (const weekStart of [...weeks].sort()) await this.recomputeWeek(tx, e, weekStart, settings);
  }

  private async recomputeWeek(
    tx: TenantTransaction,
    e: EmploymentRow,
    weekStart: string,
    settings: Effective,
  ): Promise<WeekRow | null> {
    const key = { employmentId_weekStart: { employmentId: e.id, weekStart: toDay(weekStart) } };
    const existing = await tx.overtimeWeek.findUnique({ where: key });
    if (existing && existing.status !== 'PENDING') return existing;
    const weekEnd = addDays(weekStart, 6);
    const today = todayIn(timezoneOf(e));
    if (weekStart >= today) return existing;
    const [plans, days, punches, holidays, requests] = await Promise.all([
      this.planning.effective(tx, [e], weekStart, weekEnd),
      tx.timeDay.findMany({
        where: { employmentId: e.id, date: { gte: toDay(weekStart), lte: toDay(weekEnd) } },
        select: { date: true, workedMinutes: true },
      }),
      tx.timePunch.findMany({
        where: {
          employmentId: e.id,
          status: 'VALID',
          localDate: { gte: toDay(addDays(weekStart, -1)), lte: toDay(weekEnd) },
        },
        orderBy: [{ localDate: 'asc' }, { localMinutes: 'asc' }],
        select: { localDate: true, localMinutes: true, direction: true },
      }),
      this.holidays(tx, e, weekStart, weekEnd),
      tx.overtimeRequest.aggregate({
        where: {
          employmentId: e.id,
          status: 'APPROVED',
          date: { gte: toDay(weekStart), lte: toDay(weekEnd) },
        },
        _sum: { minutes: true },
      }),
    ]);
    const plan = plans.get(e.id)!;
    const intervalsOf = (date: string) =>
      punchIntervals(
        punches
          .filter((p) => isoDay(p.localDate) === date)
          .map((p) => ({ minutes: p.localMinutes, direction: p.direction as PunchDirection })),
      );
    const schedule = [...plan.values()].find((d) => d.schedule)?.schedule ?? null;
    const previous = intervalsOf(addDays(weekStart, -1));
    const result = computeOvertimeWeek({
      days: [...plan.entries()].map(([date, p]) => ({
        date,
        workedMinutes: days.find((d) => isoDay(d.date) === date)?.workedMinutes ?? 0,
        restDay: (p.day.kind === 'REST' || holidays.has(date)) && employedOn(e, date),
        intervals: p.captureMode === 'TIMESHEET' ? null : intervalsOf(date),
      })),
      thresholdMinutes: schedule?.overtimeThresholdMinutes ?? settings.threshold,
      night: settings.night,
      controls: settings.controls,
      previousEnd: previous.length ? Math.max(...previous.map(([, end]) => end)) : null,
    });
    const total = overtimeTotal(result.totals);
    if (!existing && total === 0 && !result.alerts.length) return null;
    const complete = weekEnd < today;
    const authorized = requests._sum.minutes ?? 0;
    const data = {
      period: overtimePeriodOf(weekStart),
      days: result.days as unknown as Prisma.InputJsonValue,
      workedMinutes: result.workedMinutes,
      dayMinutes: result.totals.DAY,
      nightMinutes: result.totals.NIGHT,
      restDayMinutes: result.totals.REST_DAY,
      restNightMinutes: result.totals.REST_NIGHT,
      totalMinutes: total,
      authorizedMinutes: authorized,
      alerts: result.alerts as unknown as Prisma.InputJsonValue,
      complete,
      computedAt: new Date(),
    };
    let row = await tx.overtimeWeek.upsert({
      where: key,
      create: {
        tenantId: e.tenantId,
        employmentId: e.id,
        weekStart: toDay(weekStart),
        ...data,
      },
      update: data,
    });
    if (complete && total > 0) {
      if (settings.autoApproveAuthorized && authorized >= total) {
        // Entièrement couverte par des autorisations : validée sans intervention
        row = await this.approve(tx, e, row, {
          approved: result.totals,
          compensation: settings.defaultCompensation,
          comment: null,
          auto: true,
          settings,
        });
      } else {
        // Une seule notification par semaine (clé de dédoublonnage)
        const manager = (await managersOfEmployment(tx, e.id, 1, toDay(weekEnd)))[0] ?? null;
        await this.notifications.notify(tx, {
          eventType: 'time.overtime_to_validate',
          tenantId: e.tenantId,
          recipients: [manager],
          exclude: [e.employee.userId],
          values: {
            employeeName: toPerson(e).displayName,
            weekStart: { date: weekStart },
            hours: hm(total),
          },
          link: '/app/time?tab=overtime',
          entity: { type: 'overtime_week', id: row.id },
          dedupKey: `time.overtime_to_validate:${row.id}`,
        });
      }
      await this.checkCap(tx, e, row.period.slice(0, 4), settings);
    }
    return row;
  }

  /** Validation (manuelle ou automatique) : minutes retenues, compensation, crédit de repos */
  private async approve(
    tx: TenantTransaction,
    e: EmploymentRow,
    row: WeekRow,
    input: {
      approved: OvertimeMinutes;
      compensation: 'PAY' | 'REST';
      comment: string | null;
      auto: boolean;
      settings: Effective;
    },
  ): Promise<WeekRow> {
    const actorId = input.auto ? null : currentTenantActor().userId;
    const rest =
      input.compensation === 'REST'
        ? await this.creditRest(tx, row, input.approved, input.settings, actorId)
        : null;
    const saved = await tx.overtimeWeek.update({
      where: { id: row.id },
      data: {
        status: 'APPROVED',
        autoApproved: input.auto,
        approvedDay: input.approved.DAY,
        approvedNight: input.approved.NIGHT,
        approvedRestDay: input.approved.REST_DAY,
        approvedRestNight: input.approved.REST_NIGHT,
        compensation: input.compensation,
        decidedAt: new Date(),
        decidedBy: actorId,
        decisionComment: input.comment,
        ...(rest && {
          restMinutes: rest.minutes,
          restDays: rest.days,
          leaveLedgerEntryId: rest.entryId,
        }),
      },
    });
    await this.audit(
      tx,
      input.auto ? 'time.overtime_auto_approved' : 'time.overtime_approved',
      'overtime_week',
      row.id,
      { approved: input.approved, compensation: input.compensation, rest },
      input.auto ? e.tenantId : undefined,
    );
    if (!input.auto)
      await this.notifyDecision(tx, e, saved, 'APPROVE', input.compensation, input.comment);
    return saved;
  }

  /**
   * Repos compensateur : le repos dû s'ajoute à la réserve du contrat ; les demi-journées
   * entières sont créditées (écriture d'acquisition du type paramétré, année du dimanche).
   */
  private async creditRest(
    tx: TenantTransaction,
    row: WeekRow,
    approved: OvertimeMinutes,
    settings: Effective,
    actorId: string | null,
  ): Promise<{ minutes: number; days: number; entryId: string | null }> {
    if (!settings.restLeaveTypeId)
      throw timeViolation(
        'REST_TYPE_REQUIRED',
        'Choose the leave type credited with time off in lieu in the overtime settings.',
      );
    const minutes = restCreditMinutes(approved, settings.rates, settings.restWithPremium);
    const previous = await tx.overtimeWeek.aggregate({
      where: {
        employmentId: row.employmentId,
        status: 'APPROVED',
        compensation: 'REST',
        NOT: { id: row.id },
      },
      _sum: { restMinutes: true, restDays: true },
    });
    const reserve =
      (previous._sum.restMinutes ?? 0) -
      Number(previous._sum.restDays ?? 0) * settings.restMinutesPerDay;
    const days = restHalfDays(reserve + minutes, settings.restMinutesPerDay);
    if (days <= 0) return { minutes, days: 0, entryId: null };
    const sunday = addDays(isoDay(row.weekStart), 6);
    const year = Number(sunday.slice(0, 4));
    const start = toDay(`${year}-01-01`);
    await tx.$executeRaw`
      INSERT INTO leave_balances (id, tenant_id, employment_id, leave_type_id, period_start, period_end)
      VALUES (${uuidv7()}::uuid, ${row.tenantId}::uuid, ${row.employmentId}::uuid,
              ${settings.restLeaveTypeId}::uuid, ${start}::date, ${toDay(`${year + 1}-01-01`)}::date)
      ON CONFLICT DO NOTHING`;
    const balance = await tx.leaveBalance.findUniqueOrThrow({
      where: {
        tenantId_employmentId_leaveTypeId_periodStart: {
          tenantId: row.tenantId,
          employmentId: row.employmentId,
          leaveTypeId: settings.restLeaveTypeId,
          periodStart: start,
        },
      },
    });
    const entry = await tx.leaveLedgerEntry.create({
      data: {
        tenantId: row.tenantId,
        balanceId: balance.id,
        entryType: 'ACCRUAL',
        quantity: days,
        effectiveDate: toDay(sunday),
        comment: `Heures supplémentaires — semaine du ${isoDay(row.weekStart)}`,
        createdBy: actorId,
      },
      select: { id: true },
    });
    return { minutes, days, entryId: entry.id };
  }

  private async notifyDecision(
    tx: TenantTransaction,
    e: EmploymentRow,
    row: WeekRow,
    decision: 'APPROVE' | 'REJECT',
    compensation: 'PAY' | 'REST' | null,
    comment: string | null,
  ) {
    const approved = approvedOf(row);
    await this.notifications.notify(tx, {
      eventType: 'time.overtime_week_decided',
      recipients: [e.employee.userId],
      exclude: [currentTenantActor().userId],
      values: {
        weekStart: { date: isoDay(row.weekStart) },
        hours: hm(approved ? overtimeTotal(approved) : row.totalMinutes),
        decision: { labels: DECISION_LABELS[decision] },
        compensation: compensation ? { labels: COMPENSATION_LABELS[compensation] } : '',
        comment,
      },
      link: '/app/time?tab=me',
      entity: { type: 'overtime_week', id: row.id },
      dedupKey: `time.overtime_week_decided:${row.id}:${Date.now()}`,
    });
  }

  /** Contingent annuel : alerte (une par niveau et par année) au manager et aux RH */
  private async checkCap(
    tx: TenantTransaction,
    e: EmploymentRow,
    year: string,
    settings: Effective,
  ) {
    if (!settings.annualCapMinutes) return;
    const weeks = await tx.overtimeWeek.findMany({
      where: {
        employmentId: e.id,
        period: { startsWith: `${year}-` },
        OR: [{ status: 'APPROVED' }, { status: 'PENDING', complete: true }],
      },
    });
    const used = weeks.reduce(
      (a, w) => a + (w.status === 'APPROVED' ? overtimeTotal(approvedOf(w)!) : w.totalMinutes),
      0,
    );
    const level = capLevel(used, settings.annualCapMinutes, settings.capAlertPercent);
    if (level === 'OK') return;
    if (
      level === 'WARNING' &&
      (await tx.overtimeCapAlert.findFirst({
        where: { employmentId: e.id, year: Number(year), level: 'EXCEEDED' },
        select: { id: true },
      }))
    )
      return;
    const created = await tx.overtimeCapAlert.createMany({
      data: [{ tenantId: e.tenantId, employmentId: e.id, year: Number(year), level }],
      skipDuplicates: true,
    });
    if (!created.count) return;
    const recipients = await accessHolders(tx, this.capabilities, MANAGE, e.employee.id);
    const manager = await managersOfEmployment(tx, e.id, 1, toDay(`${year}-12-31`));
    await this.notifications.notify(tx, {
      eventType: 'time.overtime_cap',
      tenantId: e.tenantId,
      recipients: [...manager, ...recipients],
      exclude: [e.employee.userId],
      values: {
        employeeName: toPerson(e).displayName,
        year,
        usedHours: hm(used),
        capHours: hm(settings.annualCapMinutes),
        level: {
          labels:
            level === 'EXCEEDED'
              ? { fr: 'dépassé', en: 'exceeded', ar: 'متجاوز' }
              : { fr: 'bientôt atteint', en: 'nearly reached', ar: 'على وشك البلوغ' },
        },
      },
      link: '/app/time?tab=overtime',
      entity: { type: 'employment', id: e.id },
      dedupKey: `time.overtime_cap:${e.id}:${year}:${level}`,
    });
  }

  // ---- Décisions sur les semaines ---------------------------------------------------------
  private async assertManager(tx: TenantTransaction, e: EmploymentRow) {
    if (e.employee.userId === currentTenantActor().userId)
      throw timeViolation('OWN_RECORD', 'Your own overtime is approved by someone else.', 403);
    if (!(await accessibleAmong(tx, MANAGE, [e.employee.id])).has(e.employee.id))
      throw new ForbiddenError();
  }

  private async loadWeek(tx: TenantTransaction, id: string) {
    const row = await tx.overtimeWeek.findUnique({ where: { id } });
    if (!row) throw new ResourceNotFoundError();
    const e = await loadEmployment(tx, row.employmentId);
    if (!(await accessibleAmong(tx, READ, [e.employee.id])).has(e.employee.id)) {
      if (e.employee.userId !== currentTenantActor().userId) throw new ResourceNotFoundError();
    }
    return { row, e };
  }

  decideWeek(id: string, input: z.output<typeof decideOvertimeWeekSchema>): Promise<OvertimeWeek> {
    return this.db.run(async (tx) => {
      const { row, e } = await this.loadWeek(tx, id);
      await this.assertManager(tx, e);
      if (row.status !== 'PENDING')
        throw timeViolation('OVERTIME_NOT_PENDING', 'This week was already decided.', 409);
      if (!row.complete) throw timeViolation('WEEK_IN_PROGRESS', 'The week is not over yet.', 409);
      const settings = await this.effective(tx);
      let saved: WeekRow;
      if (input.decision === 'REJECT') {
        saved = await tx.overtimeWeek.update({
          where: { id },
          data: {
            status: 'REJECTED',
            decidedAt: new Date(),
            decidedBy: currentTenantActor().userId,
            decisionComment: input.comment,
          },
        });
        await this.audit(tx, 'time.overtime_rejected', 'overtime_week', id, {
          comment: input.comment,
        });
        await this.notifyDecision(tx, e, saved, 'REJECT', null, input.comment);
      } else {
        const detected = detectedOf(row);
        const approved = input.approved ?? detected;
        const over = OVERTIME_CATEGORIES.filter((c) => approved[c] > detected[c]);
        if (over.length)
          throw timeViolation(
            'OVERTIME_ADJUSTMENT',
            `More than detected: ${over.join(', ')}.`,
            400,
          );
        saved = await this.approve(tx, e, row, {
          approved,
          compensation: input.compensation ?? settings.defaultCompensation,
          comment: input.comment,
          auto: false,
          settings,
        });
      }
      await this.checkCap(tx, e, saved.period.slice(0, 4), settings);
      return (await this.toWeeks(tx, [saved], [e]))[0]!;
    });
  }

  /** Rouvre une décision tant que la semaine n'est ni envoyée en paie ni créditée en repos */
  reopenWeek(id: string): Promise<OvertimeWeek> {
    return this.db.run(async (tx) => {
      const { row, e } = await this.loadWeek(tx, id);
      await this.assertManager(tx, e);
      if (row.status === 'PENDING')
        throw timeViolation('OVERTIME_NOT_PENDING', 'This week is not decided.', 409);
      if (row.payrollPeriodId || (row.status === 'APPROVED' && row.compensation === 'REST'))
        throw timeViolation(
          'OVERTIME_LOCKED',
          'This week was sent to payroll or credited as time off.',
          409,
        );
      await tx.overtimeWeek.update({
        where: { id },
        data: {
          status: 'PENDING',
          autoApproved: false,
          approvedDay: null,
          approvedNight: null,
          approvedRestDay: null,
          approvedRestNight: null,
          compensation: null,
          decidedAt: null,
          decidedBy: null,
          decisionComment: null,
        },
      });
      await this.audit(tx, 'time.overtime_reopened', 'overtime_week', id, {});
      const settings = await this.effective(tx);
      const saved =
        (await this.recomputeWeek(tx, e, isoDay(row.weekStart), settings)) ??
        (await tx.overtimeWeek.findUniqueOrThrow({ where: { id } }));
      return (await this.toWeeks(tx, [saved], [e]))[0]!;
    });
  }

  // ---- Lecture des semaines ----------------------------------------------------------------
  private async toWeeks(
    tx: TenantTransaction,
    rows: WeekRow[],
    employments: EmploymentRow[],
  ): Promise<OvertimeWeek[]> {
    if (!rows.length) return [];
    const actor = currentTenantActor();
    const [managed, users, periods] = await Promise.all([
      accessibleAmong(
        tx,
        MANAGE,
        employments.map((e) => e.employee.id),
      ),
      tx.user.findMany({
        where: { id: { in: rows.map((r) => r.decidedBy).filter((v): v is string => !!v) } },
        select: { id: true, displayName: true },
      }),
      tx.payrollPeriod.findMany({
        where: {
          id: { in: rows.map((r) => r.payrollPeriodId).filter((v): v is string => !!v) },
        },
        select: { id: true, period: true },
      }),
    ]);
    return rows.map((r) => {
      const e = employments.find((x) => x.id === r.employmentId)!;
      const manage = managed.has(e.employee.id) && e.employee.userId !== actor.userId;
      const approved = approvedOf(r);
      return {
        id: r.id,
        person: toPerson(e),
        weekStart: isoDay(r.weekStart),
        period: r.period,
        complete: r.complete,
        days: r.days as OvertimeWeek['days'],
        workedMinutes: r.workedMinutes,
        detected: detectedOf(r),
        detectedTotal: r.totalMinutes,
        approved,
        approvedTotal: approved ? overtimeTotal(approved) : 0,
        authorizedMinutes: r.authorizedMinutes,
        alerts: r.alerts as unknown as OvertimeAlert[],
        status: r.status,
        autoApproved: r.autoApproved,
        compensation: r.compensation,
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decidedBy: users.find((u) => u.id === r.decidedBy)?.displayName ?? null,
        decisionComment: r.decisionComment,
        transferredPeriod: periods.find((p) => p.id === r.payrollPeriodId)?.period ?? null,
        transferredAt: r.transferredAt?.toISOString() ?? null,
        restMinutes: r.restMinutes,
        restDays: r.restDays === null ? null : Number(r.restDays),
        canDecide: manage && r.status === 'PENDING' && r.complete && r.totalMinutes > 0,
        canReopen:
          manage &&
          r.status !== 'PENDING' &&
          !r.payrollPeriodId &&
          !(r.status === 'APPROVED' && r.compensation === 'REST'),
      };
    });
  }

  private async scopeEmployments(tx: TenantTransaction, permission: string, id?: string) {
    const actor = currentTenantActor();
    const where = actor.capabilities.has(permission)
      ? await employeeWhere(tx, permission as typeof READ)
      : null;
    if (!where) return [];
    return tx.employment.findMany({
      where: { employee: where, ...(id && { id }) },
      select: employmentSelect(),
      take: 2000,
    });
  }

  weeks(q: z.output<typeof overtimeWeeksQuerySchema>): Promise<OvertimeWeek[]> {
    return this.db.run(async (tx) => {
      const employments = await this.scopeEmployments(tx, READ, q.employmentId);
      if (!employments.length) return [];
      const rows = await tx.overtimeWeek.findMany({
        where: {
          employmentId: { in: employments.map((e) => e.id) },
          ...(q.status && { status: q.status }),
          ...((q.from || q.to) && {
            weekStart: {
              ...(q.from && { gte: toDay(weekStartOf(q.from)) }),
              ...(q.to && { lte: toDay(q.to) }),
            },
          }),
          OR: [{ totalMinutes: { gt: 0 } }, { NOT: { alerts: { equals: [] } } }],
        },
        orderBy: [{ weekStart: 'desc' }],
        take: 500,
      });
      return this.toWeeks(tx, rows, employments);
    });
  }

  // ---- Compteurs ------------------------------------------------------------------------------
  /** Réserve de repos (minutes dues non créditées), toutes années confondues */
  private async reserves(tx: TenantTransaction, employmentIds: string[], settings: Effective) {
    const sums = employmentIds.length
      ? await tx.overtimeWeek.groupBy({
          by: ['employmentId'],
          where: {
            employmentId: { in: employmentIds },
            status: 'APPROVED',
            compensation: 'REST',
          },
          _sum: { restMinutes: true, restDays: true },
        })
      : [];
    return new Map(
      sums.map((x) => [
        x.employmentId,
        Math.max(
          0,
          (x._sum.restMinutes ?? 0) - Number(x._sum.restDays ?? 0) * settings.restMinutesPerDay,
        ),
      ]),
    );
  }

  private counter(
    e: EmploymentRow,
    rows: WeekRow[],
    settings: Effective,
    reserve: number,
  ): OvertimeCounter {
    const approved = zeroOvertime();
    let pending = 0;
    let inProgress = 0;
    let rest = 0;
    let paid = 0;
    let alerts = 0;
    for (const w of rows) {
      alerts += (w.alerts as unknown[]).length;
      const a = approvedOf(w);
      if (a) {
        for (const c of OVERTIME_CATEGORIES) approved[c] += a[c];
        if (w.compensation === 'PAY') paid += overtimeTotal(a);
        rest += w.restDays === null ? 0 : Number(w.restDays);
      } else if (w.status === 'PENDING') {
        if (w.complete) pending += w.totalMinutes;
        else inProgress += w.totalMinutes;
      }
    }
    const approvedTotal = overtimeTotal(approved);
    const cap = settings.annualCapMinutes;
    return {
      person: toPerson(e),
      approved,
      approvedTotal,
      pendingMinutes: pending,
      inProgressMinutes: inProgress,
      weightedHours: weightedHours(approved, settings.rates),
      restDays: Math.round(rest * 100) / 100,
      restReserveMinutes: reserve,
      paidMinutes: paid,
      capPercent: cap ? Math.round(((approvedTotal + pending) / cap) * 100) : null,
      capLevel: capLevel(approvedTotal + pending, cap, settings.capAlertPercent),
      alerts,
    };
  }

  dashboard(year: number): Promise<OvertimeDashboard> {
    return this.db.run(async (tx) => {
      const settings = await this.effective(tx);
      const employments = await this.scopeEmployments(tx, READ);
      const rows = employments.length
        ? await tx.overtimeWeek.findMany({
            where: {
              employmentId: { in: employments.map((e) => e.id) },
              period: { startsWith: `${year}-` },
            },
          })
        : [];
      const reserves = await this.reserves(
        tx,
        employments.map((e) => e.id),
        settings,
      );
      const counters = employments
        .map((e) =>
          this.counter(
            e,
            rows.filter((r) => r.employmentId === e.id),
            settings,
            reserves.get(e.id) ?? 0,
          ),
        )
        .filter((c) => c.approvedTotal + c.pendingMinutes + c.inProgressMinutes + c.alerts > 0)
        .sort((a, b) => b.approvedTotal + b.pendingMinutes - (a.approvedTotal + a.pendingMinutes));
      const months = Array.from({ length: 12 }, (_, i) => {
        const period = `${year}-${String(i + 1).padStart(2, '0')}`;
        const approved = zeroOvertime();
        let pendingMinutes = 0;
        for (const w of rows.filter((r) => r.period === period)) {
          const a = approvedOf(w);
          if (a) for (const c of OVERTIME_CATEGORIES) approved[c] += a[c];
          else if (w.status === 'PENDING') pendingMinutes += w.totalMinutes;
        }
        return { period, approved, pendingMinutes };
      });
      const sum = (f: (c: OvertimeCounter) => number) => counters.reduce((a, c) => a + f(c), 0);
      return {
        year,
        capMinutes: settings.annualCapMinutes,
        rows: counters,
        months,
        totals: {
          approvedMinutes: sum((c) => c.approvedTotal),
          pendingMinutes: sum((c) => c.pendingMinutes),
          weightedHours: Math.round(sum((c) => c.weightedHours) * 100) / 100,
          restDays: Math.round(sum((c) => c.restDays) * 100) / 100,
          overCap: counters.filter((c) => c.capLevel === 'EXCEEDED').length,
          nearCap: counters.filter((c) => c.capLevel === 'WARNING').length,
          alerts: sum((c) => c.alerts),
        },
      };
    });
  }

  // ---- Espace personnel -----------------------------------------------------------------------
  private async myEmployment(tx: TenantTransaction) {
    const actor = currentTenantActor();
    const id = await primaryEmploymentOfUser(
      tx,
      actor.userId,
      toDay(new Date().toISOString().slice(0, 10)),
    );
    return id ? loadEmployment(tx, id) : null;
  }

  mine(year: number): Promise<MyOvertime> {
    return this.db.run(async (tx) => {
      const e = await this.myEmployment(tx);
      if (!e) return { counter: null, weeks: [], requests: [] };
      const settings = await this.effective(tx);
      const [rows, requests] = await Promise.all([
        tx.overtimeWeek.findMany({
          where: { employmentId: e.id, period: { startsWith: `${year}-` } },
          orderBy: { weekStart: 'desc' },
        }),
        tx.overtimeRequest.findMany({
          where: { employmentId: e.id, date: { gte: toDay(`${year}-01-01`) } },
          orderBy: { date: 'desc' },
          take: 200,
        }),
      ]);
      const reserves = await this.reserves(tx, [e.id], settings);
      return {
        counter: this.counter(e, rows, settings, reserves.get(e.id) ?? 0),
        weeks: await this.toWeeks(
          tx,
          rows.filter((r) => r.totalMinutes > 0 || (r.alerts as unknown[]).length),
          [e],
        ),
        requests: await this.toRequests(tx, requests, [e]),
      };
    });
  }

  // ---- Demandes préalables ------------------------------------------------------------------
  private async toRequests(
    tx: TenantTransaction,
    rows: RequestRow[],
    employments: EmploymentRow[],
  ): Promise<OvertimeRequest[]> {
    if (!rows.length) return [];
    const actor = currentTenantActor();
    const [managed, users] = await Promise.all([
      accessibleAmong(
        tx,
        MANAGE,
        employments.map((e) => e.employee.id),
      ),
      tx.user.findMany({
        where: {
          id: {
            in: rows.flatMap((r) => [r.requestedBy, r.decidedBy]).filter((v): v is string => !!v),
          },
        },
        select: { id: true, displayName: true },
      }),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    return rows.map((r) => {
      const e = employments.find((x) => x.id === r.employmentId)!;
      const manage = managed.has(e.employee.id) && e.employee.userId !== actor.userId;
      const mine = r.requestedBy === actor.userId || e.employee.userId === actor.userId;
      return {
        id: r.id,
        person: toPerson(e),
        date: isoDay(r.date),
        minutes: r.minutes,
        reason: r.reason,
        status: r.status,
        requestedBy: users.find((u) => u.id === r.requestedBy)?.displayName ?? '',
        createdAt: r.createdAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decidedBy: users.find((u) => u.id === r.decidedBy)?.displayName ?? null,
        decisionComment: r.decisionComment,
        canDecide: manage && r.status === 'PENDING',
        canCancel:
          (mine || manage) &&
          (r.status === 'PENDING' || (r.status === 'APPROVED' && isoDay(r.date) >= today)),
      };
    });
  }

  requests(status?: OvertimeRequest['status']): Promise<OvertimeRequest[]> {
    return this.db.run(async (tx) => {
      const employments = await this.scopeEmployments(tx, READ);
      if (!employments.length) return [];
      const rows = await tx.overtimeRequest.findMany({
        where: {
          employmentId: { in: employments.map((e) => e.id) },
          ...(status && { status }),
        },
        orderBy: [{ date: 'desc' }],
        take: 500,
      });
      return this.toRequests(tx, rows, employments);
    });
  }

  createRequest(input: z.output<typeof overtimeRequestInputSchema>): Promise<OvertimeRequest> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const e = input.employmentId
        ? await loadEmployment(tx, input.employmentId)
        : await this.myEmployment(tx);
      if (!e)
        throw timeViolation(
          'NO_EMPLOYEE_RECORD',
          'Your account is not linked to an employee record.',
        );
      const own = e.employee.userId === actor.userId;
      // Un manager autorise pour son équipe (validée d'emblée) ; pour soi : demande à valider
      const authorize = !own;
      if (authorize) await this.assertManager(tx, e);
      const today = todayIn(timezoneOf(e));
      if (
        !employedOn(e, input.date) ||
        input.date < addDays(today, -31) ||
        input.date > addDays(today, 92)
      )
        throw timeViolation(
          'REQUEST_DATE',
          'The date must fall within the employment, at most one month back and three months ahead.',
        );
      const row = await tx.overtimeRequest.create({
        data: {
          tenantId: actor.tenantId,
          employmentId: e.id,
          date: toDay(input.date),
          minutes: input.minutes,
          reason: input.reason,
          requestedBy: actor.userId,
          ...(authorize && {
            status: 'APPROVED' as const,
            decidedAt: new Date(),
            decidedBy: actor.userId,
          }),
        },
      });
      await this.audit(tx, 'time.overtime_requested', 'overtime_request', row.id, {
        employmentId: e.id,
        date: input.date,
        minutes: input.minutes,
        authorized: authorize,
      });
      if (authorize) await this.recomputeWeeks(tx, e, [input.date]);
      else {
        const manager = (await managersOfEmployment(tx, e.id, 1, toDay(input.date)))[0] ?? null;
        await this.notifications.notify(tx, {
          eventType: 'time.overtime_requested',
          recipients: [manager],
          exclude: [actor.userId],
          values: {
            employeeName: toPerson(e).displayName,
            date: { date: input.date },
            hours: hm(input.minutes),
          },
          link: '/app/time?tab=overtime',
          entity: { type: 'overtime_request', id: row.id },
          dedupKey: `time.overtime_requested:${row.id}`,
        });
      }
      return (await this.toRequests(tx, [row], [e]))[0]!;
    });
  }

  decideRequest(
    id: string,
    input: z.output<typeof decideOvertimeRequestSchema>,
  ): Promise<OvertimeRequest> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await tx.overtimeRequest.findUnique({ where: { id } });
      if (!row) throw new ResourceNotFoundError();
      const e = await loadEmployment(tx, row.employmentId);
      await this.assertManager(tx, e);
      if (row.status !== 'PENDING')
        throw timeViolation('REQUEST_NOT_PENDING', 'This request is not awaiting a decision.', 409);
      const saved = await tx.overtimeRequest.update({
        where: { id },
        data: {
          status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          decidedAt: new Date(),
          decidedBy: actor.userId,
          decisionComment: input.comment,
        },
      });
      await this.audit(tx, 'time.overtime_request_decided', 'overtime_request', id, input);
      await this.notifications.notify(tx, {
        eventType: 'time.overtime_request_decided',
        recipients: [e.employee.userId, row.requestedBy],
        exclude: [actor.userId],
        values: {
          date: { date: isoDay(row.date) },
          hours: hm(row.minutes),
          decision: {
            labels:
              input.decision === 'APPROVE'
                ? { fr: 'autorisées', en: 'authorised', ar: 'مرخص بها' }
                : { fr: 'refusées', en: 'rejected', ar: 'مرفوضة' },
          },
          comment: input.comment,
        },
        link: '/app/time?tab=me',
        entity: { type: 'overtime_request', id },
        dedupKey: `time.overtime_request_decided:${id}`,
      });
      if (input.decision === 'APPROVE') await this.recomputeWeeks(tx, e, [isoDay(row.date)]);
      return (await this.toRequests(tx, [saved], [e]))[0]!;
    });
  }

  cancelRequest(id: string): Promise<OvertimeRequest> {
    return this.db.run(async (tx) => {
      const row = await tx.overtimeRequest.findUnique({ where: { id } });
      if (!row) throw new ResourceNotFoundError();
      const e = await loadEmployment(tx, row.employmentId);
      const current = (await this.toRequests(tx, [row], [e]))[0]!;
      if (!current.canCancel) {
        if (row.status !== 'PENDING' && row.status !== 'APPROVED')
          throw timeViolation('REQUEST_NOT_PENDING', 'This request cannot be cancelled.', 409);
        throw new ForbiddenError();
      }
      const saved = await tx.overtimeRequest.update({
        where: { id },
        data: { status: 'CANCELLED' },
      });
      await this.audit(tx, 'time.overtime_request_cancelled', 'overtime_request', id, {});
      if (row.status === 'APPROVED') await this.recomputeWeeks(tx, e, [isoDay(row.date)]);
      return (await this.toRequests(tx, [saved], [e]))[0]!;
    });
  }

  // ---- Commun ------------------------------------------------------------------------------
  private audit(
    tx: TenantTransaction,
    action: string,
    entityType: string,
    entityId: string,
    after: unknown,
    systemTenantId?: string,
  ) {
    const tenantId = systemTenantId ?? currentTenantActor().tenantId;
    return recordUserAudit(tx, tenantId, {
      module: 'time',
      action,
      entityType,
      entityId,
      after,
      // Validation automatique (traitement planifié) : action du système
      ...(systemTenantId && !RequestContext.get()?.userId && { actorType: 'SYSTEM' as const }),
    });
  }
}
