import {
  ANALYTICS_INDICATOR_CODES,
  type AnalyticsDimension,
  type AnalyticsDrilldown,
  type AnalyticsDrilldownRow,
  type AnalyticsFilters,
  type AnalyticsGroup,
  type AnalyticsIndicatorCode,
  type AnalyticsIndicatorResult,
  type AnalyticsLayout,
  type AnalyticsOptions,
  type AnalyticsResult,
  type AnalyticsRule,
  type AnalyticsTarget,
  type AnalyticsView,
  ErrorCode,
  type PermissionCode,
  UNKNOWN_GROUP,
  type AnalyticsChartCode,
  DEFAULT_PIPELINE,
  SENSITIVE_DIMENSIONS,
  type AnalyticsChartResult,
  type AnalyticsModuleResult,
  DIMENSION_ORDER,
  analyticsDrilldownSchema,
  analyticsModuleQuerySchema,
  chartDefinition,
  tabCharts,
  tabIndicators,
  analyticsExportSchema,
  analyticsLayoutSchema,
  analyticsQuerySchema,
  analyticsTargetInputSchema,
  analyticsViewInputSchema,
  analyticsViewStateSchema,
  comparisonRange,
  delta,
  indicatorDefinition,
  monthsBetween,
  shiftMonths,
  targetBasis,
  targetStatus,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { withReadCache } from '../../core/database/read-cache.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { DomainError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { employeeWhere } from '../employee/index.js';
import {
  type Ancestry,
  type Attributes,
  type EmploymentFrame,
  type Fact,
  type Spec,
  activeFilters,
  buildAncestry,
  combine,
  contributions,
  filterPredicate,
  orgGroup,
} from './analytics-engine.js';
import { renderAnalyticsPdf, renderAnalyticsXlsx } from './analytics-export.js';
import { AnalyticsFacts, type SubjectInfo } from './analytics-facts.js';
import { CODE_LABELS, DIMENSION_LABELS } from './analytics-labels.js';

export const analyticsViolation = (rule: AnalyticsRule, message: string, status = 422) =>
  new DomainError(ErrorCode.ANALYTICS_VIOLATION, status, message, [
    { path: '', code: rule, message },
  ]);

type Locale = 'fr' | 'en' | 'ar';
type Population = ReadonlySet<string> | 'ALL';
const SENSITIVE: PermissionCode = 'employee.record:read_sensitive';
const MAX_GROUPS = 60;
const MAX_ROWS = 500;
const labelOf = (labels: Prisma.JsonValue, locale: Locale) => {
  const l = (labels ?? {}) as Record<string, string>;
  return l[locale] ?? l['fr'] ?? Object.values(l)[0] ?? '';
};
const todayIso = () => new Date().toISOString().slice(0, 10);

/**
 * Le tableau de bord porte sur des POPULATIONS : le périmètre « soi-même » (attribution
 * automatique du collaborateur) n'y donne aucun chiffre. Une permission compte si elle est
 * détenue sur un autre périmètre (client, pays, société, établissement, unité, équipe).
 */
function covers(permission: PermissionCode): boolean {
  const caps = currentTenantActor().capabilities;
  return caps.has(permission) && caps.scopesFor(permission).some((s) => s.type !== 'SELF');
}

/** Qui calcule : un utilisateur (droits et périmètres) ou le système (alertes, tout le client) */
export interface Viewer {
  kind: 'USER' | 'SYSTEM';
  /** Indicateurs autorisés (permission ET module) */
  allowed: ReadonlySet<AnalyticsIndicatorCode>;
  population(permission: PermissionCode): Promise<Population>;
  sensitive(): Promise<Population>;
  /** Lecture sensible (genre, âge) sur un périmètre de population */
  sensitiveCovered: boolean;
}

/** Calcul d'un indicateur pour une période : faits, prédicat, regroupement */
interface Computed {
  code: AnalyticsIndicatorCode;
  facts: Fact[];
  spec: Spec;
  predicate: (a: Partial<Attributes>) => boolean;
  groupOf?: (a: Partial<Attributes>) => string | null;
  ignored: AnalyticsDimension[];
  frames: Map<string, EmploymentFrame>;
  subjects?: Map<string, SubjectInfo>;
}

type TargetRow = Prisma.AnalyticsTargetGetPayload<{ include: { company: true } }>;

/**
 * Tableau de bord RH (ADR-077) : indicateurs de tous les modules, calculés à la demande sur les
 * dossiers accessibles à l'utilisateur, comparaison dans le temps, entre entités et
 * populations, objectifs et seuils, vues enregistrées, disposition personnelle.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly facts: AnalyticsFacts,
    private readonly capabilities: CapabilityService,
  ) {}

  // -------------------------------------------------------------------------
  // Droits
  // -------------------------------------------------------------------------
  async userViewer(tx: TenantTransaction): Promise<Viewer> {
    const actor = currentTenantActor();
    const modules = await this.capabilities.modules(actor.tenantId);
    const allowed = new Set(
      ANALYTICS_INDICATOR_CODES.filter((code) => {
        const def = indicatorDefinition(code);
        return (!def.module || modules.has(def.module)) && covers(def.permission);
      }),
    );
    // Les droits sans le périmètre « soi-même » (évalués dans un contexte dédié)
    const ctx = RequestContext.get()!;
    const teamOnly = new Proxy(actor.capabilities, {
      get(target, prop) {
        if (prop === 'scopesFor')
          return (p: string) => target.scopesFor(p).filter((s) => s.type !== 'SELF');
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    const whereFor = (permission: PermissionCode) =>
      RequestContext.run(
        { ...ctx, tenantUser: { ...ctx.tenantUser!, capabilities: teamOnly } },
        () => employeeWhere(tx, permission),
      );
    const cache = new Map<PermissionCode, Promise<Population>>();
    const population = (permission: PermissionCode) => {
      let p = cache.get(permission);
      if (!p) {
        p = (async (): Promise<Population> => {
          if (!covers(permission)) return new Set();
          const where = await whereFor(permission);
          if (!where) return new Set();
          if (Object.keys(where).length === 0) return 'ALL';
          const rows = await tx.employee.findMany({ where, select: { id: true } });
          return new Set(rows.map((r) => r.id));
        })();
        cache.set(permission, p);
      }
      return p;
    };
    return {
      kind: 'USER',
      allowed,
      population,
      sensitive: () => population(SENSITIVE),
      sensitiveCovered: covers(SENSITIVE),
    };
  }

  /** Calcul « système » (alertes) : tout le client, modules activés */
  async systemViewer(tenantId: string): Promise<Viewer> {
    const modules = await this.capabilities.modules(tenantId);
    const allowed = new Set(
      ANALYTICS_INDICATOR_CODES.filter((c) => {
        const m = indicatorDefinition(c).module;
        return !m || modules.has(m);
      }),
    );
    return {
      kind: 'SYSTEM',
      allowed,
      population: () => Promise.resolve('ALL'),
      sensitive: () => Promise.resolve('ALL'),
      sensitiveCovered: true,
    };
  }

  // -------------------------------------------------------------------------
  // Tableau de bord
  // -------------------------------------------------------------------------
  query(input: z.input<typeof analyticsQuerySchema>): Promise<AnalyticsResult> {
    const q = analyticsQuerySchema.parse(input);
    return this.db.run(async (tx) => this.compute(tx, await this.userViewer(tx), q));
  }

  /** Onglet d'un module : tous ses indicateurs (comparatif selon `breakdown`) et ses analyses */
  module(input: z.input<typeof analyticsModuleQuerySchema>): Promise<AnalyticsModuleResult> {
    const q = analyticsModuleQuerySchema.parse(input);
    return this.db.run(async (tx) => {
      const viewer = await this.userViewer(tx);
      const result = await this.compute(
        tx,
        viewer,
        analyticsQuerySchema.parse({
          range: q.range,
          filters: q.filters,
          compare: q.compare,
          breakdown: q.breakdown,
          indicators: tabIndicators(q.tab),
          locale: q.locale,
        }),
        tabCharts(q.tab),
      );
      return {
        ...result,
        tab: q.tab,
        charts: result.charts ?? [],
        unavailableCharts: result.unavailableCharts ?? [],
      };
    });
  }

  /** Bornes : on ne calcule pas l'avenir (fin ramenée au mois en cours) */
  private clamp(range: { from: string; to: string }) {
    const current = todayIso().slice(0, 7);
    const to = range.to > current ? current : range.to;
    const from = range.from > to ? to : range.from;
    return { from, to };
  }

  async compute(
    rawTx: TenantTransaction,
    viewer: Viewer,
    q: z.output<typeof analyticsQuerySchema>,
    charts: readonly AnalyticsChartCode[] = [],
  ): Promise<
    AnalyticsResult & {
      charts?: AnalyticsChartResult[];
      unavailableCharts?: AnalyticsChartCode[];
    }
  > {
    // Calcul en lecture seule : une même lecture n'est envoyée qu'une fois (ADR-082)
    const tx = withReadCache(rawTx);
    const today = todayIso();
    const range = this.clamp(q.range);
    const months = monthsBetween(range.from, range.to);
    const comparison = comparisonRange(range, q.compare);
    const cmpMonths = comparison ? monthsBetween(comparison.from, comparison.to) : [];
    const requested = q.indicators.length ? q.indicators : ANALYTICS_INDICATOR_CODES;
    const codes = requested.filter((c) => viewer.allowed.has(c));
    const unavailable = requested.filter((c) => !viewer.allowed.has(c));
    const window = [...new Set([...cmpMonths, ...months, today.slice(0, 7)])].sort();
    const context = await this.prepare(tx, viewer, codes, window, today);
    const [targets, labels] = await Promise.all([
      tx.analyticsTarget.findMany({ include: { company: true } }),
      q.breakdown ? this.labels(tx, q.breakdown, q.locale) : Promise.resolve(new Map()),
    ]);
    const shift = (m: string) =>
      q.compare === 'PREVIOUS_YEAR' ? shiftMonths(m, -12) : shiftMonths(m, -months.length);

    const indicators: AnalyticsIndicatorResult[] = [];
    const computed = new Map<AnalyticsIndicatorCode, Computed>();
    for (const code of codes) {
      const def = indicatorDefinition(code);
      const c = await this.prepareIndicator(
        tx,
        context,
        code,
        window,
        today,
        q.filters,
        q.breakdown,
        q.locale,
      );
      computed.set(code, c);
      const snapshot = def.aggregation === 'SNAPSHOT';
      const periodMonths = snapshot ? [today.slice(0, 7)] : months;
      const byMonth = new Map<string, Fact[]>();
      for (const f of c.facts) {
        let list = byMonth.get(f.month);
        if (!list) byMonth.set(f.month, (list = []));
        list.push(f);
      }
      const factsOf = (ms: readonly string[]) => ms.flatMap((m) => byMonth.get(m) ?? []);
      const cur = combine(factsOf(periodMonths), c.spec, periodMonths, c.predicate, c.groupOf);
      const prev =
        comparison && !snapshot
          ? combine(factsOf(cmpMonths), c.spec, cmpMonths, c.predicate, c.groupOf)
          : null;
      const series = snapshot
        ? []
        : months.map((m) => ({
            month: m,
            value: combine(factsOf([m]), c.spec, [m], c.predicate).total.value,
            previous: comparison
              ? combine(factsOf([shift(m)]), c.spec, [shift(m)], c.predicate).total.value
              : null,
          }));
      const topCompany = q.filters.companyIds.length === 1 ? q.filters.companyIds[0]! : null;
      const target = (value: number | null, companyId: string | null) =>
        this.targetResult(targets, code, companyId, value, periodMonths.length);
      let groups: AnalyticsGroup[] | null = null;
      if (c.groupOf && q.breakdown) {
        const keys = new Set([...cur.groups.keys(), ...(prev?.groups.keys() ?? [])]);
        groups = [...keys].map((key) => {
          const g = cur.groups.get(key);
          const p = prev?.groups.get(key) ?? null;
          const value = g?.value ?? null;
          return {
            key,
            label: key === UNKNOWN_GROUP ? '' : (labels.get(key) ?? key),
            value,
            previous: p?.value ?? null,
            delta: delta(value, p?.value ?? null),
            count: g?.count ?? 0,
            currency: g?.currency ?? null,
            target: target(
              value,
              q.breakdown === 'COMPANY' && key !== UNKNOWN_GROUP ? key : topCompany,
            ),
          };
        });
        groups = sortGroups(groups, q.breakdown, labels).slice(0, MAX_GROUPS);
      }
      indicators.push({
        code,
        domain: def.domain,
        unit: def.unit,
        aggregation: def.aggregation,
        better: def.better,
        sensitivity: def.sensitivity,
        decimals: def.decimals,
        value: cur.total.value,
        previous: prev?.total.value ?? null,
        delta: delta(cur.total.value, prev?.total.value ?? null),
        count: cur.total.count,
        currency: cur.total.currency,
        multiCurrency: cur.total.multiCurrency,
        series,
        groups,
        ignoredFilters: c.ignored,
        target: target(cur.total.value, topCompany),
      });
    }
    // Analyses : répartitions de la période (une ou deux dimensions)
    const chartResults: AnalyticsChartResult[] = [];
    const unavailableCharts: AnalyticsChartCode[] = [];
    for (const code of charts) {
      const def = chartDefinition(code);
      const dims = [def.dimension, def.secondary].filter((d): d is AnalyticsDimension => !!d);
      const c = computed.get(def.indicator);
      const second = def.second ? computed.get(def.second) : undefined;
      if (
        !c ||
        (def.second && !second) ||
        (!viewer.sensitiveCovered && dims.some((d) => SENSITIVE_DIMENSIONS.includes(d)))
      ) {
        unavailableCharts.push(code);
        continue;
      }
      const base = {
        code,
        kind: def.kind,
        indicator: def.indicator,
        dimension: def.dimension ?? null,
        secondary: def.secondary ?? null,
      };
      if (!def.dimension) {
        chartResults.push({ ...base, groups: [] });
        continue;
      }
      const first = this.groupFn(def.dimension, context.ancestry, q.filters);
      const next = def.secondary ? this.groupFn(def.secondary, context.ancestry, q.filters) : null;
      const groupOf = (a: Partial<Attributes>) =>
        next
          ? `${first(a) ?? UNKNOWN_GROUP}|${next(a) ?? UNKNOWN_GROUP}`
          : (first(a) ?? UNKNOWN_GROUP);
      const periodMonths =
        indicatorDefinition(def.indicator).aggregation === 'SNAPSHOT'
          ? [today.slice(0, 7)]
          : months;
      const inPeriod = new Set(periodMonths);
      const { groups } = combine(
        c.facts.filter((f) => inPeriod.has(f.month)),
        c.spec,
        periodMonths,
        c.predicate,
        groupOf,
      );
      const names = await this.labels(tx, def.dimension, q.locale);
      const rows = [...groups].map(([key, cell]) => {
        const [k1, k2] = next ? (key.split('|') as [string, string]) : [key, null];
        return {
          key: k1,
          secondaryKey: k2,
          label: k1 === UNKNOWN_GROUP ? '' : (names.get(k1) ?? k1),
          value: cell.value,
          count: cell.count,
          currency: cell.currency,
        };
      });
      chartResults.push({
        ...base,
        groups: sortGroups(rows, def.dimension, names).slice(0, next ? MAX_GROUPS * 4 : MAX_GROUPS),
      });
    }
    return {
      range,
      comparison,
      asOf: lastOf(range.to, today),
      breakdown: q.breakdown,
      indicators,
      unavailable,
      computedAt: new Date().toISOString(),
      ...(charts.length ? { charts: chartResults, unavailableCharts } : {}),
    };
  }

  /** Regroupement selon une dimension (unité : filles de l'unité filtrée, ou racines) */
  private groupFn(
    dimension: AnalyticsDimension,
    ancestry: Ancestry,
    filters: AnalyticsFilters,
  ): (a: Partial<Attributes>) => string | null {
    const root = filters.orgUnitIds.length === 1 ? filters.orgUnitIds[0]! : null;
    return dimension === 'ORG_UNIT'
      ? (a) => orgGroup(ancestry, a.ORG_UNIT ?? null, root)
      : (a) => a[dimension] ?? null;
  }

  // -------------------------------------------------------------------------
  // Exports (Excel, PDF) : le résultat calculé avec les droits de l'utilisateur
  // -------------------------------------------------------------------------
  exportFile(
    input: z.input<typeof analyticsExportSchema>,
  ): Promise<{ content: Buffer; contentType: string; fileName: string }> {
    const e = analyticsExportSchema.parse(input);
    return this.db.run(async (tx) => {
      const viewer = await this.userViewer(tx);
      const result = await this.compute(tx, viewer, e.query);
      const filters = await this.describeFilters(tx, e.query.filters, e.query.locale);
      if (e.query.breakdown)
        filters.push(
          `${DIMENSION_LABELS[e.query.breakdown][e.query.locale]} (${
            { fr: 'répartition', en: 'breakdown', ar: 'التوزيع' }[e.query.locale]
          })`,
        );
      const ctx = { locale: e.query.locale, filters, generatedAt: new Date() };
      const content =
        e.format === 'XLSX'
          ? await renderAnalyticsXlsx(result, ctx)
          : await renderAnalyticsPdf(result, ctx);
      await recordUserAudit(tx, currentTenantActor().tenantId, {
        module: 'analytics',
        action: 'analytics.exported',
        entityType: 'analytics_dashboard',
        after: {
          format: e.format,
          range: result.range,
          indicators: result.indicators.map((i) => i.code),
          restricted: result.indicators.some((i) => i.sensitivity === 'C3'),
        },
      });
      const stamp = `${result.range.from}_${result.range.to}`;
      return e.format === 'XLSX'
        ? {
            content,
            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            fileName: `tableau-de-bord-rh_${stamp}.xlsx`,
          }
        : { content, contentType: 'application/pdf', fileName: `tableau-de-bord-rh_${stamp}.pdf` };
    });
  }

  /** Filtres actifs en clair (« Société : A, B ») pour l'en-tête des exports */
  private async describeFilters(
    tx: TenantTransaction,
    filters: AnalyticsFilters,
    locale: Locale,
  ): Promise<string[]> {
    const out: string[] = [];
    const pairs: [AnalyticsDimension, readonly string[]][] = [
      ['COMPANY', filters.companyIds],
      ['COUNTRY', filters.countryCodes],
      ['ESTABLISHMENT', filters.establishmentIds],
      ['ORG_UNIT', filters.orgUnitIds],
      ['JOB', filters.jobIds],
      ['CONTRACT_TYPE', filters.contractTypeIds],
      ['GENDER', filters.genders],
      ['AGE_BAND', filters.ageBands],
      ['SENIORITY_BAND', filters.seniorityBands],
    ];
    for (const [dimension, values] of pairs) {
      if (!values.length) continue;
      const labels = await this.labels(tx, dimension, locale);
      const names = values.map((v) => labels.get(v) ?? CODE_LABELS[v]?.[locale] ?? v);
      out.push(`${DIMENSION_LABELS[dimension][locale]} : ${names.join(', ')}`);
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Préparation : populations, emplois, structure
  // -------------------------------------------------------------------------
  private async prepare(
    tx: TenantTransaction,
    viewer: Viewer,
    codes: readonly AnalyticsIndicatorCode[],
    window: readonly string[],
    today: string,
  ) {
    const employeeCodes = codes.filter((c) => indicatorDefinition(c).subject === 'EMPLOYEE');
    const permissions = [...new Set(employeeCodes.map((c) => indicatorDefinition(c).permission))];
    const populations = new Map<PermissionCode, Population>();
    for (const p of permissions) populations.set(p, await viewer.population(p));
    const union: Population = [...populations.values()].some((p) => p === 'ALL')
      ? 'ALL'
      : new Set([...populations.values()].flatMap((p) => [...(p as ReadonlySet<string>)]));
    const sensitive = employeeCodes.length ? await viewer.sensitive() : new Set<string>();
    const frames = employeeCodes.length
      ? await this.facts.loadFrames(tx, union, sensitive, window, today)
      : [];
    const ancestry = buildAncestry(
      await tx.orgUnitClosure.findMany({
        select: { ancestorId: true, descendantId: true, depth: true },
      }),
    );
    return { populations, frames, ancestry };
  }

  private async prepareIndicator(
    tx: TenantTransaction,
    context: {
      populations: Map<PermissionCode, Population>;
      frames: EmploymentFrame[];
      ancestry: Ancestry;
    },
    code: AnalyticsIndicatorCode,
    window: string[],
    today: string,
    filters: AnalyticsFilters,
    breakdown: AnalyticsDimension | null,
    locale: Locale,
  ): Promise<Computed> {
    const def = indicatorDefinition(code);
    const population = context.populations.get(def.permission);
    const frames =
      def.subject !== 'EMPLOYEE' || !population
        ? []
        : population === 'ALL'
          ? context.frames
          : context.frames.filter((f) => population.has(f.employeeId));
    const set = await this.facts.facts(code, { tx, months: window, today, frames, locale });
    const applicable = def.dimensions;
    const ignored = activeFilters(filters).filter((d) => !applicable.includes(d));
    const predicate = filterPredicate(filters, context.ancestry, applicable);
    const groupOf =
      breakdown && applicable.includes(breakdown)
        ? this.groupFn(breakdown, context.ancestry, filters)
        : undefined;
    return {
      code,
      facts: set.facts,
      spec: set.spec,
      predicate,
      groupOf,
      ignored,
      frames: new Map(frames.map((f) => [f.id, f])),
      ...(set.subjects ? { subjects: set.subjects } : {}),
    };
  }

  /** Libellés des groupes d'une dimension (les codes — pays, genres, tranches — sont traduits par l'interface) */
  private async labels(
    tx: TenantTransaction,
    dimension: AnalyticsDimension,
    locale: Locale,
  ): Promise<Map<string, string>> {
    switch (dimension) {
      case 'COMPANY': {
        const rows = await tx.company.findMany({
          select: { id: true, legalName: true, tradeName: true },
        });
        return new Map(rows.map((r) => [r.id, r.tradeName ?? r.legalName]));
      }
      case 'ESTABLISHMENT': {
        const rows = await tx.establishment.findMany({ select: { id: true, name: true } });
        return new Map(rows.map((r) => [r.id, r.name]));
      }
      case 'ORG_UNIT':
        return this.unitLabels(tx, locale);
      case 'JOB': {
        const rows = await tx.job.findMany({ select: { id: true, labels: true } });
        return new Map(rows.map((r) => [r.id, labelOf(r.labels, locale)]));
      }
      case 'CONTRACT_TYPE': {
        const rows = await tx.contractType.findMany({ select: { id: true, labels: true } });
        return new Map(rows.map((r) => [r.id, labelOf(r.labels, locale)]));
      }
      case 'TERMINATION_REASON': {
        const rows = await tx.terminationReason.findMany({ select: { id: true, labels: true } });
        return new Map(rows.map((r) => [r.id, labelOf(r.labels, locale)]));
      }
      case 'LEAVE_TYPE': {
        const rows = await tx.leaveType.findMany({ select: { id: true, labels: true } });
        return new Map(rows.map((r) => [r.id, labelOf(r.labels, locale)]));
      }
      case 'TRAINING_DOMAIN': {
        const rows = await tx.trainingDomain.findMany({ select: { id: true, labels: true } });
        return new Map(rows.map((r) => [r.id, labelOf(r.labels, locale)]));
      }
      case 'PIPELINE_STAGE': {
        // Étapes dans l'ordre du processus (ordre conservé par la Map)
        const settings = await tx.recruitmentSettings.findFirst({ select: { stages: true } });
        const stages = (settings?.stages ?? DEFAULT_PIPELINE) as unknown as {
          code: string;
          labels: Prisma.JsonValue;
        }[];
        return new Map(stages.map((st) => [st.code, labelOf(st.labels, locale)]));
      }
      default:
        return new Map();
    }
  }

  private async unitLabels(tx: TenantTransaction, locale: Locale): Promise<Map<string, string>> {
    const today = new Date(`${todayIso()}T00:00:00.000Z`);
    const rows = await tx.orgUnitVersion.findMany({
      where: { validFrom: { lte: today } },
      orderBy: { validFrom: 'asc' },
      select: { orgUnitId: true, labels: true },
    });
    const out = new Map<string, string>();
    for (const r of rows) out.set(r.orgUnitId, labelOf(r.labels, locale));
    return out;
  }

  private targetResult(
    targets: readonly TargetRow[],
    code: AnalyticsIndicatorCode,
    companyId: string | null,
    value: number | null,
    monthCount: number,
  ): AnalyticsIndicatorResult['target'] {
    const row =
      (companyId && targets.find((t) => t.indicator === code && t.companyId === companyId)) ||
      targets.find((t) => t.indicator === code && t.companyId === null);
    if (!row) return null;
    const basis = targetBasis(code);
    const compared =
      value === null ? null : basis === 'MONTH' ? value / Math.max(1, monthCount) : value;
    const t = {
      comparator: row.comparator,
      target: Number(row.target),
      alertThreshold: row.alertThreshold === null ? null : Number(row.alertThreshold),
    };
    return { id: row.id, ...t, basis, compared, status: targetStatus(compared, t) };
  }

  // -------------------------------------------------------------------------
  // Détail d'un chiffre
  // -------------------------------------------------------------------------
  drilldown(input: z.input<typeof analyticsDrilldownSchema>): Promise<AnalyticsDrilldown> {
    const q = analyticsDrilldownSchema.parse(input);
    return this.db.run(async (tx) => {
      const viewer = await this.userViewer(tx);
      if (!viewer.allowed.has(q.indicator))
        throw analyticsViolation('INDICATOR_UNAVAILABLE', 'Indicator not available.', 403);
      const today = todayIso();
      const def = indicatorDefinition(q.indicator);
      const range = this.clamp(q.range);
      const months =
        def.aggregation === 'SNAPSHOT' ? [today.slice(0, 7)] : monthsBetween(range.from, range.to);
      const window = [...new Set([...months, today.slice(0, 7)])].sort();
      const context = await this.prepare(tx, viewer, [q.indicator], window, today);
      const c = await this.prepareIndicator(
        tx,
        context,
        q.indicator,
        window,
        today,
        q.filters,
        q.group?.dimension ?? null,
        q.locale,
      );
      const group = q.group;
      const secondary = group?.secondary
        ? {
            key: group.secondary.key,
            of: this.groupFn(group.secondary.dimension, context.ancestry, q.filters),
          }
        : null;
      const predicate =
        group && c.groupOf
          ? (a: Partial<Attributes>) =>
              c.predicate(a) &&
              (c.groupOf!(a) ?? UNKNOWN_GROUP) === group.key &&
              (!secondary || (secondary.of(a) ?? UNKNOWN_GROUP) === secondary.key)
          : c.predicate;
      const values = contributions(c.facts, c.spec, months, predicate);
      const companies = new Map(
        (await tx.company.findMany({ select: { id: true, legalName: true, tradeName: true } })).map(
          (r) => [r.id, r.tradeName ?? r.legalName],
        ),
      );
      const rows: AnalyticsDrilldownRow[] = [...values].map(([key, v]) => {
        const frame = c.frames.get(key);
        if (frame)
          return {
            id: key,
            kind: 'EMPLOYEE',
            employeeId: frame.employeeId,
            label: frame.name,
            detail: `${frame.employeeNumber} · ${companies.get(frame.companyId) ?? ''}`,
            value: v.value,
            currency: v.currency,
          };
        const s = c.subjects?.get(key);
        return {
          id: key,
          kind: s?.kind ?? 'REQUISITION',
          employeeId: null,
          label: s?.label ?? key,
          detail: s?.detail ?? null,
          value: v.value,
          currency: v.currency,
        };
      });
      rows.sort(
        (a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.label.localeCompare(b.label),
      );
      if (def.sensitivity !== 'C1') {
        const actor = currentTenantActor();
        await recordUserAudit(tx, actor.tenantId, {
          module: 'analytics',
          action: 'analytics.drilldown',
          entityType: 'analytics_indicator',
          after: { indicator: q.indicator, range, rows: rows.length, sensitivity: def.sensitivity },
        });
      }
      return {
        indicator: q.indicator,
        unit: def.unit,
        total: rows.length,
        truncated: rows.length > MAX_ROWS,
        rows: rows.slice(0, MAX_ROWS),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Options des filtres
  // -------------------------------------------------------------------------
  options(locale: Locale): Promise<AnalyticsOptions> {
    return this.db.run(async (tx) => {
      const viewer = await this.userViewer(tx);
      const actor = currentTenantActor();
      const allowed = [...viewer.allowed];
      const orgWide = allowed.some((c) => indicatorDefinition(c).subject !== 'EMPLOYEE');
      const permissions = [
        ...new Set(
          allowed
            .filter((c) => indicatorDefinition(c).subject === 'EMPLOYEE')
            .map((c) => indicatorDefinition(c).permission),
        ),
      ];
      let all = orgWide;
      const employeeIds = new Set<string>();
      for (const p of permissions) {
        const pop = await viewer.population(p);
        if (pop === 'ALL') all = true;
        else for (const id of pop) employeeIds.add(id);
      }
      const companyIds = all
        ? null
        : [
            ...new Set(
              (
                await tx.employment.findMany({
                  where: { employeeId: { in: [...employeeIds] } },
                  select: { companyId: true },
                })
              ).map((e) => e.companyId),
            ),
          ];
      const companyWhere = companyIds ? { id: { in: companyIds } } : {};
      const [companies, establishments, units, closure, jobs, contractTypes, unitLabels] =
        await Promise.all([
          tx.company.findMany({ where: companyWhere, orderBy: { code: 'asc' } }),
          tx.establishment.findMany({
            where: companyIds ? { companyId: { in: companyIds } } : {},
            orderBy: { name: 'asc' },
            select: { id: true, name: true, companyId: true },
          }),
          tx.organizationalUnit.findMany({
            where: companyIds ? { companyId: { in: companyIds } } : {},
            select: { id: true, companyId: true, code: true },
          }),
          tx.orgUnitClosure.findMany({
            select: { ancestorId: true, descendantId: true, depth: true },
          }),
          tx.job.findMany({ where: { isActive: true }, select: { id: true, labels: true } }),
          tx.contractType.findMany({
            where: { isActive: true },
            select: { id: true, labels: true },
          }),
          this.unitLabels(tx, locale),
        ]);
      const depth = new Map<string, number>();
      for (const r of closure)
        depth.set(r.descendantId, Math.max(depth.get(r.descendantId) ?? 0, r.depth));
      const byLabel = <T extends { label: string }>(list: T[]) =>
        list.sort((a, b) => a.label.localeCompare(b.label));
      return {
        companies: companies.map((c) => ({
          id: c.id,
          label: c.tradeName ?? c.legalName,
          countryCode: c.countryCode,
          currency: c.currencyCode,
        })),
        countries: [...new Set(companies.map((c) => c.countryCode))].sort(),
        establishments: establishments.map((e) => ({
          id: e.id,
          label: e.name,
          companyId: e.companyId,
        })),
        orgUnits: units
          .filter((u) => unitLabels.has(u.id))
          .map((u) => ({
            id: u.id,
            label: unitLabels.get(u.id) ?? u.code,
            companyId: u.companyId,
            depth: depth.get(u.id) ?? 0,
          }))
          .sort((a, b) => a.depth - b.depth || a.label.localeCompare(b.label)),
        jobs: byLabel(jobs.map((j) => ({ id: j.id, label: labelOf(j.labels, locale) }))),
        contractTypes: byLabel(
          contractTypes.map((c) => ({ id: c.id, label: labelOf(c.labels, locale) })),
        ),
        indicators: allowed,
        sensitiveFilters: covers(SENSITIVE),
        canManageTargets: actor.capabilities.has('analytics.target:manage'),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Objectifs et seuils
  // -------------------------------------------------------------------------
  listTargets(): Promise<AnalyticsTarget[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.analyticsTarget.findMany({
        include: { company: true },
        orderBy: [{ indicator: 'asc' }, { createdAt: 'asc' }],
      });
      return rows.map(targetDto);
    });
  }

  createTarget(input: z.input<typeof analyticsTargetInputSchema>): Promise<AnalyticsTarget> {
    const t = analyticsTargetInputSchema.parse(input);
    return this.db.run(async (tx) => {
      const actor = currentTenantActor();
      this.assertTargetAllowed(t.indicator);
      if (t.companyId && !(await tx.company.findUnique({ where: { id: t.companyId } })))
        throw new ResourceNotFoundError();
      try {
        const row = await tx.analyticsTarget.create({
          data: {
            tenantId: actor.tenantId,
            indicator: t.indicator,
            companyId: t.companyId,
            comparator: t.comparator,
            target: t.target,
            alertThreshold: t.alertThreshold,
            alertEnabled: t.alertEnabled,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          },
          include: { company: true },
        });
        await this.auditTarget(tx, 'analytics.target_created', row);
        return targetDto(row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw analyticsViolation(
            'TARGET_DUPLICATE',
            'A target already exists for this indicator and company.',
            409,
          );
        throw error;
      }
    });
  }

  updateTarget(
    id: string,
    input: z.input<typeof analyticsTargetInputSchema>,
  ): Promise<AnalyticsTarget> {
    const t = analyticsTargetInputSchema.parse(input);
    return this.db.run(async (tx) => {
      const actor = currentTenantActor();
      const current = await tx.analyticsTarget.findUnique({ where: { id } });
      if (!current) throw new ResourceNotFoundError();
      if (current.indicator !== t.indicator || current.companyId !== t.companyId)
        throw analyticsViolation(
          'TARGET_NOT_ALLOWED',
          'The indicator and company of a target cannot change (create another one).',
        );
      this.assertTargetAllowed(t.indicator);
      const row = await tx.analyticsTarget.update({
        where: { id },
        data: {
          comparator: t.comparator,
          target: t.target,
          alertThreshold: t.alertThreshold,
          alertEnabled: t.alertEnabled,
          updatedBy: actor.userId,
          // Nouvelle règle : la prochaine évaluation repart de zéro
          lastEvaluatedMonth: null,
          lastStatus: null,
          lastValue: null,
        },
        include: { company: true },
      });
      await this.auditTarget(tx, 'analytics.target_updated', row);
      return targetDto(row);
    });
  }

  deleteTarget(id: string): Promise<void> {
    return this.db.run(async (tx) => {
      const row = await tx.analyticsTarget.findUnique({
        where: { id },
        include: { company: true },
      });
      if (!row) throw new ResourceNotFoundError();
      this.assertTargetAllowed(row.indicator as AnalyticsIndicatorCode);
      await tx.analyticsTarget.delete({ where: { id } });
      await this.auditTarget(tx, 'analytics.target_deleted', row);
    });
  }

  /** On ne fixe un objectif que sur un indicateur que l'on peut consulter */
  private assertTargetAllowed(code: AnalyticsIndicatorCode) {
    if (!covers(indicatorDefinition(code).permission))
      throw analyticsViolation(
        'TARGET_NOT_ALLOWED',
        'You cannot set a target on an indicator you cannot view.',
        403,
      );
  }

  private auditTarget(tx: TenantTransaction, action: string, row: TargetRow) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'analytics',
      action,
      entityType: 'analytics_target',
      entityId: row.id,
      after: {
        indicator: row.indicator,
        companyId: row.companyId,
        comparator: row.comparator,
        target: Number(row.target),
        alertThreshold: row.alertThreshold === null ? null : Number(row.alertThreshold),
        alertEnabled: row.alertEnabled,
      },
    });
  }

  // -------------------------------------------------------------------------
  // Vues enregistrées et disposition (personnelles)
  // -------------------------------------------------------------------------
  listViews(): Promise<AnalyticsView[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.analyticsView.findMany({
        where: { userId: currentTenantActor().userId },
        orderBy: { name: 'asc' },
      });
      return rows.map(viewDto);
    });
  }

  saveView(
    id: string | null,
    input: z.input<typeof analyticsViewInputSchema>,
  ): Promise<AnalyticsView> {
    const v = analyticsViewInputSchema.parse(input);
    return this.db.run(async (tx) => {
      const actor = currentTenantActor();
      if (id) {
        const current = await tx.analyticsView.findFirst({ where: { id, userId: actor.userId } });
        if (!current) throw new ResourceNotFoundError();
      }
      if (v.isDefault)
        await tx.analyticsView.updateMany({
          where: { userId: actor.userId, isDefault: true, ...(id ? { id: { not: id } } : {}) },
          data: { isDefault: false },
        });
      const data = {
        name: v.name,
        state: v.state as unknown as Prisma.InputJsonValue,
        isDefault: v.isDefault,
      };
      try {
        const row = id
          ? await tx.analyticsView.update({ where: { id }, data })
          : await tx.analyticsView.create({
              data: { ...data, tenantId: actor.tenantId, userId: actor.userId },
            });
        return viewDto(row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw analyticsViolation('VIEW_DUPLICATE', 'A view with this name already exists.', 409);
        throw error;
      }
    });
  }

  deleteView(id: string): Promise<void> {
    return this.db.run(async (tx) => {
      const deleted = await tx.analyticsView.deleteMany({
        where: { id, userId: currentTenantActor().userId },
      });
      if (!deleted.count) throw new ResourceNotFoundError();
    });
  }

  layout(): Promise<AnalyticsLayout> {
    return this.db.run(async (tx) => {
      const row = await tx.analyticsPreference.findUnique({
        where: {
          tenantId_userId: {
            tenantId: currentTenantActor().tenantId,
            userId: currentTenantActor().userId,
          },
        },
      });
      const parsed = analyticsLayoutSchema.safeParse(row?.layout ?? {});
      return parsed.success ? parsed.data : analyticsLayoutSchema.parse({});
    });
  }

  saveLayout(input: z.input<typeof analyticsLayoutSchema>): Promise<AnalyticsLayout> {
    const layout = analyticsLayoutSchema.parse(input);
    return this.db.run(async (tx) => {
      const { tenantId, userId } = currentTenantActor();
      const json = layout as unknown as Prisma.InputJsonValue;
      await tx.analyticsPreference.upsert({
        where: { tenantId_userId: { tenantId, userId } },
        create: { tenantId, userId, layout: json },
        update: { layout: json },
      });
      return layout;
    });
  }
}

function lastOf(month: string, today: string) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return end < today ? end : today;
}

/**
 * Ordre des groupes : listes fermées dans leur ordre naturel (tranches, genres, notes, cases),
 * étapes dans l'ordre du processus ; sinon valeur décroissante ; « non renseigné » en dernier.
 */
function sortGroups<G extends { key: string; label: string; value: number | null }>(
  groups: G[],
  dimension: AnalyticsDimension,
  names?: ReadonlyMap<string, string>,
): G[] {
  const order =
    DIMENSION_ORDER[dimension] ??
    (dimension === 'PIPELINE_STAGE' && names ? [...names.keys()] : null);
  const rank = (k: string) => {
    const i = order ? order.indexOf(k) : -1;
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return groups.sort((a, b) => {
    if (a.key === UNKNOWN_GROUP && b.key !== UNKNOWN_GROUP) return 1;
    if (b.key === UNKNOWN_GROUP && a.key !== UNKNOWN_GROUP) return -1;
    if (order) return rank(a.key) - rank(b.key);
    return (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.label.localeCompare(b.label);
  });
}

export function targetDto(row: TargetRow): AnalyticsTarget {
  return {
    id: row.id,
    indicator: row.indicator as AnalyticsIndicatorCode,
    companyId: row.companyId,
    companyName: row.company ? (row.company.tradeName ?? row.company.legalName) : null,
    comparator: row.comparator,
    target: Number(row.target),
    alertThreshold: row.alertThreshold === null ? null : Number(row.alertThreshold),
    alertEnabled: row.alertEnabled,
    basis: targetBasis(row.indicator as AnalyticsIndicatorCode),
    lastEvaluatedMonth: row.lastEvaluatedMonth,
    lastStatus: row.lastStatus,
    lastValue: row.lastValue === null ? null : Number(row.lastValue),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function viewDto(row: Prisma.AnalyticsViewGetPayload<object>): AnalyticsView {
  const state = analyticsViewStateSchema.safeParse(row.state);
  return {
    id: row.id,
    name: row.name,
    state: state.success
      ? state.data
      : analyticsViewStateSchema.parse({ preset: 'LAST_12_MONTHS' }),
    isDefault: row.isDefault,
    updatedAt: row.updatedAt.toISOString(),
  };
}
