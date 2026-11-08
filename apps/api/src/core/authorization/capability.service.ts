import { runInTenantContext } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { type CapabilitySet, buildCapabilities } from './capabilities.js';

const CACHE_TTL_MS = 60_000;

/**
 * Charge les droits effectifs d'un utilisateur : attributions valides aujourd'hui, rôles
 * actifs, permissions et périmètres. Cache en mémoire de 60 s (docs/07 §4), invalidé
 * immédiatement par les modifications de rôles / attributions de cette instance.
 */
@Injectable()
export class CapabilityService {
  private readonly cache = new Map<string, { value: CapabilitySet; expiresAt: number }>();

  constructor(private readonly prisma: PrismaService) {}

  async load(tenantId: string, userId: string): Promise<CapabilitySet> {
    const key = `${tenantId}:${userId}`;
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    const today = new Date(new Date().toISOString().slice(0, 10));
    const assignments = await runInTenantContext(this.prisma.client, { tenantId }, (tx) =>
      tx.userRoleAssignment.findMany({
        where: {
          userId,
          status: 'ACTIVE',
          validFrom: { lte: today },
          OR: [{ validTo: null }, { validTo: { gt: today } }],
          role: { isActive: true },
        },
        select: {
          role: { select: { permissions: { select: { permissionCode: true } } } },
          scopes: { select: { scopeType: true, refId: true, refCode: true } },
        },
      }),
    );
    // Société des établissements et unités référencés (filtre des lectures de l'organisation)
    const refIds = (type: string) =>
      assignments.flatMap((a) =>
        a.scopes.filter((s) => s.scopeType === type && s.refId).map((s) => s.refId!),
      );
    const [establishments, units] = await runInTenantContext(
      this.prisma.client,
      { tenantId },
      (tx) =>
        Promise.all([
          tx.establishment.findMany({
            where: { id: { in: refIds('ESTABLISHMENT') } },
            select: { id: true, companyId: true },
          }),
          tx.organizationalUnit.findMany({
            where: { id: { in: refIds('ORG_UNIT_TREE') } },
            select: { id: true, companyId: true },
          }),
        ]),
    );
    const companyOf = new Map([...establishments, ...units].map((r) => [r.id, r.companyId]));
    const value = buildCapabilities(
      assignments.map((a) => ({
        permissions: a.role.permissions.map((p) => p.permissionCode),
        scopes: a.scopes.map((s) => ({
          type: s.scopeType,
          refId: s.refId,
          refCode: s.refCode,
          companyId: s.refId ? (companyOf.get(s.refId) ?? null) : null,
        })),
      })),
    );
    this.cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    return value;
  }

  private readonly moduleCache = new Map<
    string,
    { value: ReadonlySet<string>; expiresAt: number }
  >();

  /**
   * Modules ACTIVÉS pour le tenant (licence), même cache de 60 s ; invalidé immédiatement
   * quand l'éditeur active / désactive un module sur cette instance.
   */
  async modules(tenantId: string): Promise<ReadonlySet<string>> {
    const cached = this.moduleCache.get(tenantId);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const rows = await this.prisma.client.tenantModule.findMany({
      where: { tenantId, enabled: true },
      select: { moduleCode: true },
    });
    const value = new Set(rows.map((r) => r.moduleCode));
    this.moduleCache.set(tenantId, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    return value;
  }

  invalidateModules(tenantId: string): void {
    this.moduleCache.delete(tenantId);
  }

  /** À appeler après toute modification de rôle ou d'attribution dans le tenant */
  invalidateTenant(tenantId: string): void {
    for (const key of this.cache.keys()) {
      if (key.startsWith(`${tenantId}:`)) this.cache.delete(key);
    }
  }
}
