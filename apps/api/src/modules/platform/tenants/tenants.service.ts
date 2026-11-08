import {
  ErrorCode,
  type ProvisionResult,
  type ProvisionTenant,
  type Tenant,
  type TenantModule,
} from '@ghr/contracts';
import { Prisma, setTenantContext } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import type { tenantListQuerySchema, updateTenantSchema } from '@ghr/contracts';
import { CapabilityService } from '../../../core/authorization/capability.service.js';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import {
  BusinessRuleError,
  ConflictError,
  ResourceNotFoundError,
} from '../../../core/errors/domain-error.js';
import { TenantAdminsService } from '../admins/tenant-admins.service.js';
import {
  type TenantAction,
  moduleToggleBlockers,
  nextTenantStatus,
  resolveInitialModules,
} from '../domain/tenant-rules.js';
import { currentPlatformActor } from '../shared/actor.js';
import { type CursorPage, cursorArgs, dayToDate, iso, toCursorPage } from '../shared/pagination.js';
import { PlatformAuditService } from '../shared/platform-audit.service.js';
import { PlatformSettingsService } from '../shared/platform-settings.service.js';
import { SYSTEM_ROLE_PERMISSIONS } from '@ghr/contracts';
import { SYSTEM_ROLES, TENANT_ADMIN_ROLE } from '../shared/system-roles.js';
import { emitTenantEvent, recordTenantAudit } from '../shared/tenant-audit.js';

const tenantSelect = {
  id: true,
  clientId: true,
  slug: true,
  name: true,
  environment: true,
  status: true,
  defaultLocale: true,
  defaultTimezone: true,
  defaultCurrency: true,
  suspensionReason: true,
  activatedAt: true,
  suspendedAt: true,
  archivedAt: true,
  createdAt: true,
  client: { select: { name: true } },
} satisfies Prisma.TenantSelect;

type TenantRow = Prisma.TenantGetPayload<{ select: typeof tenantSelect }>;

const TRANSITION_EVENTS: Record<TenantAction, string> = {
  suspend: 'Tenant.Suspended',
  reactivate: 'Tenant.Reactivated',
  archive: 'Tenant.Archived',
};

export function toTenantDto(t: TenantRow): Tenant {
  return {
    id: t.id,
    clientId: t.clientId,
    clientName: t.client.name,
    slug: t.slug,
    name: t.name,
    environment: t.environment,
    status: t.status,
    defaultLocale: t.defaultLocale,
    defaultTimezone: t.defaultTimezone,
    defaultCurrency: t.defaultCurrency,
    suspensionReason: t.suspensionReason,
    activatedAt: iso(t.activatedAt),
    suspendedAt: iso(t.suspendedAt),
    archivedAt: iso(t.archivedAt),
    createdAt: t.createdAt.toISOString(),
  };
}

@Injectable()
export class TenantsService {
  constructor(
    private readonly db: PlatformPrismaService,
    private readonly audit: PlatformAuditService,
    private readonly settings: PlatformSettingsService,
    private readonly admins: TenantAdminsService,
    private readonly capabilities: CapabilityService,
  ) {}

  private get prisma() {
    return this.db.client;
  }

