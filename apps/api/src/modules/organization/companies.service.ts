import type {
  CompanyDetail,
  CompanySummary,
  CreateCompany,
  PageQuery,
  updateCompanySchema,
} from '@ghr/contracts';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { type CursorPage, cursorArgs, toCursorPage } from '../../core/http/pagination.js';
import {
  assertPeriod,
  assertTimezone,
  orgViolation,
  toDate,
  toIso,
  toIsoOrNull,
  uniqueCode,
  visibleCompaniesWhere,
  visibleCompany,
} from './org-common.js';

type CompanyRow = {
  id: string;
  code: string;
  legalName: string;
  tradeName: string | null;
  countryCode: string;
  currencyCode: string;
  timezone: string;
  registrationNumber: string | null;
  taxId: string | null;
  socialSecurityNumber: string | null;
  validFrom: Date;
  validTo: Date | null;
};

const toDetail = (c: CompanyRow): CompanyDetail => ({
  id: c.id,
  code: c.code,
  legalName: c.legalName,
  tradeName: c.tradeName,
  countryCode: c.countryCode,
  currencyCode: c.currencyCode,
  timezone: c.timezone,
  registrationNumber: c.registrationNumber,
  taxId: c.taxId,
  socialSecurityNumber: c.socialSecurityNumber,
  validFrom: toIso(c.validFrom),
  validTo: toIsoOrNull(c.validTo),
});

/**
 * Sociétés (entités légales). Lecture filtrée par le PÉRIMÈTRE de organization.company:read
 * (ABAC) ; gestion réservée à organization.company:manage (périmètre TENANT, ADR-039).
 */
@Injectable()
export class CompaniesService {
  constructor(private readonly db: TenantDatabase) {}

  async list(query: PageQuery): Promise<CursorPage<CompanySummary>> {
    const where = visibleCompaniesWhere('organization.company:read');
    if (!where) return { data: [], page: { limit: query.limit, nextCursor: null } };
    const rows = await this.db.run((tx) =>
      tx.company.findMany({
        ...cursorArgs(query, 'createdAt'),
        where,
        select: { id: true, code: true, legalName: true, countryCode: true, currencyCode: true },
      }),
    );
    return toCursorPage(rows, query.limit, (c) => c);
  }

  async get(id: string): Promise<CompanyDetail> {
    return this.db.run(async (tx) =>
      toDetail(await visibleCompany(tx, id, 'organization.company:read')),
    );
  }

  async create(input: CreateCompany): Promise<CompanyDetail> {
    assertTimezone(input.timezone);
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const company = await uniqueCode(
        () =>
          tx.company.create({
            data: {
              tenantId: actor.tenantId,
              code: input.code,
              legalName: input.legalName,
              tradeName: input.tradeName ?? null,
              countryCode: input.countryCode,
              currencyCode: input.currencyCode,
              timezone: input.timezone,
              registrationNumber: input.registrationNumber ?? null,
              taxId: input.taxId ?? null,
              socialSecurityNumber: input.socialSecurityNumber ?? null,
              validFrom: toDate(input.validFrom),
              createdBy: actor.userId,
            },
          }),
        'A company',
      );
      await recordUserAudit(tx, actor.tenantId, {
        module: 'organization',
        action: 'company.created',
        entityType: 'company',
        entityId: company.id,
        after: toDetail(company),
      });
      return toDetail(company);
    });
  }

  async update(id: string, input: z.infer<typeof updateCompanySchema>): Promise<CompanyDetail> {
    assertTimezone(input.timezone);
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const before = await visibleCompany(tx, id, null);
      assertPeriod(before.validFrom, input.validTo);
      if (input.validTo) {
        // Fermeture : plus aucun établissement, centre de coûts ni unité en vigueur après
        const end = toDate(input.validTo);
        const open = { OR: [{ validTo: null }, { validTo: { gt: end } }] };
        const [establishments, costCenters, units] = await Promise.all([
          tx.establishment.count({ where: { companyId: id, ...open } }),
          tx.costCenter.count({ where: { companyId: id, ...open } }),
          tx.orgUnitVersion.count({ where: { orgUnit: { companyId: id }, ...open } }),
        ]);
        if (establishments + costCenters + units > 0) {
          throw orgViolation(
            'COMPANY_IN_USE',
            'Close its establishments, cost centers and units first.',
          );
        }
      }
      const { validTo, ...rest } = input;
      const company = await tx.company.update({
        where: { id },
        data: {
          ...rest,
          ...(validTo !== undefined ? { validTo: validTo ? toDate(validTo) : null } : {}),
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'organization',
        action: 'company.updated',
        entityType: 'company',
        entityId: id,
        before: toDetail(before),
        after: toDetail(company),
      });
      return toDetail(company);
    });
  }
}
