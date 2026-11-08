import { type PrismaClient, refreshOrgClosureIfStale } from '@ghr/database';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';
import { WORKER_PRISMA } from '../database.js';

export interface ClosureRunResult {
  tenants: number;
  refreshed: number;
  failed: number;
}

/**
 * Table de fermeture de la structure en vigueur (ADR-052) : l'API la recalcule à chaque
 * changement ; ce passage la recalcule quand la DATE change (une version planifiée entre
 * en vigueur sans qu'aucune requête ne la touche). Idempotent, sans risque multi-instance
 * (verrou consultatif par tenant dans la fonction SQL).
 */
@Injectable()
export class OrgClosureRefresherService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private stopping = false;
  private current: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(WORKER_PRISMA) private readonly prisma: PrismaClient,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(OrgClosureRefresherService.name);
  }

  onApplicationBootstrap(): void {
    if (this.config.NODE_ENV === 'test') return; // les tests pilotent refreshAll()
    this.schedule(15_000);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.current;
  }

  private schedule(delayMs: number): void {
    if (this.stopping) return;
    this.timer = setTimeout(() => {
      this.current = this.refreshAll()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Org closure refresh failed'))
        .finally(() => this.schedule(this.config.WORKER_ORG_CLOSURE_INTERVAL_MS));
    }, delayMs);
  }

  async refreshAll(): Promise<ClosureRunResult> {
    const tenants = await this.prisma.tenant.findMany({
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const result: ClosureRunResult = { tenants: tenants.length, refreshed: 0, failed: 0 };
    for (const { id } of tenants) {
      if (this.stopping) break;
      try {
        if (await refreshOrgClosureIfStale(this.prisma, id)) result.refreshed++;
      } catch (error) {
        result.failed++;
        this.logger.warn({ tenantId: id, err: error }, 'Org closure refresh skipped for tenant');
      }
    }
    if (result.refreshed > 0 || result.failed > 0) this.logger.info(result, 'Org closure pass');
    return result;
  }
}
