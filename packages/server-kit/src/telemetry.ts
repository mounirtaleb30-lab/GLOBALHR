import type { IncomingMessage } from 'node:http';
import { PrometheusExporter } from '@opentelemetry/exporter-prometheus';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { PrismaInstrumentation } from '@prisma/instrumentation';

/**
 * Observabilité (ADR-080) — OpenTelemetry, chargé AVANT l'application (`node --import`) :
 * - traces (HTTP, Express, NestJS, PostgreSQL, Prisma, Redis) vers un collecteur OTLP
 *   (Tempo) si OTEL_EXPORTER_OTLP_ENDPOINT est défini ;
 * - métriques exposées au format Prometheus sur OTEL_METRICS_PORT (réseau interne seulement) ;
 * - identifiants de trace ajoutés aux journaux pino (corrélation journal ↔ trace).
 * Désactivé par défaut (OTEL_ENABLED=true pour l'activer) : aucun coût en développement et
 * en test. Les attributs ne portent jamais de donnée métier (corps, paramètres de requête).
 */
export interface TelemetryOptions {
  serviceName: string;
  serviceVersion: string;
}

let sdk: NodeSDK | undefined;

/** Sondes et métriques : ni tracées ni comptées comme du trafic applicatif */
const QUIET = /^\/(api\/health\/|metrics)/;

export function startTelemetry(
  options: TelemetryOptions,
  env: NodeJS.ProcessEnv = process.env,
): NodeSDK | undefined {
  if (env['OTEL_ENABLED'] !== 'true' || sdk) return sdk;
  const port = Number(env['OTEL_METRICS_PORT'] ?? '9464');
  const traces = env['OTEL_EXPORTER_OTLP_ENDPOINT'] || env['OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'];
  sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: env['OTEL_SERVICE_NAME'] || options.serviceName,
      [ATTR_SERVICE_VERSION]: options.serviceVersion,
      'deployment.environment.name': env['NODE_ENV'] ?? 'development',
    }),
    ...(traces ? { traceExporter: new OTLPTraceExporter() } : {}),
    metricReaders: [new PrometheusExporter({ port, host: env['OTEL_METRICS_HOST'] ?? '0.0.0.0' })],
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (req: IncomingMessage) => QUIET.test(req.url ?? ''),
        // Route seule (jamais les paramètres de requête : jetons, recherches nominatives)
        requestHook: (span, req) => {
          const url = 'url' in req ? (req.url ?? '') : '';
          span.setAttribute('url.path', url.split('?')[0] ?? '');
        },
      }),
      new ExpressInstrumentation(),
      new NestInstrumentation(),
      // Requêtes SQL sans valeurs (paramètres jamais enregistrés)
      new PgInstrumentation({ enhancedDatabaseReporting: false }),
      new PrismaInstrumentation(),
      new IORedisInstrumentation(),
      new PinoInstrumentation(),
    ],
  });
  sdk.start();
  const stop = () => {
    void sdk?.shutdown().catch(() => undefined);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  return sdk;
}
