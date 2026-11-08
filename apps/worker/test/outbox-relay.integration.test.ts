/**
 * Relais Outbox sur base réelle, avec le rôle ghr_worker.
 */
import 'reflect-metadata';
import { loadWorkspaceEnv } from '@ghr/server-kit';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadWorkerConfig } from '../src/config/worker-config.js';
import type { DomainEventHandler, OutboxDomainEvent } from '../src/outbox/domain-event.js';
import { AuditSealerService } from '../src/audit/audit-sealer.service.js';
import { LeaversAccessService } from '../src/employee/leavers-access.service.js';
import { OrgClosureRefresherService } from '../src/organization/org-closure-refresher.service.js';
import { OutboxRelayService } from '../src/outbox/outbox-relay.service.js';
import { WorkerModule } from '../src/worker.module.js';

loadWorkspaceEnv(import.meta.dirname);

const received: OutboxDomainEvent[] = [];
let failNext = false;

const recordingHandler: DomainEventHandler = {
  name: 'recording',
  eventTypes: ['Test.Recorded'],
  async handle(event) {
    if (failNext) {
      failNext = false;
      throw new Error('downstream unavailable');
    }
    received.push(event);
  },
};

let ctx: INestApplicationContext;
let relay: OutboxRelayService;
let owner: pg.Pool;
let app: pg.Pool;
let tenantId: string;

beforeAll(async () => {
  owner = new pg.Pool({ connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] });
  app = new pg.Pool({ connectionString: process.env['TEST_DATABASE_URL'] });

  // Tenant dédié au test (la table platform.tenants n'est écrite que par le propriétaire)
  tenantId = uuidv7();
  const clientId = uuidv7();
  await owner.query(
    `INSERT INTO platform.languages (code, labels, updated_at) VALUES ('fr', '{"fr":"Français"}', now()) ON CONFLICT DO NOTHING`,
  );
  await owner.query(
    `INSERT INTO platform.currencies (code, labels, updated_at) VALUES ('MAD', '{"fr":"Dirham"}', now()) ON CONFLICT DO NOTHING`,
  );
  await owner.query(
    `INSERT INTO platform.countries (code, alpha3, labels, default_currency, default_locale, default_timezone, updated_at)
     VALUES ('MA', 'MAR', '{"fr":"Maroc"}', 'MAD', 'fr', 'Africa/Casablanca', now()) ON CONFLICT DO NOTHING`,
  );
  await owner.query(
    `INSERT INTO platform.clients (id, name, legal_name, country_code, updated_at) VALUES ($1, 'Outbox Test', 'Outbox Test SA', 'MA', now())`,
    [clientId],
  );
  await owner.query(
    `INSERT INTO platform.tenants (id, client_id, slug, name, status, updated_at)
     VALUES ($1, $2, $3, 'Outbox Test', 'ACTIVE', now())`,
    [tenantId, clientId, `outbox-${tenantId.slice(-12)}`],
  );

  const config = loadWorkerConfig({
    NODE_ENV: 'test',
    WORKER_DATABASE_URL: process.env['TEST_WORKER_DATABASE_URL'] ?? '',
    LOG_LEVEL: 'silent',
    WORKER_OUTBOX_MAX_ATTEMPTS: '3',
  });
  ctx = await NestFactory.createApplicationContext(
    WorkerModule.forRoot(config, { handlers: [recordingHandler] }),
    {
      logger: false,
    },
  );
  relay = ctx.get(OutboxRelayService);
});

afterAll(async () => {
  await ctx.close();
  await Promise.all([owner.end(), app.end()]);
});

/**
 * La base de test est partagée : d'autres suites (API) y laissent des événements. Chaque test
 * part d'une file vidée, pour que le lot traité ne contienne que ses propres événements.
 */
async function drain(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const { published, failed } = await relay.processBatch();
    if (published + failed === 0) return;
  }
  throw new Error('Outbox backlog could not be drained');
}

beforeEach(async () => {
  failNext = false;
  await drain();
  received.length = 0;
});

