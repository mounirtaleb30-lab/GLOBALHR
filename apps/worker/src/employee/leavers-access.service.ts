import { type PrismaClient, disableLeaversAccess } from '@ghr/database';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';
import { WORKER_PRISMA } from '../database.js';

export interface LeaversRunResult {
  tenants: number;
  disabled: number;
  failed: number;
}

/**
 * Retrait des accès à la date de sortie (T5-08, ADR-054) : comptes des collaborateurs sortis
 * désactivés, sessions fermées. Passage horaire, idempotent ; l'API traite elle-même les
 * départs déjà effectifs au moment de leur saisie.
 */
@Injectable()
export class LeaversAccessService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private stopping = false;
  private current: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(WORKER_PRISMA) private readonly prisma: PrismaClient,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(LeaversAccessService.name);
  }

  onApplicationBootstrap(): void {
    if (this.config.NODE_ENV === 'test') return; // les tests pilotent runAll()
    this.schedule(20_000);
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
        .catch((error: unknown) => this.logger.error({ err: error }, 'Leavers access pass failed'))
        .finally(() => this.schedule(this.config.WORKER_LEAVERS_INTERVAL_MS));
    }, delayMs);
  }

  async runAll(): Promise<LeaversRunResult> {
    const tenants = await this.prisma.tenant.findMany({
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const result: LeaversRunResult = { tenants: tenants.length, disabled: 0, failed: 0 };
    for (const { id } of tenants) {
      if (this.stopping) break;
      try {
        result.disabled += await disableLeaversAccess(this.prisma, id);
      } catch (error) {
        result.failed++;
        this.logger.warn({ tenantId: id, err: error }, 'Leavers access pass skipped for tenant');
      }
    }
    if (result.disabled > 0 || result.failed > 0) this.logger.info(result, 'Leavers access pass');
    return result;
  }
}
