import { type PrismaClient, sealTenantAudit } from '@ghr/database';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';
import { WORKER_PRISMA } from '../database.js';

export interface SealRunResult {
  tenants: number;
  sealed: number;
  rows: number;
  failed: number;
}

/**
 * Scellement périodique du journal d'audit de chaque tenant (ADR-046) : un bloc par tenant
 * et par passage, sur les lignes de plus de 5 minutes. Plusieurs instances peuvent tourner :
 * le numéro de sceau unique par tenant empêche les doublons (le perdant ignore l'erreur).
 */
@Injectable()
export class AuditSealerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private stopping = false;
  private current: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(WORKER_PRISMA) private readonly prisma: PrismaClient,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AuditSealerService.name);
  }

  onApplicationBootstrap(): void {
    if (this.config.NODE_ENV === 'test') return; // les tests pilotent sealAll() explicitement
    this.logger.info(
      { intervalMs: this.config.WORKER_AUDIT_SEAL_INTERVAL_MS },
      'Audit sealer started',
    );
    this.schedule(10_000);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.current;
  }

  private schedule(delayMs: number): void {
    if (this.stopping) return;
    this.timer = setTimeout(() => {
      this.current = this.sealAll()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Audit sealing failed'))
        .finally(() => this.schedule(this.config.WORKER_AUDIT_SEAL_INTERVAL_MS));
    }, delayMs);
  }

  /** Un passage sur tous les tenants (`delayMs` : réduit uniquement par les tests) */
  async sealAll(options: { delayMs?: number } = {}): Promise<SealRunResult> {
    const tenants = await this.prisma.tenant.findMany({
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const result: SealRunResult = { tenants: tenants.length, sealed: 0, rows: 0, failed: 0 };
    for (const { id } of tenants) {
      if (this.stopping) break;
      try {
        const seal = await sealTenantAudit(this.prisma, id, options);
        if (seal) {
          result.sealed++;
          result.rows += seal.rowCount;
        }
      } catch (error) {
        // Concurrence entre instances (seq déjà pris) ou incident ponctuel : passage suivant
        result.failed++;
        this.logger.warn({ tenantId: id, err: error }, 'Audit seal skipped for tenant');
      }
    }
    if (result.sealed > 0 || result.failed > 0) this.logger.info(result, 'Audit sealing pass');
    return result;
  }
}
