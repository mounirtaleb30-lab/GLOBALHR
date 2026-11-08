import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import type { AppConfig } from '../config/app-config.js';

export const SWAGGER_UI_PATH = 'api/docs';
export const OPENAPI_JSON_PATH = 'api/docs/openapi.json';

export function buildOpenApiDocument(app: INestApplication, config: AppConfig): OpenAPIObject {
  const options = new DocumentBuilder()
    .setTitle('GLOBAL HR PLATFORM API')
    .setDescription(
      [
        'API REST de la plateforme SIRH multi-tenant.',
        '',
        '- Préfixe des ressources métier : `/api/v1`',
        '- Erreurs : `application/problem+json` (RFC 9457) avec un `code` stable et un `requestId`',
        '- Listes : pagination par curseur obligatoire (`limit` ≤ 100)',
        '- Corrélation : en-tête `X-Request-Id` renvoyé sur chaque réponse',
      ].join('\n'),
    )
    .setVersion(config.version)
    .build();
  return SwaggerModule.createDocument(app, options);
}

/** Interface Swagger + JSON OpenAPI — à désactiver en production (SWAGGER_ENABLED=false) */
export function setupSwagger(app: INestApplication, config: AppConfig): void {
  const document = buildOpenApiDocument(app, config);
  SwaggerModule.setup(SWAGGER_UI_PATH, app, document, {
    jsonDocumentUrl: OPENAPI_JSON_PATH,
    customSiteTitle: 'GLOBAL HR PLATFORM — API',
  });
}
