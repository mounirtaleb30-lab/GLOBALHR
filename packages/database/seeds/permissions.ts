/**
 * Synchronisation du catalogue FERMÉ de permissions (déclaré dans @ghr/contracts) et des
 * permissions des rôles système de TOUS les tenants. Idempotent.
 *
 * Les rôles système ne sont pas modifiables par les clients : leur jeu de permissions est
 * donc entièrement piloté par le code (ajouts ET retraits).
 */
import { PERMISSIONS, SYSTEM_ROLES, SYSTEM_ROLE_PERMISSIONS } from '@ghr/contracts';
import { v7 as uuidv7 } from 'uuid';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { runInTenantContext } from '../src/tenant-context.js';

export async function syncPermissionCatalog(prisma: PrismaClient): Promise<{ removed: string[] }> {
  const declared = new Set<string>(PERMISSIONS.map((p) => p.code));
  for (const p of PERMISSIONS) {
    const data = {
      moduleCode: p.module,
      labels: p.labels,
      sensitivity: 'sensitivity' in p ? p.sensitivity : null,
    };
    await prisma.permission.upsert({
      where: { code: p.code },
      create: { code: p.code, ...data },
      update: data,
    });
  }

  const obsolete = (await prisma.permission.findMany({ select: { code: true } }))
    .map((p) => p.code)
    .filter((code) => !declared.has(code));
  if (obsolete.length) {
    // Retrait des attributions dans chaque tenant (RLS : contexte par tenant), puis du catalogue
    const tenants = await prisma.tenant.findMany({ select: { id: true } });
    for (const { id } of tenants) {
      await runInTenantContext(prisma, { tenantId: id }, (tx) =>
        tx.rolePermission.deleteMany({ where: { permissionCode: { in: obsolete } } }),
      );
    }
    await prisma.permission.deleteMany({ where: { code: { in: obsolete } } });
  }
  return { removed: obsolete };
}

/** Crée les rôles système manquants et aligne leurs permissions, pour un tenant */
export async function syncSystemRoles(prisma: PrismaClient, tenantId: string): Promise<void> {
  await runInTenantContext(
    prisma,
    { tenantId },
    async (tx) => {
      for (const def of SYSTEM_ROLES) {
        const role = await tx.role.upsert({
          where: { tenantId_code: { tenantId, code: def.code } },
          create: {
            id: uuidv7(),
            tenantId,
            code: def.code,
            labels: def.labels,
            isSystem: true,
            isPrivileged: def.privileged,
          },
          update: { labels: def.labels, isSystem: true, isPrivileged: def.privileged },
          select: { id: true },
        });
        const desired = new Set(SYSTEM_ROLE_PERMISSIONS[def.code] ?? []);
        const current = new Set(
          (
            await tx.rolePermission.findMany({
              where: { roleId: role.id },
              select: { permissionCode: true },
            })
          ).map((r) => r.permissionCode),
        );
        const toRemove = [...current].filter((c) => !desired.has(c as never));
        const toAdd = [...desired].filter((c) => !current.has(c));
        if (toRemove.length)
          await tx.rolePermission.deleteMany({
            where: { roleId: role.id, permissionCode: { in: toRemove } },
          });
        if (toAdd.length) {
          await tx.rolePermission.createMany({
            data: toAdd.map((permissionCode) => ({ tenantId, roleId: role.id, permissionCode })),
          });
        }
      }
    },
    { timeoutMs: 60_000 },
  );
}

export async function seedPermissions(prisma: PrismaClient): Promise<void> {
  await syncPermissionCatalog(prisma);
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const { id } of tenants) await syncSystemRoles(prisma, id);
}