/** Écrit un événement comme le ferait un module métier : rôle ghr_app, contexte tenant, transaction validée */
async function emit(eventType: string, payload: object): Promise<string> {
  const id = uuidv7();
  const client = await app.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    await client.query(
      `INSERT INTO outbox_events (id, tenant_id, aggregate_type, aggregate_id, event_type, payload)
       VALUES ($1, $2, 'test', $3, $4, $5)`,
      [id, tenantId, uuidv7(), eventType, JSON.stringify(payload)],
    );
    await client.query('COMMIT');
  } finally {
    client.release();
  }
  return id;
}

/** Requête du propriétaire DANS le contexte du tenant (la RLS forcée s'applique aussi à lui) */
async function asOwner<T extends pg.QueryResultRow>(sql: string, params: unknown[]): Promise<T[]> {
  const client = await owner.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    const { rows } = await client.query<T>(sql, params);
    await client.query('COMMIT');
    return rows;
  } finally {
    client.release();
  }
}

async function state(id: string) {
  const rows = await asOwner<{
    published_at: Date | null;
    attempts: number;
    last_error: string | null;
    available_at: Date;
  }>(`SELECT published_at, attempts, last_error, available_at FROM outbox_events WHERE id = $1`, [
    id,
  ]);
  if (!rows[0]) throw new Error(`event ${id} not found`);
  return rows[0];
}

describe('OutboxRelayService', () => {
  it('livre l’événement à son abonné puis le marque publié', async () => {
    const id = await emit('Test.Recorded', { hello: 'world' });
    await relay.processBatch();
    expect(received.find((e) => e.id === id)).toMatchObject({
      tenantId,
      eventType: 'Test.Recorded',
      payload: { hello: 'world' },
    });
    expect((await state(id))?.published_at).toBeInstanceOf(Date);
  });

  it('marque publié un événement sans abonné', async () => {
    const id = await emit('Test.NobodyListens', {});
    await relay.processBatch();
    expect((await state(id))?.published_at).toBeInstanceOf(Date);
  });

  it('planifie une nouvelle tentative en cas d’échec de l’abonné', async () => {
    const id = await emit('Test.Recorded', { n: 1 });
    failNext = true;
    const before = Date.now();
    await relay.processBatch();
    const s = await state(id);
    expect(s?.published_at).toBeNull();
    expect(s?.attempts).toBe(1);
    expect(s?.last_error).toBe('downstream unavailable');
    expect(s?.available_at.getTime()).toBeGreaterThan(before);

    // Non retenté avant l'échéance
    await relay.processBatch();
    expect(received.some((e) => e.id === id)).toBe(false);
  });

  it('ne retente plus un événement ayant épuisé ses tentatives', async () => {
    const id = await emit('Test.Recorded', {});
    await asOwner(`UPDATE outbox_events SET attempts = 3 WHERE id = $1`, [id]);
    await relay.processBatch();
    expect(received.some((e) => e.id === id)).toBe(false);
    expect((await state(id))?.published_at).toBeNull();
  });
});

