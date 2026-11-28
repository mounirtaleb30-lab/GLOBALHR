import type { DependencyCheck, Readiness } from '@ghr/contracts';
import { compareMigrations, listExpectedMigrations } from '@ghr/database';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { AntivirusScanner } from '../../core/files/antivirus.js';
import { ObjectStorage } from '../../core/files/object-storage.js';
import { redisPing } from './redis-ping.js';

const CHECK_TIMEOUT_MS = 2000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`timeout after ${ms} ms`)), ms).unref(),
    ),
  ]);
}

const UNDEFINED_FUNCTION = '42883';

/** Code SQLSTATE PostgreSQL remonté par l'adaptateur Prisma */
function postgresErrorCode(error: unknown): string | undefined {
  const meta = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } })
    .meta;
  return meta?.driverAdapterError?.cause?.originalCode;
}

interface SchemaVersionRow {
  latest_migration: string | null;
  applied_count: number;
}

@Injectable()
export class HealthService {
  private readonly startedAt = Date.now();
  private readonly expectedMigrations = listExpectedMigrations();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly logger: PinoLogger,
    private readonly storage: ObjectStorage,
    private readonly antivirus: AntivirusScanner,
  ) {
    this.logger.setContext(HealthService.name);
  }

  async readiness(): Promise<Readiness> {
    const [{ database, migrations }, redis, storage, antivirus] = await Promise.all([
      this.checkDatabase(),
      this.checkRedis(),
      this.checkStorage(),
      this.checkAntivirus(),
    ]);

    // Stockage et antivirus : seuls les documents en dépendent → service dégradé, pas arrêté
    const ready = database.status === 'up' && migrations.status === 'up';
    const status: Readiness['status'] = !ready
      ? 'down'
      : [redis, storage, antivirus].some((c) => c.status === 'down')
        ? 'degraded'
        : 'ok';

    return {
      status,
      version: this.config.version,
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      checkedAt: new Date().toISOString(),
      checks: { database, migrations, redis, storage, antivirus },
    };
  }

  private async timed(run: () => Promise<boolean>, downMessage: string): Promise<DependencyCheck> {
    const started = performance.now();
    const up = await withTimeout(run(), CHECK_TIMEOUT_MS).catch(() => false);
    return up
      ? { status: 'up', latencyMs: Math.round(performance.now() - started) }
      : { status: 'down', message: downMessage };
  }

  private checkStorage(): Promise<DependencyCheck> {
    if (!this.storage.configured) return Promise.resolve({ status: 'not_configured' });
    return this.timed(() => this.storage.ping(), 'File storage unreachable');
  }

  private checkAntivirus(): Promise<DependencyCheck> {
    if (!this.antivirus.enabled) {
      return Promise.resolve({ status: 'not_configured', message: 'Antivirus disabled' });
    }
    return this.timed(() => this.antivirus.ping(), 'Antivirus unreachable');
  }

  /** Une seule requête : connectivité + version du schéma (fonction ghr_schema_version) */
  private async checkDatabase(): Promise<{
    database: DependencyCheck;
    migrations: DependencyCheck;
  }> {
    const started = performance.now();
    try {
      const rows = await withTimeout(
        this.prisma.client.$queryRaw<SchemaVersionRow[]>`SELECT * FROM public.ghr_schema_version()`,
        CHECK_TIMEOUT_MS,
      );
      const latencyMs = Math.round(performance.now() - started);
      const row = rows[0] ?? { latest_migration: null, applied_count: 0 };
      const status = compareMigrations(
        { latestMigration: row.latest_migration, appliedCount: row.applied_count },
        this.expectedMigrations,
      );
      return {
        database: { status: 'up', latencyMs },
        migrations: status.upToDate
          ? { status: 'up', message: `${row.applied_count} migrations applied` }
          : status.pending === 0 && status.ahead > 0
            ? // Base migrée avant le déploiement de cette version : elle reste servie
              {
                status: 'up',
                message: `${row.applied_count} migrations applied (${status.ahead} ahead of this version)`,
              }
            : { status: 'down', message: `${status.pending} pending migration(s)` },
      };
    } catch (error) {
      // Fonction de version absente : base joignable mais migrations non appliquées
      if (postgresErrorCode(error) === UNDEFINED_FUNCTION) {
        return {
          database: { status: 'up', latencyMs: Math.round(performance.now() - started) },
          migrations: { status: 'down', message: 'Schema not initialized or pending migrations' },
        };
      }
      // Cause détaillée dans les logs uniquement (jamais dans la réponse)
      this.logger.error({ err: error }, 'Database readiness check failed');
      return {
        database: { status: 'down', message: 'Database unreachable' },
        migrations: { status: 'down', message: 'Unknown (database unreachable)' },
      };
    }
  }

  private async checkRedis(): Promise<DependencyCheck> {
    if (!this.config.REDIS_URL) {
      return { status: 'not_configured' };
    }
    const started = performance.now();
    try {
      await redisPing(this.config.REDIS_URL, CHECK_TIMEOUT_MS);
      return { status: 'up', latencyMs: Math.round(performance.now() - started) };
    } catch (error) {
      this.logger.warn({ err: error }, 'Redis readiness check failed');
      return { status: 'down', message: 'Redis unreachable' };
    }
  }
}
