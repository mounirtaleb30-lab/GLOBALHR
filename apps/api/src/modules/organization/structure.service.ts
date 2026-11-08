import type {
  ChangeOrgUnit,
  CreateOrgUnit,
  OrgTree,
  OrgTreeNode,
  OrgUnitDetail,
} from '@ghr/contracts';
import {
  type Prisma,
  type TenantTransaction,
  lockOrgStructure,
  refreshOrgClosure,
} from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ResourceNotFoundError } from '../../core/errors/domain-error.js';
import {
  assertCompanyActive,
  orgViolation,
  toDate,
  toIso,
  toIsoOrNull,
  todayIso,
  uniqueCode,
  visibleCompany,
} from './org-common.js';
import {
  type Period,
  type UnitVersion,
  coversRange,
  createsCycle,
  planChange,
  planClose,
  unitStatus,
} from '../../core/dated/periods.js';

const READ = 'organization.structure:read' as const;
const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;

type VersionRow = {
  id: string;
  orgUnitId: string;
  parentId: string | null;
  unitTypeId: string;
  labels: Prisma.JsonValue;
  costCenterId: string | null;
  validFrom: Date;
  validTo: Date | null;
};
const period = (v: { validFrom: Date; validTo: Date | null }): Period => ({
  from: toIso(v.validFrom),
  to: toIsoOrNull(v.validTo),
});
const toUnitVersion = (v: VersionRow): UnitVersion => ({
  unitId: v.orgUnitId,
  parentId: v.parentId,
  ...period(v),
});

/** Attributs datés d'une unité (contenu d'une version) */
interface Situation {
  parentId: string | null;
  unitTypeId: string;
  labels: Record<string, string>;
  costCenterId: string | null;
}

/**
 * Structure organisationnelle à date d'effet (T5-01, ADR-052). Toute écriture prend le
 * verrou de structure du tenant, contrôle les règles sur la PÉRIODE concernée (et non sur
 * la seule date d'effet), puis recalcule la table de fermeture dans la même transaction.
 */
@Injectable()
export class StructureService {
  constructor(private readonly db: TenantDatabase) {}

  /** Structure d'une société à une date (CTE récursive, chemins sans cycle) */
  async tree(companyId: string, date = todayIso()): Promise<OrgTree> {
    return this.db.run(async (tx) => {
      await visibleCompany(tx, companyId, READ);
      const day = toDate(date);
      const rows = await tx.$queryRaw<
        {
          id: string;
          code: string;
          parent_id: string | null;
          depth: number;
          labels: Record<string, string>;
          cost_center_id: string | null;
          valid_from: Date;
          valid_to: Date | null;
          type_id: string;
          type_code: string;
          type_labels: Record<string, string>;
          type_rank: number;
        }[]
      >`
        WITH RECURSIVE active AS (
          SELECT v.org_unit_id, v.parent_id, v.labels, v.unit_type_id, v.cost_center_id,
                 v.valid_from, v.valid_to, u.code
            FROM org_unit_versions v
            JOIN organizational_units u ON u.tenant_id = v.tenant_id AND u.id = v.org_unit_id
           WHERE u.company_id = ${companyId}::uuid
             AND v.valid_from <= ${day}::date
             AND (v.valid_to IS NULL OR v.valid_to > ${day}::date)
        ), tree AS (
          SELECT a.*, 0 AS depth, ARRAY[a.org_unit_id] AS path
            FROM active a WHERE a.parent_id IS NULL
          UNION ALL
          SELECT a.*, t.depth + 1, t.path || a.org_unit_id
            FROM active a JOIN tree t ON a.parent_id = t.org_unit_id
           WHERE NOT a.org_unit_id = ANY (t.path)
        )
        SELECT t.org_unit_id AS id, t.code::text AS code, t.parent_id, t.depth, t.labels,
               t.cost_center_id, t.valid_from, t.valid_to,
               ty.id AS type_id, ty.code::text AS type_code, ty.labels AS type_labels, ty.rank AS type_rank
          FROM tree t
          JOIN org_unit_types ty ON ty.tenant_id = public.app_current_tenant() AND ty.id = t.unit_type_id
         ORDER BY t.depth, t.code`;
      const nodes: OrgTreeNode[] = rows.map((r) => ({
        id: r.id,
        code: r.code,
        parentId: r.parent_id,
        depth: Number(r.depth),
        labels: r.labels,
        unitType: { id: r.type_id, code: r.type_code, labels: r.type_labels, rank: r.type_rank },
        costCenterId: r.cost_center_id,
        versionFrom: toIso(r.valid_from),
        versionTo: toIsoOrNull(r.valid_to),
      }));
      return { companyId, date, nodes };
    });
  }

