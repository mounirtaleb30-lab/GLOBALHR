import { ErrorCode, type CreateRole, type Role, type updateRoleSchema } from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../../core/authorization/capability.service.js';
import { TenantDatabase } from '../../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  ConflictError,
  ResourceNotFoundError,
} from '../../../core/errors/domain-error.js';
import { assertCanDelegate, currentTenantActor } from '../shared/actor.js';

const roleInclude = {
  permissions: { select: { permissionCode: true }, orderBy: { permissionCode: 'asc' } },
  _count: { select: { assignments: true } },
} satisfies Prisma.RoleInclude;

type RoleRow = Prisma.RoleGetPayload<{ include: typeof roleInclude }>;

const toRole = (r: RoleRow): Role => ({
  id: r.id,
  code: r.code,
  labels: r.labels as Record<string, string>,
  description: r.description,
  isSystem: r.isSystem,
  isPrivileged: r.isPrivileged,
  permissions: r.permissions.map((p) => p.permissionCode),
  assignmentCount: r._count.assignments,
});

/** Borne du catalogue de rôles : la liste est renvoyée en entier (matrice de permissions) */
export const MAX_CUSTOM_ROLES = 100;

const readonly = () =>
  new BusinessRuleError(
    ErrorCode.SYSTEM_ROLE_READONLY,
    'System roles cannot be modified. Duplicate the role to customize it.',
  );

/**
 * Rôles du tenant. Rôles SYSTÈME en lecture seule ; rôles personnalisés : création,
 * modification de la matrice de permissions, suppression s'ils ne sont plus attribués.
 */
@Injectable()
export class RolesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
  ) {}

  list(): Promise<Role[]> {
    return this.db.run(async (tx) =>
      (
        await tx.role.findMany({
          where: { isActive: true },
          include: roleInclude,
          orderBy: [{ isSystem: 'desc' }, { code: 'asc' }],
        })
      ).map(toRole),
    );
  }

  private async load(tx: TenantTransaction, id: string): Promise<RoleRow> {
    const role = await tx.role.findUnique({ where: { id }, include: roleInclude });
    if (!role || !role.isActive) throw new ResourceNotFoundError();
    return role;
  }

  get(id: string): Promise<Role> {
    return this.db.run(async (tx) => toRole(await this.load(tx, id)));
  }

  async create(input: CreateRole): Promise<Role> {
    const actor = currentTenantActor();
    const permissions = [...new Set(input.permissions)];
    assertCanDelegate(actor, permissions);
    const id = uuidv7();
    return this.db.run(async (tx) => {
      if ((await tx.role.count({ where: { isSystem: false } })) >= MAX_CUSTOM_ROLES) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          `At most ${MAX_CUSTOM_ROLES} custom roles per workspace.`,
        );
      }
      try {
        await tx.role.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            description: input.description ?? null,
            isPrivileged: input.isPrivileged,
            isSystem: false,
            createdBy: actor.userId,
          },
          select: { id: true },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('A role with this code already exists.');
        }
        throw error;
      }
      if (permissions.length) {
        await tx.rolePermission.createMany({
          data: permissions.map((permissionCode) => ({
            tenantId: actor.tenantId,
            roleId: id,
            permissionCode,
            createdBy: actor.userId,
          })),
        });
      }
      await recordUserAudit(tx, actor.tenantId, {
        action: 'role.created',
        entityType: 'role',
        entityId: id,
        after: { code: input.code, isPrivileged: input.isPrivileged, permissions },
      });
      return toRole(await this.load(tx, id));
    });
  }

  async update(id: string, input: z.infer<typeof updateRoleSchema>): Promise<Role> {
    const actor = currentTenantActor();
    const result = await this.db.run(async (tx) => {
      const role = await this.load(tx, id);
      if (role.isSystem) throw readonly();
      const before = {
        labels: role.labels,
        description: role.description,
        isPrivileged: role.isPrivileged,
        permissions: toRole(role).permissions,
      };
      if (input.permissions) {
        const next = [...new Set(input.permissions)];
        const current = new Set(before.permissions);
        // Anti-escalade : contrôle sur les permissions AJOUTÉES (retirer reste possible)
        assertCanDelegate(
          actor,
          next.filter((p) => !current.has(p)),
        );
        await tx.rolePermission.deleteMany({
          where: { roleId: id, permissionCode: { notIn: next } },
        });
        const added = next.filter((p) => !current.has(p));
        if (added.length) {
          await tx.rolePermission.createMany({
            data: added.map((permissionCode) => ({
              tenantId: actor.tenantId,
              roleId: id,
              permissionCode,
              createdBy: actor.userId,
            })),
          });
        }
      }
      await tx.role.update({
        where: { id },
        data: {
          ...(input.labels ? { labels: input.labels } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.isPrivileged !== undefined ? { isPrivileged: input.isPrivileged } : {}),
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      const updated = toRole(await this.load(tx, id));
      await recordUserAudit(tx, actor.tenantId, {
        action: 'role.updated',
        entityType: 'role',
        entityId: id,
        before,
        after: {
          labels: updated.labels,
          description: updated.description,
          isPrivileged: updated.isPrivileged,
          permissions: updated.permissions,
        },
      });
      return updated;
    });
    this.capabilities.invalidateTenant(actor.tenantId);
    return result;
  }

  async remove(id: string): Promise<void> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const role = await this.load(tx, id);
      if (role.isSystem) throw readonly();
      if (role._count.assignments > 0) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'This role is still assigned (including past assignments kept for history).',
        );
      }
      await tx.role.delete({ where: { id } });
      await recordUserAudit(tx, actor.tenantId, {
        action: 'role.deleted',
        entityType: 'role',
        entityId: id,
        before: { code: role.code, permissions: toRole(role).permissions },
      });
    });
    this.capabilities.invalidateTenant(actor.tenantId);
  }
}
