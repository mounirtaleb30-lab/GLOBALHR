import {
  CUSTOM_FIELD_PREFIX,
  ErrorCode,
  type PermissionCode,
  REPORT_DATASETS,
  type Report,
  type ReportCatalog,
  type ReportDataset,
  type ReportDefinition,
  type ReportFieldDefinition,
  type ReportFieldType,
  type ReportResult,
  type ReportRule,
  datasetDefinition,
  definitionIssues,
  isCustomField,
  matchesFilter,
  pivotRows,
  reportDefinitionSchema,
  reportExportSchema,
  reportInputSchema,
  reportPeriodRange,
  reportScheduleInputSchema,
  reportSensitivity,
  sortRows,
  summarize,
  usedFields,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { DomainError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { employeeWhere } from '../employee/index.js';
import { renderReportXlsx } from './report-export.js';
import { MAX_SOURCE_ROWS, type Population, ReportDatasets } from './report-datasets.js';
import { nextRun, validTimezone } from './report-schedule.js';

export const reportViolation = (rule: ReportRule, message: string, status = 422) =>
  new DomainError(ErrorCode.REPORT_VIOLATION, status, message, [{ path: '', code: rule, message }]);

const VIEW = 'report.shared:read' as const;
const DESIGN = 'report.definition:manage' as const;
const SENSITIVE = 'employee.record:read_sensitive' as const;
const RESTRICTED = 'employee.record:read_restricted' as const;
/** Lignes affichées à l'écran (l'export Excel va jusqu'au plafond de la source) */
export const PREVIEW_ROWS = 1000;
/** Données personnelles C2 du dossier (au-delà de la permission de la source) */
const PERSONAL_C2 = new Set([
  'GENDER',
  'AGE',
  'BIRTH_DATE',
  'NEXT_BIRTHDAY',
  'NATIONALITY',
  'MARITAL_STATUS',
  'PERSONAL_EMAIL',
  'PERSONAL_PHONE',
]);
type Locale = 'fr' | 'en' | 'ar';
type ReportRowWithRelations = Prisma.ReportGetPayload<{
  include: {
    shares: { include: { role: true } };
    schedule: true;
    owner: { select: { id: true; displayName: true } };
  };
}>;
const include = {
  shares: { include: { role: true } },
  schedule: true,
  owner: { select: { id: true, displayName: true } },
} as const;
const labelOf = (labels: Prisma.JsonValue, locale: Locale, fallback = '') => {
  const l = (labels ?? {}) as Record<string, string>;
  return l[locale] ?? l['fr'] ?? Object.values(l)[0] ?? fallback;
};
const todayIso = () => new Date().toISOString().slice(0, 10);

/** Calculateur : qui calcule (droits, langue) */
interface Viewer {
  tenantId: string;
  userId: string;
  locale: Locale;
  has(permission: PermissionCode): boolean;
  population(permission: PermissionCode): Promise<Population>;
}

/**
 * Rapports personnalisés (ADR-078) : définitions sur la couche sémantique, calculées à chaque
 * ouverture avec les droits de la personne qui l'ouvre ; partage avec des rôles ; envois
 * programmés (notification avec lien, jamais de données) ; export Excel journalisé.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly datasets: ReportDatasets,
    private readonly capabilities: CapabilityService,
  ) {}

  // -------------------------------------------------------------------------
  // Droits
  // -------------------------------------------------------------------------
  private async viewer(tx: TenantTransaction): Promise<Viewer> {
    const actor = currentTenantActor();
    const user = await tx.user.findUnique({
      where: { id: actor.userId },
      select: { locale: true },
    });
    const cache = new Map<PermissionCode, Promise<Population>>();
    return {
      tenantId: actor.tenantId,
      userId: actor.userId,
      locale: (['fr', 'en', 'ar'].includes(user?.locale ?? '') ? user!.locale : 'fr') as Locale,
      has: (p) => actor.capabilities.has(p),
      population: (permission) => {
        let p = cache.get(permission);
        if (!p) {
          p = (async (): Promise<Population> => {
            if (!actor.capabilities.has(permission)) return new Set();
            const where = await employeeWhere(tx, permission);
            if (!where) return new Set();
            if (Object.keys(where).length === 0) return 'ALL';
            const rows = await tx.employee.findMany({ where, select: { id: true } });
            return new Set(rows.map((r) => r.id));
          })();
          cache.set(permission, p);
        }
        return p;
      },
    };
  }

  private assertCanView() {
    const caps = currentTenantActor().capabilities;
    if (!caps.has(VIEW) && !caps.has(DESIGN))
      throw new DomainError(ErrorCode.FORBIDDEN, 403, 'Reports are not available to you.');
  }

  private async datasetAvailable(
    tenantId: string,
    has: (p: PermissionCode) => boolean,
    d: ReportDataset,
  ) {
    const def = datasetDefinition(d);
    const modules = await this.capabilities.modules(tenantId);
    return (!def.module || modules.has(def.module)) && has(def.permission);
  }

  /** Champs personnalisés du dossier (clés compatibles avec la couche sémantique) */
  private async customFields(
    tx: TenantTransaction,
  ): Promise<{ map: Map<string, ReportFieldDefinition>; labels: Map<string, Prisma.JsonValue> }> {
    const rows = await tx.customField.findMany({
      where: { entityType: 'EMPLOYEE', isActive: true },
      select: { key: true, labels: true, fieldType: true, sensitivity: true, options: true },
      orderBy: { position: 'asc' },
    });
    const map = new Map<string, ReportFieldDefinition>();
    const labels = new Map<string, Prisma.JsonValue>();
    const types: Record<string, ReportFieldType> = {
      TEXT: 'TEXT',
      NUMBER: 'NUMBER',
      DATE: 'DATE',
      BOOLEAN: 'BOOLEAN',
      SELECT: 'TEXT',
      MULTI_SELECT: 'TEXT',
      COMPUTED: 'TEXT',
    };
    for (const r of rows) {
      if (!/^[a-z][a-z0-9_]{0,49}$/.test(r.key)) continue;
      const code = `${CUSTOM_FIELD_PREFIX}${r.key}`;
      map.set(code, {
        type: types[r.fieldType] ?? 'TEXT',
        sensitivity: r.sensitivity === 'C3' ? 'C3' : r.sensitivity === 'C2' ? 'C2' : 'C1',
      });
      labels.set(code, r.labels);
    }
    return { map, labels };
  }

  // -------------------------------------------------------------------------
  // Catalogue (concepteur)
  // -------------------------------------------------------------------------
  catalog(): Promise<ReportCatalog> {
    return this.db.run(async (tx) => {
      this.assertCanView();
      const viewer = await this.viewer(tx);
      const { map, labels } = await this.customFields(tx);
      const datasets: ReportCatalog['datasets'] = [];
      const sensitive = viewer.has(SENSITIVE);
      const restricted = viewer.has(RESTRICTED);
      for (const code of REPORT_DATASETS) {
        if (!(await this.datasetAvailable(viewer.tenantId, viewer.has, code))) continue;
        const def = datasetDefinition(code);
        const fields: ReportCatalog['datasets'][number]['fields'] = [];
        for (const [f, d] of Object.entries(def.fields)) {
          if (PERSONAL_C2.has(f) && !sensitive) continue;
          fields.push({
            code: f,
            type: d.type,
            sensitivity: d.sensitivity,
            values: d.values ? [...d.values] : null,
            labels: null,
          });
        }
        if (def.employee)
          for (const [f, d] of map) {
            if ((d.sensitivity === 'C2' && !sensitive) || (d.sensitivity === 'C3' && !restricted))
              continue;
            fields.push({
              code: f,
              type: d.type,
              sensitivity: d.sensitivity,
              values: null,
              labels: (labels.get(f) ?? {}) as Record<string, string>,
            });
          }
        datasets.push({ code, fields });
      }
      const roles = viewer.has(DESIGN)
        ? (
            await tx.role.findMany({
              where: { isActive: true },
              select: { id: true, code: true, labels: true },
              orderBy: { code: 'asc' },
            })
          ).map((r) => ({ id: r.id, label: labelOf(r.labels, viewer.locale, r.code) }))
        : [];
      return { datasets, roles, canDesign: viewer.has(DESIGN) };
    });
  }

  // -------------------------------------------------------------------------
  // Rapports
  // -------------------------------------------------------------------------
  private async myRoleIds(tx: TenantTransaction, userId: string): Promise<Set<string>> {
    const now = new Date(`${todayIso()}T00:00:00.000Z`);
    const rows = await tx.userRoleAssignment.findMany({
      where: {
        userId,
        status: 'ACTIVE',
        validFrom: { lte: now },
        OR: [{ validTo: null }, { validTo: { gt: now } }],
      },
      select: { roleId: true },
    });
    return new Set(rows.map((r) => r.roleId));
  }

  private async visibleReport(tx: TenantTransaction, viewer: Viewer, id: string) {
    const row = await tx.report.findUnique({ where: { id }, include });
    if (!row) throw new ResourceNotFoundError();
    if (row.ownerId === viewer.userId) return row;
    const roles = await this.myRoleIds(tx, viewer.userId);
    if (viewer.has(VIEW) && row.shares.some((s) => roles.has(s.roleId))) return row;
    throw new ResourceNotFoundError();
  }

  private async toDto(viewer: Viewer, row: ReportRowWithRelations): Promise<Report> {
    const definition = reportDefinitionSchema.parse(row.definition);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      definition,
      owner: { id: row.owner.id, name: row.owner.displayName ?? '' },
      sharedRoles: row.shares.map((s) => ({
        id: s.roleId,
        label: labelOf(s.role.labels, viewer.locale, s.role.code),
      })),
      isOwner: row.ownerId === viewer.userId,
      templateCode: row.templateCode,
      schedule: row.schedule
        ? {
            frequency: row.schedule.frequency,
            weekday: row.schedule.weekday,
            monthDay: row.schedule.monthDay,
            hour: row.schedule.hour,
            timezone: row.schedule.timezone,
            includeShared: row.schedule.includeShared,
            isActive: row.schedule.isActive,
            lastRunAt: row.schedule.lastRunAt?.toISOString() ?? null,
            nextRunAt: row.schedule.nextRunAt?.toISOString() ?? null,
          }
        : null,
      sensitivity: reportSensitivity(definition),
      accessible: await this.datasetAvailable(viewer.tenantId, viewer.has, definition.dataset),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  list(): Promise<Report[]> {
    return this.db.run(async (tx) => {
      this.assertCanView();
      const viewer = await this.viewer(tx);
      const roles = viewer.has(VIEW) ? [...(await this.myRoleIds(tx, viewer.userId))] : [];
      const rows = await tx.report.findMany({
        where: {
          OR: [{ ownerId: viewer.userId }, { shares: { some: { roleId: { in: roles } } } }],
        },
        include,
        orderBy: { name: 'asc' },
      });
      return Promise.all(rows.map((r) => this.toDto(viewer, r)));
    });
  }

  get(id: string): Promise<Report> {
    return this.db.run(async (tx) => {
      this.assertCanView();
      const viewer = await this.viewer(tx);
      return this.toDto(viewer, await this.visibleReport(tx, viewer, id));
    });
  }

  save(id: string | null, input: z.input<typeof reportInputSchema>): Promise<Report> {
    const r = reportInputSchema.parse(input);
    return this.db.run(async (tx) => {
      const viewer = await this.viewer(tx);
      if (!viewer.has(DESIGN))
        throw new DomainError(ErrorCode.FORBIDDEN, 403, 'You cannot design reports.');
      const { map } = await this.customFields(tx);
      const issues = definitionIssues(r.definition, map);
      if (issues.length)
        throw reportViolation(
          'INVALID_DEFINITION',
          `Invalid report definition: ${issues.join(', ')}`,
        );
      if (!(await this.datasetAvailable(viewer.tenantId, viewer.has, r.definition.dataset)))
        throw reportViolation('DATASET_UNAVAILABLE', 'You cannot read this data source.', 403);
      const roles = r.sharedRoleIds.length
        ? await tx.role.findMany({ where: { id: { in: r.sharedRoleIds } }, select: { id: true } })
        : [];
      if (roles.length !== new Set(r.sharedRoleIds).size) throw new ResourceNotFoundError();
      if (id) {
        const current = await tx.report.findUnique({ where: { id } });
        if (!current) throw new ResourceNotFoundError();
        if (current.ownerId !== viewer.userId)
          throw reportViolation('NOT_OWNER', 'Only the owner can change a report.', 403);
      }
      const data = {
        name: r.name,
        description: r.description,
        definition: r.definition as unknown as Prisma.InputJsonValue,
      };
      try {
        const row = id
          ? await tx.report.update({ where: { id }, data })
          : await tx.report.create({
              data: {
                ...data,
                tenantId: viewer.tenantId,
                ownerId: viewer.userId,
                templateCode: r.templateCode,
              },
            });
        await tx.reportShare.deleteMany({ where: { reportId: row.id } });
        if (r.sharedRoleIds.length)
          await tx.reportShare.createMany({
            data: [...new Set(r.sharedRoleIds)].map((roleId) => ({
              tenantId: viewer.tenantId,
              reportId: row.id,
              roleId,
            })),
          });
        await recordUserAudit(tx, viewer.tenantId, {
          module: 'reports',
          action: id ? 'report.updated' : 'report.created',
          entityType: 'report',
          entityId: row.id,
          after: {
            name: r.name,
            dataset: r.definition.dataset,
            mode: r.definition.mode,
            sharedRoleIds: r.sharedRoleIds,
            sensitivity: reportSensitivity(r.definition, map),
          },
        });
        return this.toDto(
          viewer,
          await tx.report.findUniqueOrThrow({ where: { id: row.id }, include }),
        );
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw reportViolation('NAME_TAKEN', 'You already have a report with this name.', 409);
        throw error;
      }
    });
  }

  remove(id: string): Promise<void> {
    return this.db.run(async (tx) => {
      const viewer = await this.viewer(tx);
      const row = await tx.report.findUnique({ where: { id } });
      if (!row) throw new ResourceNotFoundError();
      if (row.ownerId !== viewer.userId)
        throw reportViolation('NOT_OWNER', 'Only the owner can delete a report.', 403);
      await tx.report.delete({ where: { id } });
      await recordUserAudit(tx, viewer.tenantId, {
        module: 'reports',
        action: 'report.deleted',
        entityType: 'report',
        entityId: id,
        after: { name: row.name },
      });
    });
  }

  // -------------------------------------------------------------------------
  // Calcul
  // -------------------------------------------------------------------------
  run(id: string): Promise<ReportResult> {
    return this.db.run(async (tx) => {
      this.assertCanView();
      const viewer = await this.viewer(tx);
      const row = await this.visibleReport(tx, viewer, id);
      const definition = reportDefinitionSchema.parse(row.definition);
      return this.compute(tx, viewer, definition, PREVIEW_ROWS, row.id);
    });
  }

  preview(definition: ReportDefinition): Promise<ReportResult> {
    return this.db.run(async (tx) => {
      const viewer = await this.viewer(tx);
      if (!viewer.has(DESIGN))
        throw new DomainError(ErrorCode.FORBIDDEN, 403, 'You cannot design reports.');
      return this.compute(tx, viewer, definition, PREVIEW_ROWS, null);
    });
  }

  exportFile(
    id: string,
    input: z.input<typeof reportExportSchema>,
  ): Promise<{ content: Buffer; fileName: string }> {
    const { labels } = reportExportSchema.parse(input);
    return this.db.run(async (tx) => {
      this.assertCanView();
      const viewer = await this.viewer(tx);
      const row = await this.visibleReport(tx, viewer, id);
      const definition = reportDefinitionSchema.parse(row.definition);
      const result = await this.compute(tx, viewer, definition, MAX_SOURCE_ROWS, null);
      const content = await renderReportXlsx(result, labels, row.name, viewer.locale === 'ar');
      await recordUserAudit(tx, viewer.tenantId, {
        module: 'reports',
        action: 'report.exported',
        entityType: 'report',
        entityId: row.id,
        after: { rows: result.sourceRows, sensitivity: result.sensitivity },
      });
      const safe = row.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 60) || 'rapport';
      return { content, fileName: `${safe}_${todayIso()}.xlsx` };
    });
  }

  private async compute(
    tx: TenantTransaction,
    viewer: Viewer,
    d: ReportDefinition,
    limit: number,
    auditId: string | null,
  ): Promise<ReportResult> {
    const { map } = await this.customFields(tx);
    const issues = definitionIssues(d, map);
    if (issues.length)
      throw reportViolation(
        'INVALID_DEFINITION',
        `Invalid report definition: ${issues.join(', ')}`,
      );
    if (!(await this.datasetAvailable(viewer.tenantId, viewer.has, d.dataset)))
      throw reportViolation('DATASET_UNAVAILABLE', 'You cannot read this data source.', 403);
    const def = datasetDefinition(d.dataset);
    const fields = usedFields(d);
    const custom = new Map([...map].filter(([code]) => fields.includes(code)));
    const today = todayIso();
    // Population : dossiers accessibles avec la permission de la source, réduite aux dossiers
    // dont on peut lire les données personnelles (C2) ou restreintes (C3) si le rapport en cite
    let population: Population = def.employee ? await viewer.population(def.permission) : 'ALL';
    const needs = (code: string) => {
      if (PERSONAL_C2.has(code)) return SENSITIVE;
      if (isCustomField(code)) {
        const s = map.get(code)?.sensitivity;
        return s === 'C3' ? RESTRICTED : s === 'C2' ? SENSITIVE : null;
      }
      return null;
    };
    for (const permission of new Set(fields.map(needs).filter((p): p is typeof SENSITIVE => !!p))) {
      if (!viewer.has(permission))
        throw reportViolation(
          'SENSITIVE_DATA',
          'This report uses personal data you cannot read.',
          403,
        );
      const allowed = await viewer.population(permission);
      if (allowed !== 'ALL')
        population =
          population === 'ALL' ? allowed : new Set([...population].filter((x) => allowed.has(x)));
    }
    const period = def.periodField ? reportPeriodRange(d.period, today) : null;
    const source = await this.datasets.rows(d.dataset, {
      tx,
      population,
      today,
      period,
      activeOnly: d.population === 'ACTIVE',
      locale: viewer.locale,
      custom,
      maxRows: MAX_SOURCE_ROWS,
    });
    const filtered = sortRows(
      source.filter((row) => d.filters.every((x) => matchesFilter(row, x, today))),
      d.sort,
    );
    const sensitivity = reportSensitivity(d, map);
    const base = {
      dataset: d.dataset,
      mode: d.mode,
      sourceRows: filtered.length,
      period,
      sensitivity,
      computedAt: new Date().toISOString(),
    };
    let result: ReportResult;
    if (d.mode === 'LIST') {
      result = {
        ...base,
        columns: d.columns.map((field) => ({ field, fn: null })),
        rows: filtered.slice(0, limit).map((row) => d.columns.map((c) => row[c] ?? null)),
        truncated: filtered.length > limit,
        totals: null,
        pivot: null,
      };
    } else if (d.mode === 'SUMMARY') {
      const s = summarize(filtered, d.groupBy, d.measures);
      result = {
        ...base,
        columns: [
          ...d.groupBy.map((field) => ({ field, fn: null })),
          ...d.measures.map((m) => ({ field: m.field, fn: m.fn })),
        ],
        rows: s.groups.slice(0, limit).map((g) => [...g.keys, ...g.values]),
        truncated: s.groups.length > limit,
        totals: s.totals,
        pivot: null,
      };
    } else {
      const p = pivotRows(filtered, d.pivot!);
      result = {
        ...base,
        columns: [],
        rows: [],
        truncated: false,
        totals: null,
        pivot: p,
      };
    }
    if (sensitivity !== 'C1' && auditId)
      await recordUserAudit(tx, viewer.tenantId, {
        module: 'reports',
        action: 'report.run',
        entityType: 'report',
        entityId: auditId,
        after: { dataset: d.dataset, rows: filtered.length, sensitivity },
      });
    return result;
  }

  // -------------------------------------------------------------------------
  // Programmation (lien sécurisé)
  // -------------------------------------------------------------------------
  schedule(id: string, input: z.input<typeof reportScheduleInputSchema>): Promise<Report> {
    const s = reportScheduleInputSchema.parse(input);
    return this.db.run(async (tx) => {
      const viewer = await this.viewer(tx);
      if (!viewer.has(DESIGN))
        throw new DomainError(ErrorCode.FORBIDDEN, 403, 'You cannot schedule reports.');
      const row = await tx.report.findUnique({ where: { id } });
      if (!row) throw new ResourceNotFoundError();
      if (row.ownerId !== viewer.userId)
        throw reportViolation('NOT_OWNER', 'Only the owner can schedule a report.', 403);
      const owner = await tx.user.findUnique({
        where: { id: viewer.userId },
        select: { timezone: true },
      });
      const timezone = validTimezone(owner?.timezone);
      const rule = {
        frequency: s.frequency,
        weekday: s.frequency === 'WEEKLY' ? s.weekday : null,
        monthDay: s.frequency === 'MONTHLY' ? s.monthDay : null,
        hour: s.hour,
        timezone,
      };
      const data = {
        ...rule,
        includeShared: s.includeShared,
        isActive: s.isActive,
        nextRunAt: s.isActive ? nextRun(rule, new Date()) : null,
      };
      await tx.reportSchedule.upsert({
        where: { tenantId_reportId: { tenantId: viewer.tenantId, reportId: id } },
        create: { ...data, tenantId: viewer.tenantId, reportId: id },
        update: data,
      });
      await recordUserAudit(tx, viewer.tenantId, {
        module: 'reports',
        action: 'report.scheduled',
        entityType: 'report',
        entityId: id,
        after: { ...rule, includeShared: s.includeShared, isActive: s.isActive },
      });
      return this.toDto(viewer, await tx.report.findUniqueOrThrow({ where: { id }, include }));
    });
  }

  unschedule(id: string): Promise<void> {
    return this.db.run(async (tx) => {
      const viewer = await this.viewer(tx);
      const row = await tx.report.findUnique({ where: { id } });
      if (!row) throw new ResourceNotFoundError();
      if (row.ownerId !== viewer.userId)
        throw reportViolation('NOT_OWNER', 'Only the owner can change a schedule.', 403);
      await tx.reportSchedule.deleteMany({ where: { reportId: id } });
    });
  }
}
