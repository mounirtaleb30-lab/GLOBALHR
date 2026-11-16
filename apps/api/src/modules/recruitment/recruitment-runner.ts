import { DEFAULT_PIPELINE, DEFAULT_SCORECARD } from '@ghr/contracts';
import { Prisma } from '@ghr/database';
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
import { CandidatesService } from './candidates.service.js';
import { utcToday } from './recruitment-common.js';

const HOUR = 3_600_000;

/**
 * Protection des données candidats (ADR-072) : une fois par jour et par client, les
 * candidats arrivés à échéance de conservation sont anonymisés (jour réservé par une mise à
 * jour conditionnelle : une seule instance de l'API le traite).
 */
@Injectable()
export class RecruitmentRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private stopping = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
    private readonly candidates: CandidatesService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(RecruitmentRunner.name);
  }

  onApplicationBootstrap(): void {
    if (!this.config.RECRUITMENT_RUNNER_ENABLED) return;
    const tick = () => {
      if (this.stopping) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Recruitment sweep failed'))
        .finally(() => {
          if (!this.stopping) this.timer = setTimeout(tick, HOUR);
        });
    };
    this.timer = setTimeout(tick, 30_000);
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
      if (!(await this.capabilities.modules(id)).has('recruitment')) continue;
      try {
        await this.processTenant(id);
      } catch (error) {
        this.logger.warn({ err: error, tenantId: id }, 'Candidate retention failed');
      }
    }
  }

  /** Traite le client si la journée n'a pas encore été réservée ; renvoie le nombre anonymisé */
  processTenant(tenantId: string): Promise<number> {
    return RequestContext.run({ requestId: `recruitment-${randomUUID()}`, tenantId }, async () => {
      const today = utcToday();
      const claimed = await this.db.run(async (tx) => {
        const updated = await tx.recruitmentSettings.updateMany({
          where: {
            tenantId,
            OR: [{ lastRetentionRun: null }, { lastRetentionRun: { lt: today } }],
          },
          data: { lastRetentionRun: today },
        });
        if (updated.count === 1) return true;
        if (
          await tx.recruitmentSettings.findUnique({
            where: { tenantId },
            select: { tenantId: true },
          })
        )
          return false;
        try {
          await tx.recruitmentSettings.create({
            data: {
              tenantId,
              stages: DEFAULT_PIPELINE as unknown as Prisma.InputJsonValue,
              scorecard: DEFAULT_SCORECARD as unknown as Prisma.InputJsonValue,
              lastRetentionRun: today,
            },
          });
          return true;
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
            return false;
          throw error;
        }
      });
      if (!claimed) return 0;
      const count = await this.candidates.anonymizeExpired();
      if (count) this.logger.info({ tenantId, count }, 'Candidates anonymized (retention)');
      return count;
    });
  }
}
