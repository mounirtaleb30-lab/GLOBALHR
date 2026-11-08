/**
 * Exporte la spécification OpenAPI dans docs/api/openapi.json (versionnée avec le code).
 * Usage : pnpm --filter @ghr/api build && pnpm --filter @ghr/api openapi:export
 * N'ouvre aucun port ; la base de données n'est pas sollicitée.
 */
import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildOpenApiDocument } from './bootstrap/swagger.js';
import { createApp } from './bootstrap/create-app.js';
import { loadAppConfig } from './config/app-config.js';

const config = loadAppConfig({ SWAGGER_ENABLED: 'false', LOG_LEVEL: 'warn' });
const app = await createApp(config);
await app.init();
const document = buildOpenApiDocument(app, config);
const target = resolve(import.meta.dirname, '../../../docs/api/openapi.json');
mkdirSync(resolve(target, '..'), { recursive: true });
writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
await app.close();
console.log(`OpenAPI written to ${target}`);
