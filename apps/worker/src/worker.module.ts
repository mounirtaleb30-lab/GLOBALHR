import type { PrismaClient } from '@ghr/database';
import { createLoggerOptions } from '@ghr/server-kit';
import {
  type DynamicModule,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
  type Provider,
} from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { AuditSealerService } from './audit/audit-sealer.service.js';
import { WORKER_CONFIG, type WorkerConfig } from './config/worker-config.js';
import { WORKER_PRISMA, workerPrismaProvider } from './database.js';
import { DOMAIN_EVENT_HANDLERS, type DomainEventHandler } from './outbox/domain-event.js';
import { LeaversAccessService } from './employee/leavers-access.service.js';
import { LeaveAccrualsService } from './leave/leave-accruals.service.js';
import { OrgClosureRefresherService } from './organization/org-closure-refresher.service.js';
import { OutboxRelayService } from './outbox/outbox-relay.service.js';

@Injectable()
class PrismaShutdown implements OnApplicationShutdown {
  constructor(@Inject(WORKER_PRISMA) private readonly prisma: PrismaClient) {}
  async onApplicationShutdown(): Promise<void> {
    await this.prisma.$disconnect();
  }
}

export interface WorkerModuleOptions {
  /**
   * Abonnés aux événements de domaine. Phase 2 : aucun abonné métier — les événements
   * sont relayés et marqués publiés. Les modules (notifications, paie…) s'y ajouteront.
   */
  handlers?: DomainEventHandler[];
}

@Module({})
export class WorkerModule {
  static forRoot(config: WorkerConfig, options: WorkerModuleOptions = {}): DynamicModule {
    const providers: Provider[] = [
      { provide: WORKER_CONFIG, useValue: Object.freeze(config) },
      { provide: DOMAIN_EVENT_HANDLERS, useValue: options.handlers ?? [] },
      workerPrismaProvider,
      PrismaShutdown,
      OutboxRelayService,
      AuditSealerService,
      OrgClosureRefresherService,
      LeaversAccessService,
      LeaveAccrualsService,
    ];
    return {
      module: WorkerModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: createLoggerOptions({
            level: config.LOG_LEVEL,
            service: 'ghr-worker',
            version: config.version,
            pretty: config.LOG_PRETTY,
          }),
        }),
      ],
      providers,
      exports: [
        OutboxRelayService,
        AuditSealerService,
        OrgClosureRefresherService,
        LeaversAccessService,
        LeaveAccrualsService,
      ],
    };
  }
}
