import {
  type Menu,
  type MenuEntry,
  type MenuLeaf,
  type MenuSettings,
  type PermissionCode,
  type UserMenu,
  MENU_PAGE_CODES,
  type SystemPageCode,
  defaultMenu,
  filterMenu,
  isPermissionCode,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';

type Row = {
  id: string;
  parentId: string | null;
  labels: Prisma.JsonValue;
  targetType: 'SYSTEM_PAGE' | 'EXTERNAL_LINK' | null;
  targetRef: string | null;
  requiredPermission: string | null;
  createdAt: Date;
};

const labelsOf = (value: Prisma.JsonValue) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as { fr: string } & Record<string, string>)
    : undefined;

/**
 * Lignes → arbre. Une entrée devenue invalide (page retirée du catalogue, permission
 * supprimée) est IGNORÉE plutôt que de casser la navigation : échec fermé.
 */
function toTree(rows: readonly Row[]): MenuEntry[] {
  const leaf = (r: Row): MenuLeaf | null => {
    const requiredPermission =
      r.requiredPermission && isPermissionCode(r.requiredPermission)
        ? { requiredPermission: r.requiredPermission as PermissionCode }
        : {};
    if (r.requiredPermission && !isPermissionCode(r.requiredPermission)) return null;
    const labels = labelsOf(r.labels);
    if (r.targetType === 'SYSTEM_PAGE') {
      if (!(MENU_PAGE_CODES as string[]).includes(r.targetRef ?? '')) return null;
      return {
        type: 'SYSTEM_PAGE',
        page: r.targetRef as SystemPageCode,
        ...(labels ? { labels } : {}),
        ...requiredPermission,
      };
    }
    if (r.targetType === 'EXTERNAL_LINK' && labels && r.targetRef) {
      return { type: 'EXTERNAL_LINK', url: r.targetRef, labels, ...requiredPermission };
    }
    return null;
  };
  const children = new Map<string, MenuLeaf[]>();
  for (const r of rows) {
    if (!r.parentId) continue;
    const l = leaf(r);
    if (l) children.set(r.parentId, [...(children.get(r.parentId) ?? []), l]);
  }
  return rows
    .filter((r) => !r.parentId)
    .flatMap((r): MenuEntry[] => {
      if (r.targetType === null) {
        const labels = labelsOf(r.labels);
        return labels ? [{ type: 'GROUP', labels, children: children.get(r.id) ?? [] }] : [];
      }
      const l = leaf(r);
      return l ? [l] : [];
    });
}

/** Menu de navigation personnalisé (T4-07, ADR-051) */
@Injectable()
export class MenuService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
  ) {}

  private async rows(tx: TenantTransaction): Promise<Row[]> {
    return tx.customMenu.findMany({
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        parentId: true,
        labels: true,
        targetType: true,
        targetRef: true,
        requiredPermission: true,
        createdAt: true,
      },
    });
  }

  async settings(): Promise<MenuSettings> {
    return this.db.run(async (tx) => {
      const rows = await this.rows(tx);
      if (rows.length === 0) return { custom: false, items: defaultMenu().items, updatedAt: null };
      const updatedAt = rows.reduce(
        (max, r) => (r.createdAt > max ? r.createdAt : max),
        rows[0]!.createdAt,
      );
      return { custom: true, items: toTree(rows), updatedAt: updatedAt.toISOString() };
    });
  }

  /** Remplace le menu en bloc (l'ordre des entrées est celui du tableau) */
  async save(menu: Menu): Promise<MenuSettings> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const before = toTree(await this.rows(tx));
      await tx.customMenu.deleteMany({});
      const base = { tenantId: actor.tenantId, createdBy: actor.userId };
      const leafData = (e: MenuLeaf) => ({
        labels: e.labels ?? undefined,
        targetType: e.type,
        targetRef: e.type === 'SYSTEM_PAGE' ? e.page : e.url,
        requiredPermission: e.requiredPermission ?? null,
      });
      for (const [position, entry] of menu.items.entries()) {
        if (entry.type !== 'GROUP') {
          await tx.customMenu.create({ data: { ...base, position, ...leafData(entry) } });
          continue;
        }
        const group = await tx.customMenu.create({
          data: { ...base, position, labels: entry.labels },
          select: { id: true },
        });
        for (const [childPosition, child] of entry.children.entries()) {
          await tx.customMenu.create({
            data: { ...base, parentId: group.id, position: childPosition, ...leafData(child) },
          });
        }
      }
      await recordUserAudit(tx, actor.tenantId, {
        module: 'builder',
        action: 'builder.menu_updated',
        entityType: 'custom_menu',
        entityId: actor.tenantId,
        before: { items: before },
        after: { items: menu.items },
      });
    });
    return this.settings();
  }

  /** Retour au menu standard */
  async reset(): Promise<MenuSettings> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const before = toTree(await this.rows(tx));
      await tx.customMenu.deleteMany({});
      await recordUserAudit(tx, actor.tenantId, {
        module: 'builder',
        action: 'builder.menu_reset',
        entityType: 'custom_menu',
        entityId: actor.tenantId,
        before: { items: before },
      });
    });
    return this.settings();
  }

  /**
   * Menu de l'utilisateur connecté, filtré selon SES droits et les modules activés ;
   * `null` : menu standard (module non activé ou aucune personnalisation).
   */
  async forCurrentUser(): Promise<UserMenu> {
    const actor = currentTenantActor();
    const modules = await this.capabilities.modules(actor.tenantId);
    if (!modules.has('builder')) return null;
    const rows = await this.db.run((tx) => this.rows(tx));
    if (rows.length === 0) return null;
    return {
      items: filterMenu(
        toTree(rows),
        (p) => actor.capabilities.has(p),
        (m) => modules.has(m),
      ),
    };
  }
}
