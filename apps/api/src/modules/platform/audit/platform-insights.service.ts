import {
  type AuditEntry,
  type Dashboard,
  TENANT_STATUSES,
  type auditQuerySchema,
} from '@ghr/contracts';
import type { Prisma } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import {
  type CursorPage,
  cursorArgs,
  dayToDate,
  isoDay,
  toCursorPage,
} from '../shared/pagination.js';

type AuditRow = Prisma.PlatformAuditLogGetPayload<object>;

const toAuditDto = (a: AuditRow): AuditEntry => ({
  id: a.id,
  occurredAt: a.occurredAt.toISOString(),
  actorEmail: a.actorEmail,
  ip: a.ip,
  action: a.action,
  entityType: a.entityType,
  entityId: a.entityId,
  tenantId: a.tenantId,
  outcome: a.outcome,
  beforeData: a.beforeData ?? null,
  afterData: a.afterData ?? null,
});

/** Lecture du journal d'administration et indicateurs du tableau de bord (données réelles) */
@Injectable()
export class PlatformInsightsService {
  constructor(private readonly db: PlatformPrismaService) {}

  async audit(query: z.infer<typeof auditQuerySchema>): Promise<CursorPage<AuditEntry>> {
    const occurredAt: Prisma.DateTimeFilter = {};
    if (query.from) occurredAt.gte = dayToDate(query.from);
    if (query.to) occurredAt.lt = new Date(dayToDate(query.to).getTime() + 86_400_000);
    const rows = await this.db.client.platformAuditLog.findMany({
      ...cursorArgs(query, 'occurredAt'),
      where: {
        ...(query.action ? { action: { startsWith: query.action } } : {}),
        ...(query.outcome ? { outcome: query.outcome } : {}),
        ...(query.tenantId ? { tenantId: query.tenantId } : {}),
        ...(query.entityId ? { entityId: query.entityId } : {}),
        ...(query.from || query.to ? { occurredAt } : {}),
      },
    });
    return toCursorPage(rows, query.limit, toAuditDto);
  }

  async dashboard(): Promise<Dashboard> {
    const today = dayToDate(new Date().toISOString().slice(0, 10));
    const in30Days = new Date(today.getTime() + 30 * 86_400_000);
    const since24h = new Date(Date.now() - 86_400_000);
    const prisma = this.db.client;

    const [clientsTotal, clientsActive, tenantGroups, expiring, recent, failedLogins] =
      await Promise.all([
        prisma.client.count(),
        prisma.client.count({ where: { status: 'ACTIVE' } }),
        prisma.tenant.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.license.findMany({
          where: {
            status: 'ACTIVE',
            endsOn: { gte: today, lte: in30Days },
            tenant: { status: { not: 'ARCHIVED' } },
          },
          orderBy: { endsOn: 'asc' },
          take: 10,
          select: {
            id: true,
            tenantId: true,
            plan: true,
            endsOn: true,
            tenant: { select: { name: true } },
          },
        }),
        prisma.platformAuditLog.findMany({
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          take: 10,
        }),
        prisma.platformAuditLog.count({
          where: {
            action: { startsWith: 'platform.auth.' },
            outcome: { in: ['FAILURE', 'DENIED'] },
            occurredAt: { gte: since24h },
          },
        }),
      ]);

    const tenants = Object.fromEntries(TENANT_STATUSES.map((s) => [s, 0])) as Dashboard['tenants'];
    for (const g of tenantGroups) tenants[g.status] = g._count._all;

    return {
      clients: { total: clientsTotal, active: clientsActive },
      tenants,
      expiringLicenses: expiring.map((l) => ({
        licenseId: l.id,
        tenantId: l.tenantId,
        tenantName: l.tenant.name,
        plan: l.plan,
        endsOn: isoDay(l.endsOn)!,
      })),
      recentActivity: recent.map(toAuditDto),
      failedLoginsLast24h: failedLogins,
    };
  }
}
