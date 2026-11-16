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
import { AttendanceService } from './attendance.service.js';
import { ConnectorsService } from './connectors.service.js';
import { addDays, isoDay, toDay } from './time-common.js';

/**
 * Traitement planifié des temps (ADR-071), dans l'API (le worker n'a aucune clé ni accès) :
 * interrogation des connecteurs dont l'échéance est passée (bail par connecteur) et calcul
 * quotidien des journées de la veille (rattrapage jusqu'à 7 jours).
 */
@Injectable()
export class TimeRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly owner = `api-${randomUUID()}`;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private stopping = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
    private readonly connectors: ConnectorsService,
    private readonly attendance: AttendanceService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(TimeRunner.name);
  }

  onApplicationBootstrap(): void {
    if (!this.config.TIME_RUNNER_ENABLED) return;
    const tick = () => {
      if (this.stopping) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Time sweep failed'))
        .finally(() => {
          if (!this.stopping) this.timer = setTimeout(tick, this.config.TIME_RUNNER_INTERVAL_MS);
        });
    };
    this.timer = setTimeout(tick, Math.min(5000, this.config.TIME_RUNNER_INTERVAL_MS));
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  async sweep(): Promise<void> {
    const tenants = await this.prisma.client.tenant.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    for (const { id } of tenants) {
      if (this.stopping) return;
      if (!(await this.capabilities.modules(id)).has('time')) continue;
      await this.processTenant(id);
    }
  }

  processTenant(tenantId: string): Promise<void> {
    return RequestContext.run({ requestId: `time-${randomUUID()}`, tenantId }, async () => {
      for (const id of await this.connectors.claimDue(this.owner)) {
        try {
          await this.connectors.pull(id, 'PULL');
        } catch (error) {
          this.logger.warn({ err: error, tenantId, connectorId: id }, 'Time connector pull failed');
        }
      }
      await this.daily(tenantId);
    });
  }

  /** Journées de la veille (et jours manqués, 7 au plus), une fois par jour */
  private daily(tenantId: string): Promise<void> {
    const yesterday = addDays(new Date().toISOString().slice(0, 10), -1);
    return this.db.run(
      async (tx) => {
        const settings = await tx.timeSettings.findUnique({ where: { tenantId } });
        const last = settings?.lastComputedOn ? isoDay(settings.lastComputedOn) : null;
        if (last && last >= yesterday) return;
        const first =
          last && last > addDays(yesterday, -7) ? addDays(last, 1) : addDays(yesterday, -6);
        const dates: string[] = [];
        for (let d = first; d <= yesterday; d = addDays(d, 1)) dates.push(d);
        await this.attendance.computeAll(tx, dates);
        await tx.timeSettings.upsert({
          where: { tenantId },
          create: { tenantId, allowedNetworks: [], lastComputedOn: toDay(yesterday) },
          update: { lastComputedOn: toDay(yesterday) },
        });
      },
      { timeoutMs: 300_000 },
    );
  }
}