  async list(query: z.infer<typeof tenantListQuerySchema>): Promise<CursorPage<Tenant>> {
    const rows = await this.prisma.tenant.findMany({
      ...cursorArgs(query, 'createdAt'),
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.q
          ? {
              OR: [
                { name: { contains: query.q, mode: 'insensitive' } },
                { slug: { contains: query.q.toLowerCase() } },
              ],
            }
          : {}),
      },
      select: tenantSelect,
    });
    return toCursorPage(rows, query.limit, toTenantDto);
  }

  async get(id: string): Promise<Tenant> {
    const row = await this.prisma.tenant.findUnique({ where: { id }, select: tenantSelect });
    if (!row) throw new ResourceNotFoundError();
    return toTenantDto(row);
  }

  /**
   * Provisioning ATOMIQUE d'un tenant : soit tout est créé, soit rien.
   *  plateforme : tenant, licence, modules
   *  tenant     : politique de sécurité, rôles système, administrateur invité, audit, événements
   */
  async provision(input: ProvisionTenant): Promise<ProvisionResult> {
    const settings = await this.settings.all();
    const catalog = await this.prisma.module.findMany({
      select: { code: true, dependsOn: true, isCore: true },
    });
    const resolution = resolveInitialModules(catalog, input.modules);
    if (resolution.unknown.length) {
      throw new BusinessRuleError(
        ErrorCode.MODULE_DEPENDENCY_VIOLATION,
        `Unknown modules: ${resolution.unknown.join(', ')}.`,
      );
    }
    if (resolution.missingDependencies.length) {
      throw new BusinessRuleError(
        ErrorCode.MODULE_DEPENDENCY_VIOLATION,
        `Missing module dependencies: ${resolution.missingDependencies.join(', ')}.`,
      );
    }
    const client = await this.prisma.client.findUnique({
      where: { id: input.clientId },
      select: { status: true },
    });
    if (!client) throw new ResourceNotFoundError('Client not found.');
    if (client.status !== 'ACTIVE') {
      throw new BusinessRuleError(
        ErrorCode.INVALID_STATE_TRANSITION,
        'Tenants cannot be created for an inactive client.',
      );
    }

    const tenantId = uuidv7();
    const locale = input.defaultLocale ?? settings['tenancy.defaultLocale'];
    const now = new Date();

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const tenant = await tx.tenant.create({
            data: {
              id: tenantId,
              clientId: input.clientId,
              slug: input.slug,
              name: input.name,
              environment: input.environment,
              status: 'ACTIVE',
              activatedAt: now,
              defaultLocale: locale,
              defaultTimezone: input.defaultTimezone ?? settings['tenancy.defaultTimezone'],
              defaultCurrency: input.defaultCurrency ?? settings['tenancy.defaultCurrency'],
            },
            select: tenantSelect,
          });
          await tx.license.create({
            data: {
              tenantId,
              plan: input.license.plan,
              startsOn: dayToDate(input.license.startsOn),
              endsOn: input.license.endsOn ? dayToDate(input.license.endsOn) : null,
              maxEmployees: input.license.maxEmployees,
              maxUsers: input.license.maxUsers,
            },
          });
          await tx.tenantModule.createMany({
            data: resolution.modules.map((moduleCode) => ({
              tenantId,
              moduleCode,
              enabled: true,
              enabledAt: now,
            })),
          });

          // ---- Données du nouveau tenant : contexte RLS du tenant ----
          await setTenantContext(tx, { tenantId });
          await tx.securityPolicy.create({
            data: {
              tenantId,
              passwordMinLength: settings['security.defaultPasswordMinLength'],
              lockoutThreshold: settings['security.defaultLockoutThreshold'],
              requireMfaForAll: settings['security.defaultRequireMfaForAll'],
            },
            select: { tenantId: true },
          });
          const roleIds = new Map(SYSTEM_ROLES.map((r) => [r.code, uuidv7()]));
          await tx.role.createMany({
            data: SYSTEM_ROLES.map((r) => ({
              id: roleIds.get(r.code)!,
              tenantId,
              code: r.code,
              labels: r.labels,
              isSystem: true,
              isPrivileged: r.privileged,
            })),
          });
          await tx.rolePermission.createMany({
            data: SYSTEM_ROLES.flatMap((r) =>
              (SYSTEM_ROLE_PERMISSIONS[r.code] ?? []).map((permissionCode) => ({
                tenantId,
                roleId: roleIds.get(r.code)!,
                permissionCode,
              })),
            ),
          });
          const invitation = await this.admins.inviteInTransaction(tx, {
            tenantId,
            tenantSlug: input.slug,
            locale,
            admin: input.admin,
            ttlHours: settings['invitations.ttlHours'],
            adminRoleId: roleIds.get(TENANT_ADMIN_ROLE)!,
          });
          await recordTenantAudit(tx, {
            tenantId,
            action: 'tenant.provisioned',
            entityType: 'tenant',
            entityId: tenantId,
            after: { modules: resolution.modules, roles: SYSTEM_ROLES.map((r) => r.code) },
          });
          await emitTenantEvent(tx, {
            tenantId,
            aggregateType: 'tenant',
            aggregateId: tenantId,
            eventType: 'Tenant.Provisioned',
            payload: { tenantId, slug: input.slug, modules: resolution.modules },
          });
          await this.audit.record(
            {
              action: 'tenant.provision',
              outcome: 'SUCCESS',
              entityType: 'tenant',
              entityId: tenantId,
              tenantId,
              after: {
                slug: input.slug,
                name: input.name,
                modules: resolution.modules,
                license: input.license,
                admin: input.admin.email,
              },
            },
            tx,
          );
          return { tenant: toTenantDto(tenant), invitation };
        },
        { timeout: 30_000 },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictError(
          'This tenant identifier is already used.',
          ErrorCode.SLUG_ALREADY_EXISTS,
        );
      }
      throw error;
    }
  }

  async update(id: string, patch: z.infer<typeof updateTenantSchema>): Promise<Tenant> {
    const before = await this.get(id);
    if (before.status === 'ARCHIVED') {
      throw new BusinessRuleError(
        ErrorCode.INVALID_STATE_TRANSITION,
        'An archived tenant cannot be modified.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.tenant.update({ where: { id }, data: patch, select: tenantSelect });
      await this.audit.record(
        {
          action: 'tenant.update',
          outcome: 'SUCCESS',
          entityType: 'tenant',
          entityId: id,
          tenantId: id,
          before,
          after: patch,
        },
        tx,
      );
      return toTenantDto(row);
    });
  }

  async transition(id: string, action: TenantAction, reason?: string): Promise<Tenant> {
    const before = await this.get(id);
    const next = nextTenantStatus(before.status, action);
    if (!next) {
      throw new BusinessRuleError(
        ErrorCode.INVALID_STATE_TRANSITION,
        `Cannot ${action} a tenant in status ${before.status}.`,
      );
    }
    const now = new Date();
    const data: Prisma.TenantUpdateInput =
      action === 'suspend'
        ? { status: next, suspendedAt: now, suspensionReason: reason ?? null }
        : action === 'reactivate'
          ? { status: next, suspendedAt: null, suspensionReason: null }
          : { status: next, archivedAt: now };

    return this.prisma.$transaction(async (tx) => {
      // Mise à jour conditionnelle sur l'état lu : deux opérations concurrentes ne se chevauchent pas
      const changed = await tx.tenant.updateMany({ where: { id, status: before.status }, data });
      if (changed.count !== 1) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'The tenant status changed meanwhile. Please retry.',
          409,
        );
      }
      await setTenantContext(tx, { tenantId: id });
      await recordTenantAudit(tx, {
        tenantId: id,
        action: `tenant.${action}`,
        entityType: 'tenant',
        entityId: id,
        after: { status: next, reason },
      });
      await emitTenantEvent(tx, {
        tenantId: id,
        aggregateType: 'tenant',
        aggregateId: id,
        eventType: TRANSITION_EVENTS[action],
        payload: { tenantId: id, status: next },
      });
      await this.audit.record(
        {
          action: `tenant.${action}`,
          outcome: 'SUCCESS',
          entityType: 'tenant',
          entityId: id,
          tenantId: id,
          before: { status: before.status },
          after: { status: next, reason },
        },
        tx,
      );
      const row = await tx.tenant.findUniqueOrThrow({ where: { id }, select: tenantSelect });
      return toTenantDto(row);
    });
  }

  async modules(tenantId: string): Promise<TenantModule[]> {
    await this.get(tenantId);
    const [catalog, enabled] = await Promise.all([
      this.prisma.module.findMany({ orderBy: { displayOrder: 'asc' } }),
      this.prisma.tenantModule.findMany({ where: { tenantId } }),
    ]);
    const state = new Map(enabled.map((m) => [m.moduleCode, m]));
    return catalog.map((m) => ({
      code: m.code,
      labels: m.labels as Record<string, string>,
      dependsOn: m.dependsOn,
      isCore: m.isCore,
      enabled: state.get(m.code)?.enabled ?? false,
      enabledAt: iso(state.get(m.code)?.enabledAt),
    }));
  }

  async setModule(tenantId: string, code: string, enable: boolean): Promise<TenantModule[]> {
    const tenant = await this.get(tenantId);
    if (tenant.status === 'ARCHIVED') {
      throw new BusinessRuleError(
        ErrorCode.INVALID_STATE_TRANSITION,
        'An archived tenant cannot be modified.',
      );
    }
    const current = await this.modules(tenantId);
    const enabledSet = new Set(current.filter((m) => m.enabled).map((m) => m.code));
    if (enabledSet.has(code) === enable) return current;

    const blockers = moduleToggleBlockers(current, enabledSet, code, enable);
    if (blockers?.reason === 'unknown') throw new ResourceNotFoundError('Unknown module.');
    if (blockers) {
      const detail =
        blockers.reason === 'core'
          ? 'Core modules cannot be disabled.'
          : blockers.reason === 'missing_dependencies'
            ? `Enable these modules first: ${blockers.modules.join(', ')}.`
            : `Disable these modules first: ${blockers.modules.join(', ')}.`;
      throw new BusinessRuleError(ErrorCode.MODULE_DEPENDENCY_VIOLATION, detail);
    }

    await this.prisma.$transaction(async (tx) => {
      const actor = currentPlatformActor();
      await tx.tenantModule.upsert({
        where: { tenantId_moduleCode: { tenantId, moduleCode: code } },
        create: {
          tenantId,
          moduleCode: code,
          enabled: enable,
          enabledAt: enable ? new Date() : null,
          enabledBy: actor.userId,
        },
        update: { enabled: enable, enabledAt: enable ? new Date() : null, enabledBy: actor.userId },
      });
      await this.audit.record(
        {
          action: enable ? 'tenant.module.enable' : 'tenant.module.disable',
          outcome: 'SUCCESS',
          entityType: 'module',
          entityId: code,
          tenantId,
        },
        tx,
      );
    });
    // Effet immédiat sur l'espace du client (cache des modules de cette instance)
    this.capabilities.invalidateModules(tenantId);
    return this.modules(tenantId);
  }
}
