import { type PrismaClient, runLeaveAccruals } from '@ghr/database';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';
import { WORKER_PRISMA } from '../database.js';

export interface LeaveAccrualRunResult {
  tenants: number;
  entries: number;
  failed: number;
}

/**
 * Acquisition automatique des congés, clôture annuelle (report, expiration du surplus) et
 * expiration des jours reportés (ADR-059). Passage horaire, idempotent (un mois n'est jamais
 * crédité deux fois), pour les seuls tenants dont le module « leave » est activé.
 */
@Injectable()
export class LeaveAccrualsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private stopping = false;
  private current: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(WORKER_PRISMA) private readonly prisma: PrismaClient,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(LeaveAccrualsService.name);
  }

  onApplicationBootstrap(): void {
    if (this.config.NODE_ENV === 'test') return; // les tests pilotent runAll()
    this.schedule(30_000);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.current;
  }

  private schedule(delayMs: number): void {
    if (this.stopping) return;
    this.timer = setTimeout(() => {
      this.current = this.runAll()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Leave accrual pass failed'))
        .finally(() => this.schedule(this.config.WORKER_LEAVE_ACCRUAL_INTERVAL_MS));
    }, delayMs);
  }

  async runAll(options: { today?: string } = {}): Promise<LeaveAccrualRunResult> {
    const tenants = await this.prisma.tenant.findMany({
      where: { status: 'ACTIVE', modules: { some: { moduleCode: 'leave', enabled: true } } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const result: LeaveAccrualRunResult = { tenants: tenants.length, entries: 0, failed: 0 };
    for (const { id } of tenants) {
      if (this.stopping) break;
      try {
        result.entries += (await runLeaveAccruals(this.prisma, id, options)).entries;
      } catch (error) {
        result.failed++;
        this.logger.warn({ tenantId: id, err: error }, 'Leave accrual pass skipped for tenant');
      }
    }
    if (result.entries > 0 || result.failed > 0) this.logger.info(result, 'Leave accrual pass');
    return result;
  }
}