describe('Table de fermeture de la structure (rôle ghr_worker, ADR-052)', () => {
  it('la recalcule quand elle date d’un jour antérieur, puis plus jusqu’au lendemain', async () => {
    const companyId = uuidv7();
    const typeId = uuidv7();
    const [root, child] = [uuidv7(), uuidv7()];
    const client = await owner.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      await client.query(
        `INSERT INTO companies (id, tenant_id, code, legal_name, country_code, currency_code, timezone, valid_from, updated_at)
         VALUES ($1, $2, $3, 'Closure SA', 'MA', 'MAD', 'UTC', '2020-01-01', now())`,
        [companyId, tenantId, `CL${companyId.slice(-6)}`],
      );
      await client.query(
        `INSERT INTO org_unit_types (id, tenant_id, code, labels, rank, updated_at)
         VALUES ($1, $2, $3, '{"fr":"Direction"}', 1, now())`,
        [typeId, tenantId, `T${typeId.slice(-6)}`],
      );
      for (const [id, parent] of [
        [root, null],
        [child, root],
      ] as const) {
        await client.query(
          `INSERT INTO organizational_units (id, tenant_id, company_id, code, updated_at) VALUES ($1, $2, $3, $4, now())`,
          [id, tenantId, companyId, `U${id.slice(-6)}`],
        );
        await client.query(
          `INSERT INTO org_unit_versions (id, tenant_id, org_unit_id, parent_id, unit_type_id, labels, valid_from, updated_at)
           VALUES ($1, $2, $3, $4, $5, '{"fr":"Unité"}', '2020-01-01', now())`,
          [uuidv7(), tenantId, id, parent, typeId],
        );
      }
      // Fermeture calculée « hier » : une version a pu entrer en vigueur depuis
      await client.query(
        `INSERT INTO org_closure_states (tenant_id, as_of) VALUES ($1, current_date - 1)
         ON CONFLICT (tenant_id) DO UPDATE SET as_of = current_date - 1`,
        [tenantId],
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }

    const refresher = ctx.get(OrgClosureRefresherService);
    const pass = await refresher.refreshAll();
    expect(pass.failed).toBe(0);
    const rows = await asOwner<{ ancestor_id: string; descendant_id: string; depth: number }>(
      'SELECT ancestor_id, descendant_id, depth FROM org_unit_closure ORDER BY depth',
      [],
    );
    expect(rows).toHaveLength(3);
    expect(rows.at(-1)).toMatchObject({ ancestor_id: root, descendant_id: child, depth: 1 });
    const stateOf = async () =>
      (
        await asOwner<{ fresh: boolean; refreshed_at: Date }>(
          'SELECT as_of = current_date AS fresh, refreshed_at FROM org_closure_states',
          [],
        )
      )[0];
    const first = await stateOf();
    expect(first?.fresh).toBe(true);
    // Déjà à jour : aucun nouveau calcul pour ce tenant
    expect((await refresher.refreshAll()).failed).toBe(0);
    expect((await stateOf())?.refreshed_at).toEqual(first?.refreshed_at);
  });
});

describe('Retrait des accès des collaborateurs sortis (rôle ghr_worker, ADR-054)', () => {
  /** Compte actif + session ouverte, lié à un collaborateur dont l'emploi se termine à `endDate` */
  async function leaver(endDate: string, secondEmployment = false) {
    const [userId, sessionId, companyId, employee, employmentId, reasonId] = [
      uuidv7(),
      uuidv7(),
      uuidv7(),
      uuidv7(),
      uuidv7(),
      uuidv7(),
    ];
    const client = await owner.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      await client.query(
        `INSERT INTO users (id, tenant_id, email, display_name, status, updated_at)
         VALUES ($1, $2, $3, 'Sortant', 'ACTIVE', now())`,
        [userId, tenantId, `leaver-${userId.slice(-12)}@test.local`],
      );
      await client.query(
        `INSERT INTO user_sessions (id, tenant_id, user_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`,
        [sessionId, tenantId, userId],
      );
      await client.query(
        `INSERT INTO companies (id, tenant_id, code, legal_name, country_code, currency_code, timezone, valid_from, updated_at)
         VALUES ($1, $2, $3, 'Leaver SA', 'MA', 'MAD', 'UTC', '2020-01-01', now())`,
        [companyId, tenantId, `LV${companyId.slice(-6)}`],
      );
      await client.query(
        `INSERT INTO employees (id, tenant_id, user_id, updated_at) VALUES ($1, $2, $3, now())`,
        [employee, tenantId, userId],
      );
      const employ = (id: string, number: string, end: string | null, primary: boolean) =>
        client.query(
          `INSERT INTO employments (id, tenant_id, employee_id, company_id, employee_number, hire_date, seniority_date, termination_date, is_primary, updated_at)
           VALUES ($1, $2, $3, $4, $5, '2025-01-01', '2025-01-01', $6, $7, now())`,
          [id, tenantId, employee, companyId, number, end, primary],
        );
      await employ(employmentId, `E${employmentId.slice(-8)}`, endDate, true);
      if (secondEmployment) {
        const other = uuidv7();
        await employ(other, `E${other.slice(-8)}`, null, false);
      }
      await client.query(
        `INSERT INTO termination_reasons (id, tenant_id, code, labels, updated_at)
         VALUES ($1, $2, $3, '{"fr":"Démission"}', now())`,
        [reasonId, tenantId, `R${reasonId.slice(-8)}`],
      );
      await client.query(
        `INSERT INTO employee_terminations (id, tenant_id, employment_id, reason_id, last_working_day, termination_date, updated_at)
         VALUES ($1, $2, $3, $4, $5::date - 1, $5::date, now())`,
        [uuidv7(), tenantId, employmentId, reasonId, endDate],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return { userId, sessionId };
  }

  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const status = async (userId: string, sessionId: string) => {
    const [user] = await asOwner<{ status: string }>('SELECT status FROM users WHERE id = $1', [
      userId,
    ]);
    const [session] = await asOwner<{ revoke_reason: string | null }>(
      'SELECT revoke_reason FROM user_sessions WHERE id = $1',
      [sessionId],
    );
    return { user: user?.status, session: session?.revoke_reason ?? null };
  };

  it('désactive le compte et ferme les sessions à la date de sortie, une seule fois', async () => {
    const service = ctx.get(LeaversAccessService);
    const past = await leaver(day(-1));
    const future = await leaver(day(10));
    const stillEmployed = await leaver(day(-1), true);
    const pass = await service.runAll();
    expect(pass.failed).toBe(0);
    expect(await status(past.userId, past.sessionId)).toEqual({
      user: 'DISABLED',
      session: 'employee_terminated',
    });
    expect(await status(future.userId, future.sessionId)).toEqual({
      user: 'ACTIVE',
      session: null,
    });
    expect(await status(stillEmployed.userId, stillEmployed.sessionId)).toEqual({
      user: 'ACTIVE',
      session: null,
    });
    const audit = await asOwner<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'user.deactivated_on_termination' AND entity_id = $1`,
      [past.userId],
    );
    expect(audit[0]?.n).toBe(1);
    // Idempotent : rien de plus au passage suivant
    await service.runAll();
    const again = await asOwner<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'user.deactivated_on_termination' AND entity_id = $1`,
      [past.userId],
    );
    expect(again[0]?.n).toBe(1);
  });
});

