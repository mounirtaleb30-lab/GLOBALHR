import { type Type, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from '../app.module.js';
import type { AppConfig } from '../config/app-config.js';
import { requestContextMiddleware } from '../core/context/request-context.middleware.js';
import { securityHeaders } from '../core/security/security-headers.js';
import { createValidationPipe } from '../core/validation/validation.pipe.js';
import { setupSwagger } from './swagger.js';

/**
 * Construit l'application (sans écouter de port) : utilisée par main.ts ET par les tests,
 * pour que les tests exercent exactement la même chaîne de middlewares.
 */
export async function createApp(
  config: AppConfig,
  options: { extraModules?: Type[] } = {},
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.forRoot(config, options.extraModules),
    {
      bufferLogs: true,
      bodyParser: false,
      // Corps brut conservé (req.rawBody) : signature HMAC des pointeuses (ADR-071)
      rawBody: true,
    },
  );
  app.useLogger(app.get(Logger));
  app.flushLogs();

  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);

  // Ordre significatif : corrélation → en-têtes de sécurité → parsing borné du corps
  app.use(requestContextMiddleware);
  app.use(securityHeaders());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: config.BODY_LIMIT });
  // Pointages envoyés en CSV par une pointeuse (ADR-071)
  app.useBodyParser('text', { type: ['text/csv', 'text/plain'], limit: config.BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: config.BODY_LIMIT, extended: false });
  // Dépôt de fichiers (ADR-055) : contenu binaire brut, borné ; le type réel est contrôlé
  // ensuite d'après la signature du contenu (jamais d'après cet en-tête)
  app.useBodyParser('raw', {
    type: 'application/octet-stream',
    limit: `${config.FILE_MAX_SIZE_MB}mb`,
  });

  // CORS explicite (audit GHR-07) : le frontend est servi sur la MÊME origine (proxy
  // Next.js / Caddy) ; seule l'origine WEB_ORIGIN reçoit les en-têtes CORS, toute autre
  // origine (et une requête sans Origin) n'en reçoit aucun : le navigateur bloque.
  const allowedOrigin = new URL(config.WEB_ORIGIN).origin;
  app.enableCors({
    origin: (origin, callback) => callback(null, origin === allowedOrigin),
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 86_400,
  });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(createValidationPipe());
  app.enableShutdownHooks();

  if (config.SWAGGER_ENABLED) {
    setupSwagger(app, config);
  }
  return app;
}
