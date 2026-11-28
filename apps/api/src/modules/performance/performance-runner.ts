import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { RequestContext } from '../../core/context/request-context.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { ReviewsService } from './reviews.service.js';

const HOUR = 3_600_000;

/**
 * Ouverture datée des évaluations (ADR-086) : chaque heure, les évaluations dont les objectifs
 * sont validés passent à l'auto-évaluation (ou à l'évaluation du manager) quand la date
 * d'ouverture de leur campagne est atteinte ; chacun est prévenu. Transition conditionnelle :
 * plusieurs instances peuvent tourner sans doublon.
 */
@Injectable()
export class PerformanceRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private stopping = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly capabilities: CapabilityService,
    private readonly reviews: ReviewsService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(PerformanceRunner.name);
  }

  onApplicationBootstrap(): void {
    if (!this.config.PERFORMANCE_RUNNER_ENABLED) return;
    const tick = () => {
      if (this.stopping) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Performance sweep failed'))
        .finally(() => {
          if (!this.stopping) this.timer = setTimeout(tick, HOUR);
        });
    };
    this.timer = setTimeout(tick, 45_000);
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
      if (!(await this.capabilities.modules(id)).has('performance')) continue;
      try {
        await this.processTenant(id);
      } catch (error) {
        this.logger.warn({ err: error, tenantId: id }, 'Evaluation opening failed');
      }
    }
  }

  /** Ouvre les évaluations arrivées à leur date ; renvoie le nombre ouvert */
  processTenant(tenantId: string): Promise<number> {
    return RequestContext.run({ requestId: `performance-${randomUUID()}`, tenantId }, async () => {
      const opened = await this.reviews.openDueEvaluations();
      if (opened) this.logger.info({ tenantId, opened }, 'Evaluations opened');
      return opened;
    });
  }
}
