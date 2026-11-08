import { type ExecutionContext, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { AUTH_RATE_LIMIT_METADATA } from './rate-limit.decorators.js';

const isAuthRoute = (context: ExecutionContext): boolean =>
  Reflect.getMetadata(AUTH_RATE_LIMIT_METADATA, context.getHandler()) === true;

/**
 * Limitation de débit (docs/07 §6) :
 *  - `global` : toutes les routes, par IP ;
 *  - `auth`   : routes d'authentification uniquement (@AuthRateLimited), beaucoup plus stricte.
 * Stockage en mémoire (instance unique) — stockage Redis à l'introduction de Redis (ADR-025).
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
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
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class ThrottlingModule {}