describe('Scellement du journal d’audit (rôle ghr_worker)', () => {
  /** Ligne d'audit écrite comme par l'API : rôle ghr_app, contexte tenant */
  async function writeAudit(action: string): Promise<void> {
    const client = await app.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      await client.query(
        `INSERT INTO audit_logs (id, tenant_id, actor_type, module, action, outcome, row_hash)
         VALUES ($1, $2, 'SYSTEM', 'test', $3, 'SUCCESS', $4)`,
        [uuidv7(), tenantId, action, randomBytes(32)],
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  }

  async function sealsOfTenant(): Promise<number> {
    const client = await owner.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const { rows } = await client.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM audit_seals',
      );
      await client.query('COMMIT');
      return rows[0]!.n;
    } finally {
      client.release();
    }
  }

  it('scelle les lignes de chaque tenant, sans doublon d’un passage à l’autre', async () => {
    const sealer = ctx.get(AuditSealerService);
    await writeAudit('test.first');
    await writeAudit('test.second');
    const before = await sealsOfTenant();
    const pass = await sealer.sealAll({ delayMs: 0 });
    expect(pass.failed).toBe(0);
    expect(await sealsOfTenant()).toBe(before + 1);
    // Rien de nouveau : aucun sceau supplémentaire
    await sealer.sealAll({ delayMs: 0 });
    expect(await sealsOfTenant()).toBe(before + 1);
  });

  it('refuse à l’application d’écrire un sceau et au worker de le modifier', async () => {
    const appClient = await app.connect();
    try {
      await appClient.query('BEGIN');
      await appClient.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      await expect(
        appClient.query(
          `INSERT INTO audit_seals (id, tenant_id, seq, period_end, row_count, rows_digest, seal_hash)
           VALUES ($1, $2, 999, now(), 1, decode('00', 'hex'), decode('00', 'hex'))`,
          [uuidv7(), tenantId],
        ),
      ).rejects.toMatchObject({ code: '42501' });
    } finally {
      await appClient.query('ROLLBACK');
      appClient.release();
    }
    const workerPool = new pg.Pool({ connectionString: process.env['TEST_WORKER_DATABASE_URL'] });
    const workerClient = await workerPool.connect();
    try {
      await workerClient.query('BEGIN');
      await workerClient.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      await expect(
        workerClient.query('UPDATE audit_seals SET row_count = row_count + 1'),
      ).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await workerClient.query('ROLLBACK');
      workerClient.release();
      await workerPool.end();
    }
  });
});
