import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  ThrottlerException,
  ThrottlerGuard,
  ThrottlerModule,
  type ThrottlerStorage,
  getStorageToken,
} from '@nestjs/throttler';
import { Redis } from 'ioredis';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { RequestContext } from '../context/request-context.js';
import { AUTH_RATE_LIMIT_METADATA } from './rate-limit.decorators.js';
import { RedisThrottlerStorage } from './redis-throttler-storage.js';
import { appMetrics } from '../observability/metrics.js';

const isAuthRoute = (context: ExecutionContext): boolean =>
  Reflect.getMetadata(AUTH_RATE_LIMIT_METADATA, context.getHandler()) === true;

/** Client Redis partagé (limites de débit) ; null : stockage en mémoire de l'instance */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

@Injectable()
class RedisLifecycle implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis | null) {}
  async onApplicationShutdown() {
    if (!this.redis) return;
    // Connecté : fermeture propre ; sinon (Redis indisponible), arrêt immédiat — quit()
    // attendrait une connexion qui ne vient pas et bloquerait l'arrêt de l'instance
    if (this.redis.status === 'ready') await this.redis.quit().catch(() => undefined);
    else this.redis.disconnect();
  }
}

/**
 * Limite PAR CLIENT (tenant), après l'authentification : un client très actif ne prive pas
 * les autres de capacité (voisin bruyant). Même stockage que les autres limites (Redis).
 */
@Injectable()
export class TenantRateLimitGuard implements CanActivate {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(getStorageToken()) private readonly storage: ThrottlerStorage,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const tenantId = RequestContext.get()?.tenantId;
    if (!tenantId) return true;
    const ttl = this.config.RATE_LIMIT_TTL_SECONDS * 1000;
    const record = await this.storage.increment(
      tenantId,
      ttl,
      this.config.TENANT_RATE_LIMIT_MAX,
      ttl,
      'tenant',
    );
    if (record.isBlocked) throw new ThrottlerException();
    return true;
  }
}

/** Client Redis (une connexion par instance), fermé à l'arrêt */
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        config.REDIS_URL
          ? new Redis(config.REDIS_URL, {
              lazyConnect: false,
              maxRetriesPerRequest: 1,
              enableOfflineQueue: false,
              connectionName: 'ghr-api-ratelimit',
            })
          : null,
    },
    RedisLifecycle,
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule {}

/**
 * Limitation de débit (docs/07 §6, ADR-080) :
 *  - `global` : toutes les routes, par IP ;
 *  - `auth`   : routes d'authentification uniquement (@AuthRateLimited), beaucoup plus stricte ;
 *  - `tenant` : par client, après authentification (TenantRateLimitGuard, module suivant).
 * Stockage Redis (REDIS_URL) partagé par toutes les instances — obligatoire en production —,
 * sinon en mémoire de l'instance (poste de développement, tests).
 */
@Module({
  imports: [
    RedisModule,
    ThrottlerModule.forRootAsync({
      imports: [RedisModule],
      inject: [APP_CONFIG, REDIS_CLIENT],
      useFactory: (config: AppConfig, redis: Redis | null) => {
        const logger = new Logger('RateLimit');
        return {
          throttlers: [
            {
              name: 'global',
              ttl: config.RATE_LIMIT_TTL_SECONDS * 1000,
              limit: config.RATE_LIMIT_MAX,
            },
            {
              name: 'auth',
              ttl: 60_000,
              limit: config.AUTH_RATE_LIMIT_MAX,
              skipIf: (ctx) => !isAuthRoute(ctx),
            },
          ],
          ...(redis
            ? {
                storage: new RedisThrottlerStorage(redis, (error) => {
                  appMetrics.rateLimitStoreError();
                  logger.error(
                    { err: error },
                    'Rate limit store unavailable: requests allowed (fail-open)',
                  );
                }),
              }
            : {}),
        };
      },
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class ThrottlingModule {}

/** Limite par client : enregistrée APRÈS le module de sécurité (tenant authentifié) */
@Module({
  providers: [{ provide: APP_GUARD, useClass: TenantRateLimitGuard }],
})
export class TenantThrottlingModule {}
