import { createLoggerOptions } from '@ghr/server-kit';
import { Module } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { LoggerModule } from 'nestjs-pino';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { RequestContext } from '../context/request-context.js';

/** Routes de sonde exclues des logs d'accès (bruit) */
const QUIET_ROUTES = new Set(['/api/health/live']);

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        pinoHttp: {
          ...createLoggerOptions({
            level: config.LOG_LEVEL,
            service: 'ghr-api',
            version: config.version,
            pretty: config.LOG_PRETTY,
          }),
          // L'identifiant est attribué par requestContextMiddleware (premier middleware)
          genReqId: (req: IncomingMessage) => req.id ?? 'unknown',
          customProps: () => {
            const ctx = RequestContext.get();
            return ctx?.tenantId ? { tenantId: ctx.tenantId, userId: ctx.userId } : {};
          },
          autoLogging: { ignore: (req: IncomingMessage) => QUIET_ROUTES.has(req.url ?? '') },
          customLogLevel: (_req: IncomingMessage, res: { statusCode: number }, err?: Error) =>
            err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
          // Le détail des erreurs est journalisé par ProblemDetailsFilter : pas de doublon ici
          customErrorObject: () => ({}),
          serializers: {
            res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
            req: (req: { id: string; method: string; url: string; remoteAddress?: string }) => ({
              id: req.id,
              method: req.method,
              url: req.url,
              remoteAddress: req.remoteAddress,
            }),
          },
        },
      }),
    }),
  ],
})
export class LoggingModule {}
