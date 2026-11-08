import {
  type Client,
  type CreateClient,
  ErrorCode,
  type clientListQuerySchema,
  type updateClientSchema,
} from '@ghr/contracts';
import type { Prisma } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import { BusinessRuleError, ResourceNotFoundError } from '../../../core/errors/domain-error.js';
import { type CursorPage, cursorArgs, toCursorPage } from '../shared/pagination.js';
import { PlatformAuditService } from '../shared/platform-audit.service.js';

const clientSelect = {
  id: true,
  name: true,
  legalName: true,
  countryCode: true,
  billingEmail: true,
  status: true,
  createdAt: true,
  _count: { select: { tenants: true } },
} satisfies Prisma.ClientSelect;

type ClientRow = Prisma.ClientGetPayload<{ select: typeof clientSelect }>;

const toDto = (c: ClientRow): Client => ({
  id: c.id,
  name: c.name,
  legalName: c.legalName,
  countryCode: c.countryCode,
  billingEmail: c.billingEmail,
  status: c.status,
  tenantCount: c._count.tenants,
  createdAt: c.createdAt.toISOString(),
});

@Injectable()
export class ClientsService {
  constructor(
    private readonly db: PlatformPrismaService,
    private readonly audit: PlatformAuditService,
  ) {}

  async list(query: z.infer<typeof clientListQuerySchema>): Promise<CursorPage<Client>> {
    const rows = await this.db.client.client.findMany({
      ...cursorArgs(query, 'createdAt'),
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.q
          ? {
              OR: [
                { name: { contains: query.q, mode: 'insensitive' } },
                { legalName: { contains: query.q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: clientSelect,
    });
    return toCursorPage(rows, query.limit, toDto);
  }

  async get(id: string): Promise<Client> {
    const row = await this.db.client.client.findUnique({ where: { id }, select: clientSelect });
    if (!row) throw new ResourceNotFoundError();
    return toDto(row);
  }

  private async assertCountry(code: string): Promise<void> {
    const country = await this.db.client.country.findUnique({
      where: { code },
      select: { isActive: true },
    });
    if (!country?.isActive) {
      throw new BusinessRuleError(
        ErrorCode.VALIDATION_FAILED,
        `Unknown or inactive country: ${code}.`,
        400,
      );
    }
  }

  async create(input: CreateClient): Promise<Client> {
    await this.assertCountry(input.countryCode);
    return this.db.client.$transaction(async (tx) => {
      const row = await tx.client.create({ data: input, select: clientSelect });
      await this.audit.record(
        {
          action: 'client.create',
          outcome: 'SUCCESS',
          entityType: 'client',
          entityId: row.id,
          after: input,
        },
        tx,
      );
      return toDto(row);
    });
  }

  async update(id: string, patch: z.infer<typeof updateClientSchema>): Promise<Client> {
    const before = await this.get(id);
    if (patch.countryCode) await this.assertCountry(patch.countryCode);
    if (patch.status === 'INACTIVE' && before.status === 'ACTIVE') {
      const live = await this.db.client.tenant.count({
        where: { clientId: id, status: { in: ['ACTIVE', 'SUSPENDED', 'PROVISIONING'] } },
      });
      if (live > 0) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          `Archive the ${live} tenant(s) of this client before deactivating it.`,
        );
      }
    }
    return this.db.client.$transaction(async (tx) => {
      const row = await tx.client.update({ where: { id }, data: patch, select: clientSelect });
      await this.audit.record(
        {
          action: 'client.update',
          outcome: 'SUCCESS',
          entityType: 'client',
          entityId: id,
          before,
          after: patch,
        },
        tx,
      );
      return toDto(row);
    });
  }
}
