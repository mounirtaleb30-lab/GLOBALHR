import {
  type CreateLicense,
  ErrorCode,
  type License,
  type updateLicenseSchema,
} from '@ghr/contracts';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import { BusinessRuleError, ResourceNotFoundError } from '../../../core/errors/domain-error.js';
import { dayToDate, isoDay } from '../shared/pagination.js';
import { PlatformAuditService } from '../shared/platform-audit.service.js';

interface LicenseRow {
  id: string;
  tenantId: string;
  plan: string;
  startsOn: Date;
  endsOn: Date | null;
  maxEmployees: number;
  maxUsers: number;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
}

/** Licence « en cours » : active et couvrant la date du jour (borne de fin exclusive) */
export function isCurrentLicense(
  l: Pick<LicenseRow, 'status' | 'startsOn' | 'endsOn'>,
  today = new Date(),
): boolean {
  const day = new Date(today.toISOString().slice(0, 10));
  return l.status === 'ACTIVE' && l.startsOn <= day && (!l.endsOn || l.endsOn > day);
}

const toDto = (l: LicenseRow): License => ({
  id: l.id,
  tenantId: l.tenantId,
  plan: l.plan,
  startsOn: isoDay(l.startsOn)!,
  endsOn: isoDay(l.endsOn),
  maxEmployees: l.maxEmployees,
  maxUsers: l.maxUsers,
  status: l.status,
  isCurrent: isCurrentLicense(l),
});

@Injectable()
export class LicensesService {
  constructor(
    private readonly db: PlatformPrismaService,
    private readonly audit: PlatformAuditService,
  ) {}

  private async assertTenantWritable(tenantId: string): Promise<void> {
    const tenant = await this.db.client.tenant.findUnique({
      where: { id: tenantId },
      select: { status: true },
    });
    if (!tenant) throw new ResourceNotFoundError();
    if (tenant.status === 'ARCHIVED') {
      throw new BusinessRuleError(
        ErrorCode.INVALID_STATE_TRANSITION,
        'An archived tenant cannot be modified.',
      );
    }
  }

  async list(tenantId: string): Promise<License[]> {
    const exists = await this.db.client.tenant.count({ where: { id: tenantId } });
    if (!exists) throw new ResourceNotFoundError();
    const rows = await this.db.client.license.findMany({
      where: { tenantId },
      orderBy: { startsOn: 'desc' },
    });
    return rows.map(toDto);
  }

  async create(tenantId: string, input: CreateLicense): Promise<License> {
    await this.assertTenantWritable(tenantId);
    return this.db.client.$transaction(async (tx) => {
      const row = await tx.license.create({
        data: {
          tenantId,
          plan: input.plan,
          startsOn: dayToDate(input.startsOn),
          endsOn: input.endsOn ? dayToDate(input.endsOn) : null,
          maxEmployees: input.maxEmployees,
          maxUsers: input.maxUsers,
        },
      });
      await this.audit.record(
        {
          action: 'license.create',
          outcome: 'SUCCESS',
          entityType: 'license',
          entityId: row.id,
          tenantId,
          after: input,
        },
        tx,
      );
      return toDto(row);
    });
  }

  private async load(licenseId: string): Promise<LicenseRow> {
    const row = await this.db.client.license.findUnique({ where: { id: licenseId } });
    if (!row) throw new ResourceNotFoundError();
    return row;
  }

  async update(licenseId: string, patch: z.infer<typeof updateLicenseSchema>): Promise<License> {
    const before = await this.load(licenseId);
    await this.assertTenantWritable(before.tenantId);
    if (before.status === 'REVOKED') {
      throw new BusinessRuleError(
        ErrorCode.INVALID_STATE_TRANSITION,
        'A revoked license cannot be modified.',
      );
    }
    const endsOn =
      patch.endsOn === undefined ? undefined : patch.endsOn ? dayToDate(patch.endsOn) : null;
    if (endsOn && endsOn <= before.startsOn) {
      throw new BusinessRuleError(
        ErrorCode.VALIDATION_FAILED,
        'The end date must follow the start date.',
        400,
      );
    }
    return this.db.client.$transaction(async (tx) => {
      const row = await tx.license.update({
        where: { id: licenseId },
        data: {
          ...(patch.plan ? { plan: patch.plan } : {}),
          ...(endsOn !== undefined ? { endsOn } : {}),
          ...(patch.maxEmployees ? { maxEmployees: patch.maxEmployees } : {}),
          ...(patch.maxUsers ? { maxUsers: patch.maxUsers } : {}),
        },
      });
      await this.audit.record(
        {
          action: 'license.update',
          outcome: 'SUCCESS',
          entityType: 'license',
          entityId: licenseId,
          tenantId: before.tenantId,
          before: toDto(before),
          after: patch,
        },
        tx,
      );
      return toDto(row);
    });
  }

  async revoke(licenseId: string): Promise<License> {
    const before = await this.load(licenseId);
    if (before.status === 'REVOKED') return toDto(before);
    return this.db.client.$transaction(async (tx) => {
      const row = await tx.license.update({
        where: { id: licenseId },
        data: { status: 'REVOKED' },
      });
      await this.audit.record(
        {
          action: 'license.revoke',
          outcome: 'SUCCESS',
          entityType: 'license',
          entityId: licenseId,
          tenantId: before.tenantId,
          before: { status: before.status },
        },
        tx,
      );
      return toDto(row);
    });
  }
}
