import { datasetDefinition, reportDefinitionSchema } from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { RequestContext } from '../../core/context/request-context.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { NotificationsService } from '../notifications/index.js';
import { nextRun } from './report-schedule.js';

const SWEEP_MS = 10 * 60_000;

/**
 * Envois programmés (ADR-078) : toutes les 10 minutes, les rapports arrivés à échéance sont
 * signalés (notification et e-mail avec un LIEN, jamais de données) au propriétaire et, si
 * demandé, aux personnes des rôles de partage qui ont accès à la source. Échéance réservée par
 * une mise à jour conditionnelle : une seule instance de l'API envoie.
 */
@Injectable()
export class ReportsRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private stopping = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
    private readonly notifications: NotificationsService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ReportsRunner.name);
  }

  onApplicationBootstrap(): void {
    if (!this.config.REPORTS_RUNNER_ENABLED) return;
    const tick = () => {
      if (this.stopping) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Reports sweep failed'))
        .finally(() => {
          if (!this.stopping) this.timer = setTimeout(tick, SWEEP_MS);
        });
    };
    this.timer = setTimeout(tick, 60_000);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  async sweep(now = new Date()): Promise<void> {
    const tenants = await this.prisma.client.tenant.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    for (const { id } of tenants) {
      if (this.stopping) return;
      try {
        await this.deliver(id, now);
      } catch (error) {
        this.logger.warn({ err: error, tenantId: id }, 'Scheduled reports failed');
      }
    }
  }

  /** Envoie les rapports à échéance du client ; renvoie le nombre de rapports signalés */
  deliver(tenantId: string, now = new Date()): Promise<number> {
    return this.inTenant(tenantId, async (tx) => {
      const due = await tx.reportSchedule.findMany({
        where: { isActive: true, nextRunAt: { lte: now } },
        include: { report: { include: { shares: true } } },
      });
      let sent = 0;
      for (const s of due) {
        const claimed = await tx.reportSchedule.updateMany({
          where: { reportId: s.reportId, nextRunAt: s.nextRunAt },
          data: { lastRunAt: now, nextRunAt: nextRun(s, now) },
        });
        if (claimed.count !== 1) continue;
        const definition = reportDefinitionSchema.safeParse(s.report.definition);
        if (!definition.success) continue;
        const recipients = await this.recipients(
          tx,
          tenantId,
          s.report.ownerId,
          s.includeShared ? s.report.shares.map((x) => x.roleId) : [],
          datasetDefinition(definition.data.dataset).permission,
          datasetDefinition(definition.data.dataset).module,
        );
        if (!recipients.length) continue;
        await this.notifications.notify(tx, {
          eventType: 'report.ready',
          tenantId,
          recipients,
          values: { reportName: s.report.name },
          link: `/app/reports/${s.reportId}`,
          entity: { type: 'report', id: s.reportId },
          dedupKey: `report.ready:${s.reportId}:${s.nextRunAt!.toISOString()}`,
        });
        sent += 1;
      }
      return sent;
    });
  }

  /** Propriétaire et, si demandé, personnes des rôles de partage ayant accès à la source */
  private async recipients(
    tx: TenantTransaction,
    tenantId: string,
    ownerId: string,
    roleIds: string[],
    permission: Parameters<Awaited<ReturnType<CapabilityService['load']>>['has']>[0],
    module: string | undefined,
  ): Promise<string[]> {
    if (module && !(await this.capabilities.modules(tenantId)).has(module)) return [];
    const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    const shared = roleIds.length
      ? await tx.userRoleAssignment.findMany({
          where: {
            roleId: { in: roleIds },
            status: 'ACTIVE',
            validFrom: { lte: today },
            OR: [{ validTo: null }, { validTo: { gt: today } }],
            user: { status: 'ACTIVE' },
          },
          select: { userId: true },
        })
      : [];
    const out: string[] = [];
    for (const userId of [...new Set([ownerId, ...shared.map((r) => r.userId)])].slice(0, 200)) {
      const caps = await this.capabilities.load(tenantId, userId);
      const canOpen =
        userId === ownerId
          ? caps.has('report.definition:manage') || caps.has('report.shared:read')
          : caps.has('report.shared:read');
      if (canOpen && caps.has(permission)) out.push(userId);
    }
    return out;
  }

  private inTenant<T>(tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return RequestContext.run({ requestId: `reports-${randomUUID()}`, tenantId }, () =>
      this.db.run(fn),
    );
  }
}
