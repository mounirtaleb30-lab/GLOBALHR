import type {
  CostCenter,
  Establishment,
  Job,
  UnitType,
  createJobSchema,
  updateJobSchema,
  createCostCenterSchema,
  createEstablishmentSchema,
  createUnitTypeSchema,
  updateCostCenterSchema,
  updateEstablishmentSchema,
  updateUnitTypeSchema,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ResourceNotFoundError } from '../../core/errors/domain-error.js';
import {
  assertCompanyActive,
  assertPeriod,
  assertTimezone,
  orgViolation,
  toDate,
  toIso,
  toIsoOrNull,
  uniqueCode,
  visibleCompany,
} from './org-common.js';

const READ = 'organization.structure:read' as const;
const labelsOf = (v: Prisma.JsonValue) => v as Record<string, string>;

type EstablishmentRow = Omit<Establishment, 'validFrom' | 'validTo'> & {
  validFrom: Date;
  validTo: Date | null;
};
const toEstablishment = (e: EstablishmentRow): Establishment => ({
  id: e.id,
  companyId: e.companyId,
  code: e.code,
  name: e.name,
  addressLine1: e.addressLine1,
  addressLine2: e.addressLine2,
  postalCode: e.postalCode,
  city: e.city,
  countryCode: e.countryCode,
  timezone: e.timezone,
  validFrom: toIso(e.validFrom),
  validTo: toIsoOrNull(e.validTo),
});
const toCostCenter = (c: {
  id: string;
  companyId: string;
  code: string;
  labels: Prisma.JsonValue;
  validFrom: Date;
  validTo: Date | null;
}): CostCenter => ({
  id: c.id,
  companyId: c.companyId,
  code: c.code,
  labels: labelsOf(c.labels),
  validFrom: toIso(c.validFrom),
  validTo: toIsoOrNull(c.validTo),
});
const toJob = (j: {
  id: string;
  code: string;
  labels: Prisma.JsonValue;
  isActive: boolean;
}): Job => ({
  id: j.id,
  code: j.code,
  labels: labelsOf(j.labels),
  isActive: j.isActive,
});
const toUnitType = (t: {
  id: string;
  code: string;
  labels: Prisma.JsonValue;
  rank: number;
  isActive: boolean;
}): UnitType => ({
  id: t.id,
  code: t.code,
  labels: labelsOf(t.labels),
  rank: t.rank,
  isActive: t.isActive,
});

/** Référentiels de l'organisation rattachés aux sociétés, et types d'unités du tenant */
@Injectable()
export class OrgReferencesService {
  constructor(private readonly db: TenantDatabase) {}

  private audit(
    tx: TenantTransaction,
    action: string,
    entityType: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ) {
    const actor = currentTenantActor();
    return recordUserAudit(tx, actor.tenantId, {
      module: 'organization',
      action,
      entityType,
      entityId,
      before,
      after,
    });
  }

  // ---- Établissements -------------------------------------------------------
  async establishments(companyId: string): Promise<Establishment[]> {
    return this.db.run(async (tx) => {
      await visibleCompany(tx, companyId, READ);
      const rows = await tx.establishment.findMany({
        where: { companyId },
        orderBy: [{ validTo: { sort: 'desc', nulls: 'first' } }, { code: 'asc' }],
      });
      return rows.map(toEstablishment);
    });
  }

