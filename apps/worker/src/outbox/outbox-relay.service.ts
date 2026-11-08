import type { PrismaClient } from '@ghr/database';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { WORKER_CONFIG, type WorkerConfig } from '../config/worker-config.js';
import { WORKER_PRISMA } from '../database.js';
import {
  DOMAIN_EVENT_HANDLERS,
  type DomainEventHandler,
  type OutboxDomainEvent,
  retryDelayMs,
} from './domain-event.js';

interface OutboxRow {
  id: string;
  tenant_id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  payload: unknown;
  occurred_at: Date;
  attempts: number;
}

export interface BatchResult {
  published: number;
  failed: number;
}

/**
 * Relais Outbox (docs/03-architecture-technique.md §7).
 * Lit les événements non publiés avec FOR UPDATE SKIP LOCKED : plusieurs instances du
 * worker peuvent tourner en parallèle sans traiter deux fois le même événement.
 */
@Injectable()
export class OutboxRelayService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private stopping = false;
  private current: Promise<unknown> = Promise.resolve();
  private readonly handlersByType = new Map<string, DomainEventHandler[]>();

  constructor(
    @Inject(WORKER_PRISMA) private readonly prisma: PrismaClient,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(DOMAIN_EVENT_HANDLERS) handlers: DomainEventHandler[],
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(OutboxRelayService.name);
    for (const handler of handlers) {
      for (const type of handler.eventTypes) {
        this.handlersByType.set(type, [...(this.handlersByType.get(type) ?? []), handler]);
      }
    }
  }

  onApplicationBootstrap(): void {
    if (this.config.NODE_ENV === 'test') return; // les tests pilotent processBatch() explicitement
    this.logger.info(
      {
        pollIntervalMs: this.config.WORKER_OUTBOX_POLL_INTERVAL_MS,
        handlers: [...this.handlersByType.keys()],
      },
      'Outbox relay started',
    );
    this.schedule(0);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.current; // laisse se terminer le lot en cours
  }

  private schedule(delayMs: number): void {
    if (this.stopping) return;
    this.timer = setTimeout(() => {
      this.current = this.tick();
    }, delayMs);
  }

  private async tick(): Promise<void> {
    let fullBatch = false;
    try {
      const result = await this.processBatch();
      fullBatch = result.published + result.failed >= this.config.WORKER_OUTBOX_BATCH_SIZE;
    } catch (error) {
      this.logger.error({ err: error }, 'Outbox relay batch failed');
    }
    // Lot plein : on enchaîne immédiatement ; sinon on attend l'intervalle
    this.schedule(fullBatch ? 0 : this.config.WORKER_OUTBOX_POLL_INTERVAL_MS);
  }

  /** Traite un lot d'événements disponibles (une transaction) */
  async processBatch(): Promise<BatchResult> {
    if (this.running) return { published: 0, failed: 0 };
    this.running = true;
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<OutboxRow[]>`
            SELECT id, tenant_id, aggregate_type, aggregate_id, event_type, payload, occurred_at, attempts
            FROM public.outbox_events
            WHERE published_at IS NULL
              AND available_at <= now()
              AND attempts < ${this.config.WORKER_OUTBOX_MAX_ATTEMPTS}
            ORDER BY available_at, id
            LIMIT ${this.config.WORKER_OUTBOX_BATCH_SIZE}
            FOR UPDATE SKIP LOCKED`;

          const result: BatchResult = { published: 0, failed: 0 };
          for (const row of rows) {
            const event = toEvent(row);
            try {
              await this.dispatch(event);
              await tx.$executeRaw`UPDATE public.outbox_events SET published_at = now() WHERE id = ${event.id}::uuid`;
              result.published++;
            } catch (error) {
              const attempts = event.attempts + 1;
              const delay = retryDelayMs(attempts);
              const message = error instanceof Error ? error.message : String(error);
              await tx.$executeRaw`
                UPDATE public.outbox_events
                SET attempts = ${attempts},
                    last_error = left(${message}, 1000),
                    available_at = now() + make_interval(secs => ${delay / 1000})
                WHERE id = ${event.id}::uuid`;
              result.failed++;
              const exhausted = attempts >= this.config.WORKER_OUTBOX_MAX_ATTEMPTS;
              this.logger[exhausted ? 'error' : 'warn'](
                {
                  eventId: event.id,
                  eventType: event.eventType,
                  tenantId: event.tenantId,
                  attempts,
                  err: error,
                },
                exhausted
                  ? 'Outbox event exhausted its retries (manual action required)'
                  : 'Outbox event failed, retry scheduled',
              );
            }
          }
          return result;
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    } finally {
      this.running = false;
    }
  }

  private async dispatch(event: OutboxDomainEvent): Promise<void> {
    const handlers = this.handlersByType.get(event.eventType) ?? [];
    if (handlers.length === 0) {
      this.logger.debug(
        { eventId: event.id, eventType: event.eventType },
        'No subscriber for event',
      );
      return;
    }
    for (const handler of handlers) {
      await handler.handle(event);
    }
  }
}

function toEvent(row: OutboxRow): OutboxDomainEvent {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    aggregateType: row.aggregate_type,
    aggregateId: row.aggregate_id,
    eventType: row.event_type,
    payload: row.payload,
    occurredAt: row.occurred_at,
    attempts: row.attempts,
  };
}