  async detail(unitId: string, permission: typeof READ | null = READ): Promise<OrgUnitDetail> {
    return this.db.run(async (tx) => {
      const unit = await tx.organizationalUnit.findUnique({
        where: { id: unitId },
        include: {
          versions: {
            orderBy: { validFrom: 'asc' },
            include: {
              parent: { select: { id: true, code: true } },
              unitType: { select: { id: true, code: true, labels: true } },
              costCenter: { select: { id: true, code: true } },
            },
          },
        },
      });
      if (!unit) throw new ResourceNotFoundError();
      await visibleCompany(tx, unit.companyId, permission);
      // Libellé du parent à la date de chaque version (le parent est lui-même daté)
      const parentIds = [
        ...new Set(unit.versions.flatMap((v) => (v.parentId ? [v.parentId] : []))),
      ];
      const parentVersions = parentIds.length
        ? await tx.orgUnitVersion.findMany({ where: { orgUnitId: { in: parentIds } } })
        : [];
      const parentLabel = (parentId: string, at: Date) =>
        labelsOf(
          (
            parentVersions.find(
              (p) =>
                p.orgUnitId === parentId && p.validFrom <= at && (!p.validTo || p.validTo > at),
            ) ?? parentVersions.find((p) => p.orgUnitId === parentId)
          )?.labels ?? {},
        );
      return {
        id: unit.id,
        code: unit.code,
        companyId: unit.companyId,
        status: unitStatus(unit.versions.map(period), todayIso()),
        versions: unit.versions.map((v) => ({
          id: v.id,
          ...{ validFrom: toIso(v.validFrom), validTo: toIsoOrNull(v.validTo) },
          labels: labelsOf(v.labels),
          parent: v.parent
            ? {
                id: v.parent.id,
                code: v.parent.code,
                labels: parentLabel(v.parent.id, v.validFrom),
              }
            : null,
          unitType: {
            id: v.unitType.id,
            code: v.unitType.code,
            labels: labelsOf(v.unitType.labels),
          },
          costCenter: v.costCenter,
        })),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Écritures
  // -------------------------------------------------------------------------

  /** Contrôle d'une situation sur une période : type, parent, centre de coûts, enfants */
  private async validate(
    tx: TenantTransaction,
    unit: { id: string | null; companyId: string },
    situation: Situation,
    range: Period,
  ): Promise<void> {
    const type = await tx.orgUnitType.findUnique({ where: { id: situation.unitTypeId } });
    if (!type || !type.isActive)
      throw orgViolation('TYPE_INACTIVE', 'Unknown or inactive unit type.');

    const companyVersions = (
      await tx.orgUnitVersion.findMany({ where: { orgUnit: { companyId: unit.companyId } } })
    ).map(toUnitVersion);

    if (situation.parentId) {
      const parent = await tx.organizationalUnit.findUnique({
        where: { id: situation.parentId },
        include: { versions: { include: { unitType: true } } },
      });
      if (!parent) throw new ResourceNotFoundError('Unknown parent unit.');
      if (parent.companyId !== unit.companyId) {
        throw orgViolation('PARENT_OTHER_COMPANY', 'The parent unit belongs to another company.');
      }
      if (!coversRange(parent.versions.map(period), range)) {
        throw orgViolation(
          'PARENT_INACTIVE',
          'The parent unit is not active over the whole period.',
        );
      }
      // Cycle d'abord : l'erreur la plus fondamentale, à toute date de la période
      if (unit.id && createsCycle(companyVersions, unit.id, situation.parentId, range)) {
        throw orgViolation('CYCLE', 'The unit would become its own ancestor.');
      }
      // Niveau : jamais sous un type de rang inférieur (rang 1 = plus haut niveau)
      const lower = parent.versions.some(
        (p) =>
          p.unitType.rank > type.rank &&
          (range.to === null || toIso(p.validFrom) < range.to) &&
          (p.validTo === null || toIso(p.validTo) > range.from),
      );
      if (lower) throw orgViolation('PARENT_LOWER_LEVEL', 'The parent unit is of a lower level.');
    }

    if (unit.id) {
      // Enfants rattachés sur la période : leur type ne peut être de rang supérieur au nouveau
      const children = await tx.orgUnitVersion.findMany({
        where: {
          parentId: unit.id,
          ...(range.to ? { validFrom: { lt: toDate(range.to) } } : {}),
          OR: [{ validTo: null }, { validTo: { gt: toDate(range.from) } }],
        },
        include: { unitType: true },
      });
      if (children.some((c) => c.unitType.rank < type.rank)) {
        throw orgViolation(
          'PARENT_LOWER_LEVEL',
          'A child unit is of a higher level than this type.',
        );
      }
    }

    if (situation.costCenterId) {
      const cc = await tx.costCenter.findUnique({ where: { id: situation.costCenterId } });
      if (!cc || cc.companyId !== unit.companyId || !coversRange([period(cc)], range)) {
        throw orgViolation(
          'COST_CENTER_INVALID',
          'The cost center belongs to another company or is not valid over the whole period.',
        );
      }
    }
  }

  private async audit(
    tx: TenantTransaction,
    action: string,
    unitId: string,
    before: unknown,
    after: unknown,
  ) {
    await recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'organization',
      action,
      entityType: 'org_unit',
      entityId: unitId,
      before,
      after,
    });
  }

  async create(input: CreateOrgUnit): Promise<OrgUnitDetail> {
    const actor = currentTenantActor();
    const unitId = await this.db.run(async (tx) => {
      await lockOrgStructure(tx);
      const company = await visibleCompany(tx, input.companyId, null);
      assertCompanyActive(company, toDate(input.validFrom));
      const situation: Situation = {
        parentId: input.parentId,
        unitTypeId: input.unitTypeId,
        labels: input.labels,
        costCenterId: input.costCenterId ?? null,
      };
      await this.validate(tx, { id: null, companyId: company.id }, situation, {
        from: input.validFrom,
        to: null,
      });
      const unit = await uniqueCode(
        () =>
          tx.organizationalUnit.create({
            data: {
              tenantId: actor.tenantId,
              companyId: company.id,
              code: input.code,
              createdBy: actor.userId,
            },
          }),
        'A unit',
      );
      await tx.orgUnitVersion.create({
        data: {
          tenantId: actor.tenantId,
          orgUnitId: unit.id,
          ...situation,
          validFrom: toDate(input.validFrom),
          createdBy: actor.userId,
        },
      });
      await refreshOrgClosure(tx);
      await this.audit(tx, 'org_unit.created', unit.id, null, {
        code: input.code,
        ...situation,
        validFrom: input.validFrom,
      });
      return unit.id;
    });
    return this.detail(unitId, null);
  }

  /** Changement daté : de la date d'effet jusqu'au prochain changement déjà planifié */
  async change(unitId: string, input: ChangeOrgUnit): Promise<OrgUnitDetail> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      await lockOrgStructure(tx);
      const unit = await tx.organizationalUnit.findUnique({
        where: { id: unitId },
        include: { versions: true },
      });
      if (!unit) throw new ResourceNotFoundError();
      const plan = planChange(
        unit.versions.map((v) => ({ id: v.id, ...period(v) })),
        input.effectiveDate,
      );
      if (plan === 'BEFORE_CREATION') {
        throw orgViolation('BEFORE_CREATION', 'The unit does not exist yet at this date.');
      }
      if (plan === 'UNIT_INACTIVE')
        throw orgViolation('UNIT_INACTIVE', 'The unit is closed at this date.');
      const current = unit.versions.find((v) => v.id === plan.versionId)!;
      const situation: Situation = {
        parentId: input.parentId !== undefined ? input.parentId : current.parentId,
        unitTypeId: input.unitTypeId ?? current.unitTypeId,
        labels: input.labels ?? labelsOf(current.labels),
        costCenterId: input.costCenterId !== undefined ? input.costCenterId : current.costCenterId,
      };
      await this.validate(tx, { id: unit.id, companyId: unit.companyId }, situation, plan.period);

      const before = {
        ...period(current),
        parentId: current.parentId,
        unitTypeId: current.unitTypeId,
        labels: current.labels,
        costCenterId: current.costCenterId,
      };
      if (plan.kind === 'update') {
        await tx.orgUnitVersion.update({
          where: { id: current.id },
          data: { ...situation, updatedBy: actor.userId },
        });
      } else {
        // L'ancienne version s'arrête à la date d'effet AVANT l'insertion (anti-chevauchement)
        await tx.orgUnitVersion.update({
          where: { id: current.id },
          data: { validTo: toDate(input.effectiveDate), updatedBy: actor.userId },
        });
        await tx.orgUnitVersion.create({
          data: {
            tenantId: actor.tenantId,
            orgUnitId: unit.id,
            ...situation,
            validFrom: toDate(input.effectiveDate),
            validTo: current.validTo,
            createdBy: actor.userId,
          },
        });
      }
      await refreshOrgClosure(tx);
      await this.audit(tx, 'org_unit.changed', unit.id, before, {
        ...plan.period,
        ...situation,
        correction: plan.kind === 'update',
      });
    });
    return this.detail(unitId, null);
  }

  /** Fermeture à une date (exclue) : sans sous-unité rattachée ni changement planifié après */
  async close(unitId: string, effectiveDate: string): Promise<OrgUnitDetail> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      await lockOrgStructure(tx);
      const unit = await tx.organizationalUnit.findUnique({
        where: { id: unitId },
        include: { versions: true },
      });
      if (!unit) throw new ResourceNotFoundError();
      const plan = planClose(
        unit.versions.map((v) => ({ id: v.id, ...period(v) })),
        effectiveDate,
      );
      if (typeof plan === 'string') {
        const messages = {
          BEFORE_CREATION: 'A unit cannot be closed on or before its creation date.',
          UNIT_INACTIVE: 'The unit is already closed at this date.',
          PLANNED_CHANGES: 'Changes are planned after this date.',
        } as const;
        throw orgViolation(plan, messages[plan]);
      }
      const children = await tx.orgUnitVersion.count({
        where: {
          parentId: unit.id,
          OR: [{ validTo: null }, { validTo: { gt: toDate(effectiveDate) } }],
        },
      });
      if (children)
        throw orgViolation('HAS_CHILDREN', 'Sub-units are still attached after this date.');
      if (plan.kind === 'delete') await tx.orgUnitVersion.delete({ where: { id: plan.versionId } });
      else {
        await tx.orgUnitVersion.update({
          where: { id: plan.versionId },
          data: { validTo: toDate(effectiveDate), updatedBy: actor.userId },
        });
      }
      await refreshOrgClosure(tx);
      await this.audit(tx, 'org_unit.closed', unit.id, null, { effectiveDate });
    });
    return this.detail(unitId, null);
  }
}
