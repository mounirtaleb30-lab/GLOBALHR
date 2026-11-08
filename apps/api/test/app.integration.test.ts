/**
 * Tests de bout en bout de l'API (chaîne HTTP complète, base de test réelle).
 */
import 'reflect-metadata';
import {
  ErrorCode,
  PROBLEM_JSON_CONTENT_TYPE,
  problemDetailsSchema,
  readinessSchema,
} from '@ghr/contracts';
import { listExpectedMigrations } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { testConfig } from './test-config.js';
import { ProbeModule } from './probe.module.js';

let app: NestExpressApplication;

beforeAll(async () => {
  app = await createApp(testConfig(), { extraModules: [ProbeModule] });
  await app.init();
});

afterAll(async () => {
  await app.close();
});

const http = () => request(app.getHttpServer());

describe('Sondes de santé', () => {
  it('GET /api/health/live → 200', async () => {
    const res = await http().get('/api/health/live').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('GET /api/health/ready → 200 avec base joignable et migrations à jour', async () => {
    const res = await http().get('/api/health/ready').expect(200);
    const body = readinessSchema.parse(res.body);
    expect(body.status).toBe('ok');
    expect(body.checks.database.status).toBe('up');
    expect(body.checks.migrations).toEqual({
      status: 'up',
      message: `${listExpectedMigrations().length} migrations applied`,
    });
    expect(body.checks.redis.status).toBe('not_configured');
    // Fichiers non configurés : signalés, sans dégrader le service (ADR-055)
    expect(body.checks.storage).toEqual({ status: 'not_configured' });
    expect(body.checks.antivirus).toEqual({
      status: 'not_configured',
      message: 'Antivirus disabled',
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('GET /api/health/ready → 503 sans détail technique si la base est injoignable', async () => {
    const broken = await createApp(
      testConfig({ DATABASE_URL: 'postgresql://ghr_app:wrong@127.0.0.1:1/ghr_test' }),
    );
    await broken.init();
    try {
      const res = await request(broken.getHttpServer()).get('/api/health/ready').expect(503);
      expect(res.body.status).toBe('down');
      expect(res.body.checks.database).toEqual({ status: 'down', message: 'Database unreachable' });
      expect(JSON.stringify(res.body)).not.toMatch(/127\.0\.0\.1|ghr_app|ECONNREFUSED/);
    } finally {
      await broken.close();
    }
  });
});

describe('Erreurs normalisées RFC 9457', () => {
  it('route inconnue → 404 application/problem+json avec requestId', async () => {
    const res = await http().get('/api/v1/does-not-exist').expect(404);
    expect(res.headers['content-type']).toContain(PROBLEM_JSON_CONTENT_TYPE);
    const problem = problemDetailsSchema.parse(JSON.parse(res.text));
    expect(problem.code).toBe(ErrorCode.NOT_FOUND);
    expect(problem.instance).toBe('/api/v1/does-not-exist');
    expect(problem.requestId).toBe(res.headers['x-request-id']);
  });

  it('erreur inattendue → 500 générique, sans fuite d’information', async () => {
    const res = await http().get('/api/v1/probe/crash').expect(500);
    const problem = problemDetailsSchema.parse(JSON.parse(res.text));
    expect(problem.code).toBe(ErrorCode.INTERNAL_ERROR);
    expect(res.text).not.toMatch(/employee_salaries|SELECT|relation|at \w+ \(/);
  });

  it('JSON malformé → 400', async () => {
    const res = await http()
      .post('/api/v1/probe/echo')
      .set('Content-Type', 'application/json')
      .send('{"name": ')
      .expect(400);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.BAD_REQUEST);
  });

  it('corps trop volumineux → 413', async () => {
    const res = await http()
      .post('/api/v1/probe/echo')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ name: 'x'.repeat(1_100_000) }))
      .expect(413);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.PAYLOAD_TOO_LARGE);
  });
});

describe('Validation stricte des entrées (Zod / Standard Schema)', () => {
  it('accepte et transmet un corps valide', async () => {
    const res = await http()
      .post('/api/v1/probe/echo')
      .send({ name: 'Atlas', quantity: 3 })
      .expect(201);
    expect(res.body).toEqual({ name: 'Atlas', quantity: 3 });
  });

  it('refuse un corps invalide avec le détail des champs', async () => {
    const res = await http()
      .post('/api/v1/probe/echo')
      .send({ name: 'A', quantity: -1 })
      .expect(400);
    const problem = problemDetailsSchema.parse(JSON.parse(res.text));
    expect(problem.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(problem.errors?.map((e) => e.path).sort()).toEqual(['name', 'quantity']);
  });

  it('refuse un champ non déclaré (anti mass-assignment : tenantId)', async () => {
    const res = await http()
      .post('/api/v1/probe/echo')
      .send({ name: 'Atlas', tenantId: '00000000-0000-0000-0000-000000000000' })
      .expect(400);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.VALIDATION_FAILED);
  });
});

describe('En-têtes de sécurité et corrélation', () => {
  it('pose les en-têtes de sécurité et masque la technologie', async () => {
    const res = await http().get('/api/health/live');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toContain('max-age=');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('renvoie l’identifiant de corrélation fourni par un proxy, s’il est sûr', async () => {
    const res = await http().get('/api/health/live').set('X-Request-Id', 'edge-proxy-0001');
    expect(res.headers['x-request-id']).toBe('edge-proxy-0001');
  });

  it('remplace un identifiant de corrélation dangereux', async () => {
    const res = await http().get('/api/health/live').set('X-Request-Id', 'bad id with spaces');
    expect(res.headers['x-request-id']).not.toBe('bad id with spaces');
  });
});

describe('Documentation OpenAPI', () => {
  it('sert la spécification OpenAPI quand elle est activée', async () => {
    const res = await http().get('/api/docs/openapi.json').expect(200);
    expect(res.body.info.title).toBe('GLOBAL HR PLATFORM API');
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining(['/api/health/live', '/api/health/ready']),
    );
  });
});

describe('Limitation de débit', () => {
  it('répond 429 RATE_LIMITED au-delà du quota', async () => {
    const limited = await createApp(testConfig({ RATE_LIMIT_MAX: '3' }), {
      extraModules: [ProbeModule],
    });
    await limited.init();
    try {
      const agent = request(limited.getHttpServer());
      for (let i = 0; i < 3; i++) await agent.get('/api/v1/probe/ping').expect(200);
      const res = await agent.get('/api/v1/probe/ping').expect(429);
      expect(JSON.parse(res.text).code).toBe(ErrorCode.RATE_LIMITED);
      // Les sondes d'exploitation ne sont jamais limitées
      await agent.get('/api/health/live').expect(200);
    } finally {
      await limited.close();
    }
  });
});