  async createEstablishment(input: z.infer<typeof createEstablishmentSchema>) {
    assertTimezone(input.timezone);
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const company = await visibleCompany(tx, input.companyId, null);
      assertCompanyActive(company, toDate(input.validFrom));
      const row = await uniqueCode(
        () =>
          tx.establishment.create({
            data: {
              ...input,
              validFrom: toDate(input.validFrom),
              tenantId: actor.tenantId,
              createdBy: actor.userId,
            },
          }),
        'An establishment',
      );
      await this.audit(
        tx,
        'establishment.created',
        'establishment',
        row.id,
        null,
        toEstablishment(row),
      );
      return toEstablishment(row);
    });
  }

  async updateEstablishment(id: string, input: z.infer<typeof updateEstablishmentSchema>) {
    assertTimezone(input.timezone);
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const before = await tx.establishment.findUnique({ where: { id } });
      if (!before) throw new ResourceNotFoundError();
      assertPeriod(before.validFrom, input.validTo);
      const { validTo, ...rest } = input;
      const row = await tx.establishment.update({
        where: { id },
        data: {
          ...rest,
          ...(validTo !== undefined ? { validTo: validTo ? toDate(validTo) : null } : {}),
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      await this.audit(
        tx,
        'establishment.updated',
        'establishment',
        id,
        toEstablishment(before),
        toEstablishment(row),
      );
      return toEstablishment(row);
    });
  }

  // ---- Centres de coûts -----------------------------------------------------
  async costCenters(companyId: string): Promise<CostCenter[]> {
    return this.db.run(async (tx) => {
      await visibleCompany(tx, companyId, READ);
      const rows = await tx.costCenter.findMany({
        where: { companyId },
        orderBy: [{ validTo: { sort: 'desc', nulls: 'first' } }, { code: 'asc' }],
      });
      return rows.map(toCostCenter);
    });
  }

  async createCostCenter(input: z.infer<typeof createCostCenterSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const company = await visibleCompany(tx, input.companyId, null);
      assertCompanyActive(company, toDate(input.validFrom));
      const row = await uniqueCode(
        () =>
          tx.costCenter.create({
            data: {
              tenantId: actor.tenantId,
              companyId: input.companyId,
              code: input.code,
              labels: input.labels,
              validFrom: toDate(input.validFrom),
              createdBy: actor.userId,
            },
          }),
        'A cost center',
      );
      await this.audit(tx, 'cost_center.created', 'cost_center', row.id, null, toCostCenter(row));
      return toCostCenter(row);
    });
  }

  async updateCostCenter(id: string, input: z.infer<typeof updateCostCenterSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const before = await tx.costCenter.findUnique({ where: { id } });
      if (!before) throw new ResourceNotFoundError();
      assertPeriod(before.validFrom, input.validTo);
      if (input.validTo) {
        // Encore utilisé par une unité après la date de fermeture : refus
        const used = await tx.orgUnitVersion.count({
          where: {
            costCenterId: id,
            OR: [{ validTo: null }, { validTo: { gt: toDate(input.validTo) } }],
          },
        });
        if (used)
          throw orgViolation('COST_CENTER_INVALID', 'The cost center is still used by a unit.');
      }
      const row = await tx.costCenter.update({
        where: { id },
        data: {
          ...(input.labels ? { labels: input.labels } : {}),
          ...(input.validTo !== undefined
            ? { validTo: input.validTo ? toDate(input.validTo) : null }
            : {}),
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      await this.audit(
        tx,
        'cost_center.updated',
        'cost_center',
        id,
        toCostCenter(before),
        toCostCenter(row),
      );
      return toCostCenter(row);
    });
  }

  // ---- Intitulés de poste ---------------------------------------------------
  async jobs(): Promise<Job[]> {
    return this.db.run(async (tx) =>
      (await tx.job.findMany({ orderBy: [{ isActive: 'desc' }, { code: 'asc' }] })).map(toJob),
    );
  }

  async createJob(input: z.infer<typeof createJobSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await uniqueCode(
        () =>
          tx.job.create({ data: { ...input, tenantId: actor.tenantId, createdBy: actor.userId } }),
        'A job',
      );
      await this.audit(tx, 'job.created', 'job', row.id, null, toJob(row));
      return toJob(row);
    });
  }

  async updateJob(id: string, input: z.infer<typeof updateJobSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const before = await tx.job.findUnique({ where: { id } });
      if (!before) throw new ResourceNotFoundError();
      const row = await tx.job.update({
        where: { id },
        data: { ...input, updatedBy: actor.userId },
      });
      await this.audit(tx, 'job.updated', 'job', id, toJob(before), toJob(row));
      return toJob(row);
    });
  }

  // ---- Types d'unités -------------------------------------------------------
  async unitTypes(): Promise<UnitType[]> {
    return this.db.run(async (tx) =>
      (await tx.orgUnitType.findMany({ orderBy: [{ rank: 'asc' }, { code: 'asc' }] })).map(
        toUnitType,
      ),
    );
  }

  async createUnitType(input: z.infer<typeof createUnitTypeSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await uniqueCode(
        () =>
          tx.orgUnitType.create({
            data: { ...input, tenantId: actor.tenantId, createdBy: actor.userId },
          }),
        'A unit type',
      );
      await this.audit(tx, 'org_unit_type.created', 'org_unit_type', row.id, null, toUnitType(row));
      return toUnitType(row);
    });
  }

  async updateUnitType(id: string, input: z.infer<typeof updateUnitTypeSchema>) {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const before = await tx.orgUnitType.findUnique({ where: { id } });
      if (!before) throw new ResourceNotFoundError();
      const row = await tx.orgUnitType.update({
        where: { id },
        data: { ...input, updatedBy: actor.userId },
      });
      await this.audit(
        tx,
        'org_unit_type.updated',
        'org_unit_type',
        id,
        toUnitType(before),
        toUnitType(row),
      );
      return toUnitType(row);
    });
  }
}
