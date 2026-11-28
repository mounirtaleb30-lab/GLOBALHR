/**
 * Contraintes d'intégrité portées par la base (et non par le seul code applicatif).
 */
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TENANT_A, TENANT_B, createPool, inTenant, pgErrorCode } from './helpers.js';

let app: pg.Pool;
let owner: pg.Pool;

beforeAll(() => {
  app = createPool('app');
  owner = createPool('owner');
});

afterAll(async () => {
  await Promise.all([app.end(), owner.end()]);
});

async function firstOrgUnit(client: pg.PoolClient, code: string) {
  const { rows } = await client.query<{ id: string; unit_type_id: string }>(
    `SELECT u.id, v.unit_type_id FROM organizational_units u
     JOIN org_unit_versions v ON v.org_unit_id = u.id
     WHERE u.code = $1 LIMIT 1`,
    [code],
  );
  if (!rows[0]) throw new Error(`org unit ${code} not found`);
  return rows[0];
}

describe('Historisation à date d’effet', () => {
  it('refuse deux versions qui se chevauchent pour une même unité (EXCLUDE)', async () => {
    const code = await inTenant(app, TENANT_A, async (c) => {
      const unit = await firstOrgUnit(c, 'MA-DRH');
      return pgErrorCode(
        c.query(
          `INSERT INTO org_unit_versions (id, tenant_id, org_unit_id, unit_type_id, labels, valid_from, updated_at)
           VALUES ($1, $2, $3, $4, '{"fr":"Doublon"}', '2025-06-01', now())`,
          [uuidv7(), TENANT_A, unit.id, unit.unit_type_id],
        ),
      );
    });
    expect(code).toBe('23P01');
  });

  it('accepte une nouvelle version après clôture de la précédente', async () => {
    await inTenant(app, TENANT_A, async (c) => {
      const unit = await firstOrgUnit(c, 'MA-DRH');
      await c.query(
        `UPDATE org_unit_versions SET valid_to = '2026-01-01' WHERE org_unit_id = $1 AND valid_to IS NULL`,
        [unit.id],
      );
      const res = await c.query(
        `INSERT INTO org_unit_versions (id, tenant_id, org_unit_id, unit_type_id, labels, valid_from, updated_at)
         VALUES ($1, $2, $3, $4, '{"fr":"DRH Groupe"}', '2026-01-01', now())`,
        [uuidv7(), TENANT_A, unit.id, unit.unit_type_id],
      );
      expect(res.rowCount).toBe(1);
    });
  });

  it('refuse une période dont la fin précède le début', async () => {
    const code = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(c.query(`UPDATE companies SET valid_to = '2020-01-01' WHERE code = 'ATLAS-MA'`)),
    );
    expect(code).toBe('23514');
  });
});

describe('FK composites — impossible de lier deux tenants', () => {
  it('refuse qu’une unité du tenant B ait pour parent une unité du tenant A', async () => {
    const unitA = await inTenant(app, TENANT_A, (c) => firstOrgUnit(c, 'MA-DG'));
    const code = await inTenant(app, TENANT_B, async (c) => {
      const unitB = await firstOrgUnit(c, 'BETA-DEV');
      return pgErrorCode(
        c.query(`UPDATE org_unit_versions SET parent_id = $1 WHERE org_unit_id = $2`, [
          unitA.id,
          unitB.id,
        ]),
      );
    });
    expect(code).toBe('23503');
  });
});

describe('Journal d’audit append-only', () => {
  const insertAudit = (c: pg.PoolClient, tenantId: string) => {
    const id = uuidv7();
    const hash = createHash('sha256').update(id).digest();
    return c
      .query(
        `INSERT INTO audit_logs (id, tenant_id, actor_type, module, action, outcome, row_hash)
         VALUES ($1, $2, 'SYSTEM', 'test', 'test.insert', 'SUCCESS', $3)`,
        [id, tenantId, hash],
      )
      .then(() => id);
  };

  it('l’application peut écrire mais pas modifier ni supprimer', async () => {
    await inTenant(app, TENANT_A, async (c) => {
      const id = await insertAudit(c, TENANT_A);
      await c.query('SAVEPOINT s');
      expect(
        await pgErrorCode(c.query(`UPDATE audit_logs SET action = 'x' WHERE id = $1`, [id])),
      ).toBe('42501');
      await c.query('ROLLBACK TO SAVEPOINT s');
      expect(await pgErrorCode(c.query('DELETE FROM audit_logs WHERE id = $1', [id]))).toBe(
        '42501',
      );
    });
  });

  it('même le propriétaire des tables ne peut pas altérer le journal (trigger)', async () => {
    await inTenant(owner, TENANT_A, async (c) => {
      const id = await insertAudit(c, TENANT_A);
      await c.query('SAVEPOINT s');
      expect(
        await pgErrorCode(c.query(`UPDATE audit_logs SET action = 'x' WHERE id = $1`, [id])),
      ).toBe('42501');
      await c.query('ROLLBACK TO SAVEPOINT s');
      expect(await pgErrorCode(c.query('TRUNCATE audit_logs'))).toBe('42501');
    });
  });

  it('un tenant ne peut pas écrire d’audit pour un autre tenant', async () => {
    const code = await inTenant(app, TENANT_B, (c) => pgErrorCode(insertAudit(c, TENANT_A)));
    expect(code).toBe('42501');
  });
});

describe('Règles de configuration non contournables', () => {
  it('refuse une politique de mot de passe sous le minimum de sécurité', async () => {
    const code = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(c.query('UPDATE security_policies SET password_min_length = 6')),
    );
    expect(code).toBe('23514');
  });

  it('refuse un périmètre ABAC incohérent (COMPANY sans référence)', async () => {
    const code = await inTenant(app, TENANT_A, async (c) => {
      const userId = uuidv7();
      const roleId = uuidv7();
      const assignmentId = uuidv7();
      await c.query(
        `INSERT INTO users (id, tenant_id, email, display_name, updated_at) VALUES ($1, $2, 'scope@test.local', 'Scope', now())`,
        [userId, TENANT_A],
      );
      await c.query(
        `INSERT INTO roles (id, tenant_id, code, labels, updated_at) VALUES ($1, $2, 'TEST_ROLE', '{"fr":"Test"}', now())`,
        [roleId, TENANT_A],
      );
      await c.query(
        `INSERT INTO user_role_assignments (id, tenant_id, user_id, role_id, valid_from, updated_at) VALUES ($1, $2, $3, $4, '2026-01-01', now())`,
        [assignmentId, TENANT_A, userId, roleId],
      );
      return pgErrorCode(
        c.query(
          `INSERT INTO assignment_scopes (id, tenant_id, assignment_id, scope_type) VALUES ($1, $2, $3, 'COMPANY')`,
          [uuidv7(), TENANT_A, assignmentId],
        ),
      );
    });
    expect(code).toBe('23514');
  });

  it('refuse un e-mail utilisateur en double dans un même tenant (insensible à la casse)', async () => {
    const code = await inTenant(app, TENANT_A, async (c) => {
      await c.query(
        `INSERT INTO users (id, tenant_id, email, display_name, updated_at) VALUES ($1, $2, 'dup@test.local', 'A', now())`,
        [uuidv7(), TENANT_A],
      );
      return pgErrorCode(
        c.query(
          `INSERT INTO users (id, tenant_id, email, display_name, updated_at) VALUES ($1, $2, 'DUP@test.local', 'B', now())`,
          [uuidv7(), TENANT_A],
        ),
      );
    });
    expect(code).toBe('23505');
  });
});

describe('Workflows : version publiée immuable (ADR-049)', () => {
  async function publishedVersion(client: pg.PoolClient) {
    const definitionId = uuidv7();
    const versionId = uuidv7();
    await client.query(
      `INSERT INTO workflow_definitions (id, tenant_id, code, labels, subject_type, updated_at)
       VALUES ($1, $2, $3, '{"fr":"T"}', 'ROLE_ASSIGNMENT', now())`,
      [definitionId, TENANT_A, `T_${definitionId.slice(-8).toUpperCase()}`],
    );
    await client.query(
      `INSERT INTO workflow_versions (id, tenant_id, definition_id, version_number, status, graph, published_at, updated_at)
       VALUES ($1, $2, $3, 1, 'PUBLISHED', '{"nodes":[],"transitions":[]}', now(), now())`,
      [versionId, TENANT_A, definitionId],
    );
    return { definitionId, versionId };
  }

  it('refuse de modifier le graphe ou de supprimer une version publiée, même au propriétaire', async () => {
    const codes = await inTenant(owner, TENANT_A, async (c) => {
      const { versionId } = await publishedVersion(c);
      await c.query('SAVEPOINT s1');
      const update = await pgErrorCode(
        c.query(`UPDATE workflow_versions SET graph = '{}' WHERE id = $1`, [versionId]),
      );
      await c.query('ROLLBACK TO SAVEPOINT s1');
      const remove = await pgErrorCode(
        c.query(`DELETE FROM workflow_versions WHERE id = $1`, [versionId]),
      );
      return { update, remove };
    });
    expect(codes).toEqual({ update: 'P0001', remove: 'P0001' });
  });

  it('autorise uniquement la mise hors service (PUBLISHED → RETIRED)', async () => {
    const result = await inTenant(owner, TENANT_A, async (c) => {
      const { versionId } = await publishedVersion(c);
      await c.query(`UPDATE workflow_versions SET status = 'RETIRED' WHERE id = $1`, [versionId]);
      await c.query('SAVEPOINT s1');
      const back = await pgErrorCode(
        c.query(`UPDATE workflow_versions SET status = 'PUBLISHED' WHERE id = $1`, [versionId]),
      );
      return back;
    });
    expect(result).toBe('P0001');
  });

  it('n’autorise qu’un seul brouillon par définition', async () => {
    const result = await inTenant(owner, TENANT_A, async (c) => {
      const { definitionId } = await publishedVersion(c);
      await c.query(
        `INSERT INTO workflow_versions (id, tenant_id, definition_id, version_number, graph, updated_at)
         VALUES ($1, $2, $3, 2, '{}', now())`,
        [uuidv7(), TENANT_A, definitionId],
      );
      return pgErrorCode(
        c.query(
          `INSERT INTO workflow_versions (id, tenant_id, definition_id, version_number, graph, updated_at)
           VALUES ($1, $2, $3, 3, '{}', now())`,
          [uuidv7(), TENANT_A, definitionId],
        ),
      );
    });
    expect(result).toBe('23505');
  });
});

describe('Structure : cohérence garantie par la base (ADR-052)', () => {
  it('refuse le rattachement à une unité d’une autre société (trigger)', async () => {
    const code = await inTenant(app, TENANT_A, async (c) => {
      const parent = await firstOrgUnit(c, 'MA-DRH');
      const company = uuidv7();
      const unit = uuidv7();
      await c.query(
        `INSERT INTO companies (id, tenant_id, code, legal_name, country_code, currency_code, timezone, valid_from, updated_at)
         VALUES ($1, $2, $3, 'Autre SA', 'MA', 'MAD', 'UTC', '2020-01-01', now())`,
        [company, TENANT_A, `X${company.slice(-6)}`],
      );
      await c.query(
        `INSERT INTO organizational_units (id, tenant_id, company_id, code, updated_at) VALUES ($1, $2, $3, 'X-UNIT', now())`,
        [unit, TENANT_A, company],
      );
      return pgErrorCode(
        c.query(
          `INSERT INTO org_unit_versions (id, tenant_id, org_unit_id, parent_id, unit_type_id, labels, valid_from, updated_at)
           VALUES ($1, $2, $3, $4, $5, '{"fr":"X"}', '2026-01-01', now())`,
          [uuidv7(), TENANT_A, unit, parent.id, parent.unit_type_id],
        ),
      );
    });
    expect(code).toBe('P0001');
  });

  it('calcule la fermeture sous RLS pour le seul tenant courant (rôle applicatif)', async () => {
    const counts = await inTenant(app, TENANT_A, async (c) => {
      const { rows } = await c.query<{ n: number }>(
        'SELECT public.org_refresh_closure(current_date) AS n',
      );
      const own = await c.query<{ n: number }>('SELECT count(*)::int AS n FROM org_unit_closure');
      return { computed: rows[0]!.n, visible: own.rows[0]!.n };
    });
    expect(counts.computed).toBeGreaterThan(0);
    expect(counts.visible).toBe(counts.computed);
    // Sans contexte tenant : refus explicite
    const client = await app.connect();
    try {
      await expect(client.query('SELECT public.org_refresh_closure(current_date)')).rejects.toThrow(
        /tenant context/,
      );
    } finally {
      client.release();
    }
  });
});

describe('Dossier collaborateur : garanties de la base (ADR-053)', () => {
  /** Personne + emploi (société de MA-DRH) + affectation initiale, sous le rôle applicatif */
  async function employment(c: pg.PoolClient) {
    const unit = await firstOrgUnit(c, 'MA-DRH');
    const { rows } = await c.query<{ company_id: string }>(
      'SELECT company_id FROM organizational_units WHERE id = $1',
      [unit.id],
    );
    const employee = uuidv7();
    const employmentId = uuidv7();
    await c.query(`INSERT INTO employees (id, tenant_id, updated_at) VALUES ($1, $2, now())`, [
      employee,
      TENANT_A,
    ]);
    await c.query(
      `INSERT INTO employments (id, tenant_id, employee_id, company_id, employee_number, hire_date, seniority_date, updated_at)
       VALUES ($1, $2, $3, $4, $5, '2026-01-01', '2026-01-01', now())`,
      [employmentId, TENANT_A, employee, rows[0]!.company_id, `T${employmentId.slice(-8)}`],
    );
    return { unit, employee, employmentId };
  }
  const assignment = (
    c: pg.PoolClient,
    employmentId: string,
    from: string,
    to: string | null,
    extra = '',
  ) =>
    c.query(
      `INSERT INTO employee_assignments (id, tenant_id, employment_id, valid_from, valid_to, updated_at${extra ? ', org_unit_id' : ''})
       VALUES ($1, $2, $3, $4, $5, now()${extra ? ', $6' : ''})`,
      [uuidv7(), TENANT_A, employmentId, from, to, ...(extra ? [extra] : [])],
    );

  it('refuse deux affectations qui se chevauchent et une affectation avant l’embauche', async () => {
    const overlap = await inTenant(app, TENANT_A, async (c) => {
      const { employmentId } = await employment(c);
      await assignment(c, employmentId, '2026-01-01', null);
      return pgErrorCode(assignment(c, employmentId, '2026-06-01', null));
    });
    expect(overlap).toBe('23P01');
    const early = await inTenant(app, TENANT_A, async (c) => {
      const { employmentId } = await employment(c);
      return pgErrorCode(assignment(c, employmentId, '2025-12-01', null));
    });
    expect(early).toBe('P0001');
  });

  it('refuse une unité d’une autre société et un manager égal à soi-même', async () => {
    const otherCompany = await inTenant(app, TENANT_A, async (c) => {
      const { employmentId } = await employment(c);
      const company = uuidv7();
      const unit = uuidv7();
      await c.query(
        `INSERT INTO companies (id, tenant_id, code, legal_name, country_code, currency_code, timezone, valid_from, updated_at)
         VALUES ($1, $2, $3, 'Autre SA', 'MA', 'MAD', 'UTC', '2020-01-01', now())`,
        [company, TENANT_A, `Y${company.slice(-6)}`],
      );
      await c.query(
        `INSERT INTO organizational_units (id, tenant_id, company_id, code, updated_at) VALUES ($1, $2, $3, 'Y-UNIT', now())`,
        [unit, TENANT_A, company],
      );
      return pgErrorCode(assignment(c, employmentId, '2026-01-01', null, unit));
    });
    expect(otherCompany).toBe('P0001');
    const selfManager = await inTenant(app, TENANT_A, async (c) => {
      const { employmentId } = await employment(c);
      return pgErrorCode(
        c.query(
          `INSERT INTO employee_assignments (id, tenant_id, employment_id, manager_employment_id, valid_from, updated_at)
           VALUES ($1, $2, $3, $3, '2026-01-01', now())`,
          [uuidv7(), TENANT_A, employmentId],
        ),
      );
    });
    expect(selfManager).toBe('23514');
  });

  it('interdit à l’application de modifier une pièce d’identité ou une clé de données', async () => {
    for (const sql of [
      `UPDATE employee_identity_documents SET number_last4 = '0000'`,
      `UPDATE tenant_data_keys SET wrapped_key = 'x'`,
      `DELETE FROM tenant_data_keys`,
    ]) {
      const code = await inTenant(app, TENANT_A, (c) => pgErrorCode(c.query(sql)));
      expect(code, sql).toBe('42501');
    }
  });

  it('refuse un numéro de pièce qui ne serait pas chiffré', async () => {
    const code = await inTenant(app, TENANT_A, async (c) => {
      const { employee } = await employment(c);
      return pgErrorCode(
        c.query(
          `INSERT INTO employee_identity_documents (id, tenant_id, employee_id, doc_type, number_enc, number_bidx, number_last4, issuing_country)
           VALUES ($1, $2, $3, 'PASSPORT', 'P1234567', decode(repeat('00', 32), 'hex'), '4567', 'MA')`,
          [uuidv7(), TENANT_A, employee],
        ),
      );
    });
    expect(code).toBe('23514');
  });
});

describe('Cycle de vie de l’emploi : garanties de la base (ADR-054)', () => {
  /** Emploi + type de contrat + motif de départ, sous le rôle applicatif */
  async function setup(c: pg.PoolClient) {
    const unit = await firstOrgUnit(c, 'MA-DRH');
    const { rows } = await c.query<{ company_id: string }>(
      'SELECT company_id FROM organizational_units WHERE id = $1',
      [unit.id],
    );
    const [employee, employmentId, typeId, reasonId] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
    await c.query(`INSERT INTO employees (id, tenant_id, updated_at) VALUES ($1, $2, now())`, [
      employee,
      TENANT_A,
    ]);
    await c.query(
      `INSERT INTO employments (id, tenant_id, employee_id, company_id, employee_number, hire_date, seniority_date, updated_at)
       VALUES ($1, $2, $3, $4, $5, '2026-01-01', '2026-01-01', now())`,
      [employmentId, TENANT_A, employee, rows[0]!.company_id, `L${employmentId.slice(-8)}`],
    );
    await c.query(
      `INSERT INTO contract_types (id, tenant_id, code, labels, is_fixed_term, updated_at)
       VALUES ($1, $2, $3, '{"fr":"CDD"}', true, now())`,
      [typeId, TENANT_A, `CT${typeId.slice(-8)}`],
    );
    await c.query(
      `INSERT INTO termination_reasons (id, tenant_id, code, labels, updated_at)
       VALUES ($1, $2, $3, '{"fr":"Démission"}', now())`,
      [reasonId, TENANT_A, `TR${reasonId.slice(-8)}`],
    );
    return { employmentId, typeId, reasonId };
  }
  const contract = (
    c: pg.PoolClient,
    s: { employmentId: string; typeId: string },
    from: string,
    to: string | null,
    probation: string | null = null,
  ) => {
    const id = uuidv7();
    return c
      .query(
        `INSERT INTO employee_contracts (id, tenant_id, employment_id, contract_type_id, reference, start_date, end_date, probation_end_date, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
        [id, TENANT_A, s.employmentId, s.typeId, `R-${id.slice(-6)}`, from, to, probation],
      )
      .then(() => id);
  };
  const termination = (
    c: pg.PoolClient,
    s: { employmentId: string; reasonId: string },
    lastDay: string,
    endDate: string,
  ) =>
    c.query(
      `INSERT INTO employee_terminations (id, tenant_id, employment_id, reason_id, last_working_day, termination_date, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())`,
      [uuidv7(), TENANT_A, s.employmentId, s.reasonId, lastDay, endDate],
    );

  it('refuse deux contrats actifs qui se chevauchent, mais pas après annulation', async () => {
    const overlap = await inTenant(app, TENANT_A, async (c) => {
      const s = await setup(c);
      await contract(c, s, '2026-01-01', '2026-07-01');
      return pgErrorCode(contract(c, s, '2026-06-01', null));
    });
    expect(overlap).toBe('23P01');
    await inTenant(app, TENANT_A, async (c) => {
      const s = await setup(c);
      const first = await contract(c, s, '2026-01-01', '2026-07-01');
      await c.query(`UPDATE employee_contracts SET status = 'CANCELLED' WHERE id = $1`, [first]);
      await contract(c, s, '2026-06-01', null);
    });
  });

  it.each([
    ['fin avant le début', '2026-01-01', '2025-12-01', null],
    ['essai après la fin', '2026-01-01', '2026-03-01', '2026-04-01'],
  ])('refuse un contrat incohérent : %s', async (_label, from, to, probation) => {
    const code = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(contract(c, await setup(c), from, to, probation)),
    );
    expect(code).toBe('23514');
  });

  it('garde les avenants en ajout seul (rôle applicatif)', async () => {
    await inTenant(app, TENANT_A, async (c) => {
      const s = await setup(c);
      const contractId = await contract(c, s, '2026-01-01', '2026-07-01');
      const id = uuidv7();
      await c.query(
        `INSERT INTO contract_amendments (id, tenant_id, contract_id, kind, effective_date, description, previous_value, new_value)
         VALUES ($1, $2, $3, 'EXTENSION', '2026-05-01', 'Prolongation', '2026-07-01', '2026-10-01')`,
        [id, TENANT_A, contractId],
      );
      await c.query('SAVEPOINT s');
      expect(
        await pgErrorCode(
          c.query(`UPDATE contract_amendments SET new_value = 'x' WHERE id = $1`, [id]),
        ),
      ).toBe('42501');
      await c.query('ROLLBACK TO SAVEPOINT s');
      expect(
        await pgErrorCode(c.query('DELETE FROM contract_amendments WHERE id = $1', [id])),
      ).toBe('42501');
    });
  });

  it('impose la sortie au lendemain du dernier jour et un seul départ planifié', async () => {
    const dates = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(termination(c, await setup(c), '2026-06-30', '2026-06-30')),
    );
    expect(dates).toBe('23514');
    const twice = await inTenant(app, TENANT_A, async (c) => {
      const s = await setup(c);
      await termination(c, s, '2026-06-30', '2026-07-01');
      return pgErrorCode(termination(c, s, '2026-08-31', '2026-09-01'));
    });
    expect(twice).toBe('23P01');
  });

  it('refuse un mouvement en attente sans circuit et une tâche de sortie inconnue', async () => {
    const pending = await inTenant(app, TENANT_A, async (c) => {
      const s = await setup(c);
      return pgErrorCode(
        c.query(
          `INSERT INTO employee_movements (id, tenant_id, employment_id, kind, effective_date, change_set, status, updated_at)
           VALUES ($1, $2, $3, 'TRANSFER', '2026-06-01', '{}', 'PENDING_APPROVAL', now())`,
          [uuidv7(), TENANT_A, s.employmentId],
        ),
      );
    });
    expect(pending).toBe('23514');
    const task = await inTenant(app, TENANT_A, async (c) => {
      const s = await setup(c);
      const terminationId = uuidv7();
      await c.query(
        `INSERT INTO employee_terminations (id, tenant_id, employment_id, reason_id, last_working_day, termination_date, updated_at)
         VALUES ($1, $2, $3, $4, '2026-06-30', '2026-07-01', now())`,
        [terminationId, TENANT_A, s.employmentId, s.reasonId],
      );
      return pgErrorCode(
        c.query(
          `INSERT INTO offboarding_tasks (id, tenant_id, termination_id, code) VALUES ($1, $2, $3, 'ANYTHING')`,
          [uuidv7(), TENANT_A, terminationId],
        ),
      );
    });
    expect(task).toBe('23514');
  });

  it('refuse l’auto-délégation et deux délégations simultanées d’un même délégant', async () => {
    const insertUser = async (c: pg.PoolClient) => {
      const id = uuidv7();
      await c.query(
        `INSERT INTO users (id, tenant_id, email, display_name, updated_at) VALUES ($1, $2, $3, 'D', now())`,
        [id, TENANT_A, `d-${id.slice(-12)}@test.local`],
      );
      return id;
    };
    const delegate = (c: pg.PoolClient, from: string, to: string, start: string, end: string) =>
      c.query(
        `INSERT INTO delegations (id, tenant_id, from_user_id, to_user_id, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [uuidv7(), TENANT_A, from, to, start, end],
      );
    const self = await inTenant(app, TENANT_A, async (c) => {
      const u = await insertUser(c);
      return pgErrorCode(delegate(c, u, u, '2026-06-01T00:00Z', '2026-06-10T00:00Z'));
    });
    expect(self).toBe('23514');
    const overlap = await inTenant(app, TENANT_A, async (c) => {
      const [a, b, d] = [await insertUser(c), await insertUser(c), await insertUser(c)];
      await delegate(c, a, b, '2026-06-01T00:00Z', '2026-06-10T00:00Z');
      return pgErrorCode(delegate(c, a, d, '2026-06-05T00:00Z', '2026-06-20T00:00Z'));
    });
    expect(overlap).toBe('23P01');
  });
});

describe('Documents RH : garanties de la base (ADR-055)', () => {
  const insertFile = (
    c: pg.PoolClient,
    over: { id?: string; key?: string; mime?: string; purpose?: string; sha?: Buffer } = {},
  ) => {
    const id = over.id ?? uuidv7();
    return c
      .query(
        `INSERT INTO files (id, tenant_id, purpose, storage_key, original_name, mime_type, size, sha256, scan_status, key_version)
         VALUES ($1, $2, $3::"FilePurpose", $4, 'doc.pdf', $5, 10, $6, 'CLEAN', 1)`,
        [
          id,
          TENANT_A,
          over.purpose ?? 'EMPLOYEE_DOCUMENT',
          over.key ?? `tenants/${TENANT_A}/files/${id}`,
          over.mime ?? 'application/pdf',
          over.sha ?? createHash('sha256').update(id).digest(),
        ],
      )
      .then(() => id);
  };

  it.each([
    ['clé de stockage hors du cloisonnement du tenant', { key: `tenants/${TENANT_B}/files/x` }],
    ['type non autorisé', { mime: 'image/svg+xml' }],
    ['empreinte de mauvaise taille', { sha: Buffer.alloc(8) }],
    ['photo qui ne serait pas un JPEG', { purpose: 'EMPLOYEE_PHOTO', mime: 'image/png' }],
  ])('refuse un fichier : %s', async (_label, over) => {
    const code = await inTenant(app, TENANT_A, (c) => pgErrorCode(insertFile(c, over)));
    expect(code).toBe('23514');
  });

  it('interdit à l’application de modifier les métadonnées d’un fichier, et au worker d’y accéder', async () => {
    const update = await inTenant(app, TENANT_A, async (c) => {
      const id = await insertFile(c);
      return pgErrorCode(c.query(`UPDATE files SET original_name = 'x' WHERE id = $1`, [id]));
    });
    expect(update).toBe('42501');
    const worker = createPool('worker');
    try {
      const code = await inTenant(worker, TENANT_A, (c) =>
        pgErrorCode(c.query('SELECT 1 FROM employee_documents LIMIT 1')),
      );
      expect(code).toBe('42501');
    } finally {
      await worker.end();
    }
  });

  it('refuse d’utiliser une photo comme document (et inversement) : trigger', async () => {
    const codes = await inTenant(app, TENANT_A, async (c) => {
      const employee = uuidv7();
      await c.query(`INSERT INTO employees (id, tenant_id, updated_at) VALUES ($1, $2, now())`, [
        employee,
        TENANT_A,
      ]);
      const typeId = uuidv7();
      await c.query(
        `INSERT INTO document_types (id, tenant_id, code, labels, default_confidentiality, updated_at)
         VALUES ($1, $2, $3, '{"fr":"Contrat"}', 'C1', now())`,
        [typeId, TENANT_A, `DT${typeId.slice(-8)}`],
      );
      const photo = await insertFile(c, { purpose: 'EMPLOYEE_PHOTO', mime: 'image/jpeg' });
      const document = await insertFile(c);
      await c.query('SAVEPOINT s');
      const asDocument = await pgErrorCode(
        c.query(
          `INSERT INTO employee_documents (id, tenant_id, employee_id, document_type_id, file_id, title, confidentiality)
           VALUES ($1, $2, $3, $4, $5, 'Contrat', 'C1')`,
          [uuidv7(), TENANT_A, employee, typeId, photo],
        ),
      );
      await c.query('ROLLBACK TO SAVEPOINT s');
      const asPhoto = await pgErrorCode(
        c.query(`UPDATE employees SET photo_file_id = $1 WHERE id = $2`, [document, employee]),
      );
      await c.query('ROLLBACK TO SAVEPOINT s');
      const c0 = await pgErrorCode(
        c.query(
          `INSERT INTO employee_documents (id, tenant_id, employee_id, document_type_id, file_id, title, confidentiality)
           VALUES ($1, $2, $3, $4, $5, 'Contrat', 'C0')`,
          [uuidv7(), TENANT_A, employee, typeId, document],
        ),
      );
      return { asDocument, asPhoto, c0 };
    });
    expect(codes).toEqual({ asDocument: 'P0001', asPhoto: 'P0001', c0: '23514' });
  });
});

describe('Imports : garanties de la base (ADR-056)', () => {
  async function author(c: pg.PoolClient) {
    const id = uuidv7();
    await c.query(
      `INSERT INTO users (id, tenant_id, email, display_name, updated_at) VALUES ($1, $2, $3, 'Import', now())`,
      [id, TENANT_A, `import-${id.slice(-12)}@test.local`],
    );
    return id;
  }
  async function importJob(c: pg.PoolClient, totalRows = 2) {
    const id = uuidv7();
    await c.query(
      `INSERT INTO import_jobs (id, tenant_id, kind, status, file_name, total_rows, created_by, updated_at)
       VALUES ($1, $2, 'JOBS', 'SIMULATING', 'postes.csv', $3, $4, now())`,
      [id, TENANT_A, totalRows, await author(c)],
    );
    return id;
  }
  const row = (c: pg.PoolClient, jobId: string, n: number, extra = '', values: unknown[] = []) =>
    c.query(
      `INSERT INTO import_rows (id, tenant_id, job_id, row_number, data, label${extra ? `, ${extra}` : ''})
       VALUES ($1, $2, $3, $4, '{"code":"A"}', 'A'${values.map((_, i) => `, $${i + 5}`).join('')})`,
      [uuidv7(), TENANT_A, jobId, n, ...values],
    );

  it('refuse une ligne d’en-tête, un statut APPLIED sans élément et un import vide', async () => {
    const header = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(row(c, await importJob(c), 1)),
    );
    expect(header).toBe('23514');
    const applied = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(row(c, await importJob(c), 2, 'status', ['APPLIED'])),
    );
    expect(applied).toBe('23514');
    const empty = await inTenant(app, TENANT_A, (c) => pgErrorCode(importJob(c, 0)));
    expect(empty).toBe('23514');
  });

  it('n’autorise pas deux lignes de même numéro ; le worker n’a pas accès aux imports', async () => {
    const duplicate = await inTenant(app, TENANT_A, async (c) => {
      const job = await importJob(c);
      await row(c, job, 2);
      return pgErrorCode(row(c, job, 2));
    });
    expect(duplicate).toBe('23505');
    const worker = createPool('worker');
    try {
      const code = await inTenant(worker, TENANT_A, (c) =>
        pgErrorCode(c.query('SELECT 1 FROM import_rows LIMIT 1')),
      );
      expect(code).toBe('42501');
    } finally {
      await worker.end();
    }
  });
});

describe('Congés : garanties de la base (ADR-057)', () => {
  /** Emploi + type de congé décompté + solde de l'année, sous le rôle applicatif */
  async function setup(c: pg.PoolClient) {
    const unit = await firstOrgUnit(c, 'MA-DRH');
    const { rows } = await c.query<{ company_id: string }>(
      'SELECT company_id FROM organizational_units WHERE id = $1',
      [unit.id],
    );
    const [employee, employment, type, balance] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
    await c.query(`INSERT INTO employees (id, tenant_id, updated_at) VALUES ($1, $2, now())`, [
      employee,
      TENANT_A,
    ]);
    await c.query(
      `INSERT INTO employments (id, tenant_id, employee_id, company_id, employee_number, hire_date, seniority_date, updated_at)
       VALUES ($1, $2, $3, $4, $5, '2026-01-01', '2026-01-01', now())`,
      [employment, TENANT_A, employee, rows[0]!.company_id, `V${employment.slice(-8)}`],
    );
    await c.query(
      `INSERT INTO leave_types (id, tenant_id, code, labels, category, tracks_balance, updated_at)
       VALUES ($1, $2, $3, '{"fr":"CP"}', 'ANNUAL', true, now())`,
      [type, TENANT_A, `LT${type.slice(-8)}`],
    );
    await c.query(
      `INSERT INTO leave_balances (id, tenant_id, employment_id, leave_type_id, period_start, period_end)
       VALUES ($1, $2, $3, $4, '2026-01-01', '2027-01-01')`,
      [balance, TENANT_A, employment, type],
    );
    return { employment, type, balance };
  }
  /** Demande : créneaux calculés comme l'application (base 2000-01-01, demi-journées) */
  const request = (
    c: pg.PoolClient,
    s: { employment: string; type: string },
    start: string,
    end: string,
    o: { startPm?: boolean; endAm?: boolean; slotShift?: number } = {},
  ) =>
    c.query(
      `INSERT INTO leave_requests (id, tenant_id, employment_id, leave_type_id, start_date, start_afternoon, end_date, end_morning,
                                   start_slot, end_slot, quantity, status, direct_entry, updated_at)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7::date, $8,
               ($5::date - DATE '2000-01-01') * 2 + CASE WHEN $6 THEN 1 ELSE 0 END + $9,
               ($7::date - DATE '2000-01-01') * 2 + CASE WHEN $8 THEN 1 ELSE 2 END,
               1, 'APPROVED', true, now())`,
      [
        uuidv7(),
        TENANT_A,
        s.employment,
        s.type,
        start,
        o.startPm ?? false,
        end,
        o.endAm ?? false,
        o.slotShift ?? 0,
      ],
    );

  it('refuse deux absences sur la même demi-journée, accepte matin et après-midi distincts', async () => {
    const overlap = await inTenant(app, TENANT_A, async (c) => {
      const s = await setup(c);
      await request(c, s, '2026-03-02', '2026-03-04');
      return pgErrorCode(request(c, s, '2026-03-04', '2026-03-05'));
    });
    expect(overlap).toBe('23P01');
    await inTenant(app, TENANT_A, async (c) => {
      const s = await setup(c);
      await request(c, s, '2026-03-02', '2026-03-02', { endAm: true });
      await request(c, s, '2026-03-02', '2026-03-02', { startPm: true });
    });
  });

  it('refuse des créneaux incohérents avec les dates et un horaire sans jour travaillé', async () => {
    const slots = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(request(c, await setup(c), '2026-03-02', '2026-03-03', { slotShift: 1 })),
    );
    expect(slots).toBe('23514');
    const schedule = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO work_schedules (id, tenant_id, code, labels, day_halves, updated_at)
           VALUES ($1, $2, 'VIDE', '{"fr":"Vide"}', ARRAY[0,0,0,0,0,0,0]::smallint[], now())`,
          [uuidv7(), TENANT_A],
        ),
      ),
    );
    expect(schedule).toBe('23514');
  });

  it('tient le solde par trigger ; grand livre en ajout seul, solde non modifiable', async () => {
    await inTenant(app, TENANT_A, async (c) => {
      const s = await setup(c);
      const entry = (q: number, type = 'ACCRUAL') =>
        c.query(
          `INSERT INTO leave_ledger_entries (id, tenant_id, balance_id, entry_type, quantity, effective_date)
           VALUES ($1, $2, $3, $4::"LedgerEntryType", $5, '2026-01-01') RETURNING id`,
          [uuidv7(), TENANT_A, s.balance, type, q],
        );
      await entry(12);
      const { rows } = await entry(-2.5, 'TAKEN');
      const balance = await c.query<{ balance: string }>(
        'SELECT balance FROM leave_balances WHERE id = $1',
        [s.balance],
      );
      expect(Number(balance.rows[0]!.balance)).toBe(9.5);
      await c.query('SAVEPOINT s');
      expect(
        await pgErrorCode(
          c.query('UPDATE leave_ledger_entries SET quantity = 1 WHERE id = $1', [rows[0]!.id]),
        ),
      ).toBe('42501');
      await c.query('ROLLBACK TO SAVEPOINT s');
      expect(
        await pgErrorCode(
          c.query('UPDATE leave_balances SET balance = 100 WHERE id = $1', [s.balance]),
        ),
      ).toBe('42501');
      await c.query('ROLLBACK TO SAVEPOINT s');
      expect(await pgErrorCode(entry(0.3))).toBe('23514');
    });
  });
});

describe('Menu personnalisé : cohérence garantie par la base (ADR-051)', () => {
  const insert = (
    c: pg.PoolClient,
    row: {
      id?: string;
      parent?: string | null;
      type?: string | null;
      ref?: string | null;
      labels?: string | null;
      perm?: string | null;
    },
  ) =>
    c.query(
      `INSERT INTO custom_menus (id, tenant_id, parent_id, labels, target_type, target_ref, required_permission, position)
       VALUES ($1, $2, $3, $4::jsonb, $5::"MenuTargetType", $6, $7, 0)`,
      [
        row.id ?? uuidv7(),
        TENANT_A,
        row.parent ?? null,
        row.labels === undefined ? '{"fr":"Entrée"}' : row.labels,
        row.type ?? null,
        row.ref ?? null,
        row.perm ?? null,
      ],
    );

  it('accepte un groupe contenant une page et un lien HTTPS (rôle applicatif)', async () => {
    await inTenant(app, TENANT_A, async (c) => {
      const group = uuidv7();
      await insert(c, { id: group });
      await insert(c, { parent: group, type: 'SYSTEM_PAGE', ref: 'users', labels: null });
      await insert(c, { parent: group, type: 'EXTERNAL_LINK', ref: 'https://example.com' });
    });
  });

  it.each([
    ['lien non HTTPS', { type: 'EXTERNAL_LINK', ref: 'http://example.com' }, '23514'],
    [
      'lien sans libellé',
      { type: 'EXTERNAL_LINK', ref: 'https://example.com', labels: null },
      '23514',
    ],
    ['cible sans type', { ref: 'users' }, '23514'],
    ['groupe sans libellé', { labels: null }, '23514'],
    ['groupe soumis à permission', { perm: 'iam.user:read' }, '23514'],
    ['code de page invalide', { type: 'SYSTEM_PAGE', ref: '../admin' }, '23514'],
  ])('refuse : %s', async (_label, row, expected) => {
    const result = await inTenant(app, TENANT_A, (c) => pgErrorCode(insert(c, row)));
    expect(result).toBe(expected);
  });

  it('refuse un troisième niveau et un groupe imbriqué (trigger)', async () => {
    const nestedGroup = await inTenant(app, TENANT_A, async (c) => {
      const group = uuidv7();
      await insert(c, { id: group });
      return pgErrorCode(insert(c, { parent: group }));
    });
    expect(nestedGroup).toBe('P0001');
    const underLeaf = await inTenant(app, TENANT_A, async (c) => {
      const leaf = uuidv7();
      await insert(c, { id: leaf, type: 'SYSTEM_PAGE', ref: 'users' });
      return pgErrorCode(insert(c, { parent: leaf, type: 'SYSTEM_PAGE', ref: 'roles' }));
    });
    expect(underLeaf).toBe('P0001');
  });
});

describe('Coordonnées bancaires et exports de paie : garanties de la base (ADR-065)', () => {
  async function account(c: pg.PoolClient) {
    const { rows } = await c.query<{ id: string }>('SELECT id FROM companies LIMIT 1');
    const [employee, employment, requester, approver, id] = [
      uuidv7(),
      uuidv7(),
      uuidv7(),
      uuidv7(),
      uuidv7(),
    ];
    await c.query(`INSERT INTO employees (id, tenant_id, updated_at) VALUES ($1, $2, now())`, [
      employee,
      TENANT_A,
    ]);
    await c.query(
      `INSERT INTO employments (id, tenant_id, employee_id, company_id, employee_number, hire_date, seniority_date, updated_at)
       VALUES ($1, $2, $3, $4, $5, '2026-01-01', '2026-01-01', now())`,
      [employment, TENANT_A, employee, rows[0]!.id, `B${employment.slice(-8)}`],
    );
    await c.query(
      `INSERT INTO employee_bank_accounts (id, tenant_id, employment_id, scheme, holder_name, account_enc, account_last4, requested_by, updated_at)
       VALUES ($1, $2, $3, 'IBAN', 'Titulaire', 'v1:chiffre', '4921', $4, now())`,
      [id, TENANT_A, employment, requester],
    );
    return { id, employment, requester, approver };
  }

  it('validation par une autre personne ; numéro jamais modifié ; jamais supprimé', async () => {
    const self = await inTenant(app, TENANT_A, async (c) => {
      const a = await account(c);
      return pgErrorCode(
        c.query(
          `UPDATE employee_bank_accounts SET status = 'ACTIVE', decided_by = $2, decided_at = now() WHERE id = $1`,
          [a.id, a.requester],
        ),
      );
    });
    expect(self).toBe('23514');
    const changed = await inTenant(app, TENANT_A, async (c) => {
      const a = await account(c);
      return pgErrorCode(
        c.query(`UPDATE employee_bank_accounts SET account_enc = 'v1:autre' WHERE id = $1`, [a.id]),
      );
    });
    expect(changed).toBe('23514');
    const deleted = await inTenant(app, TENANT_A, async (c) => {
      const a = await account(c);
      return pgErrorCode(c.query(`DELETE FROM employee_bank_accounts WHERE id = $1`, [a.id]));
    });
    // Droit DELETE retiré à l'application (et trigger pour le propriétaire)
    expect(deleted).toBe('42501');
    const reopened = await inTenant(app, TENANT_A, async (c) => {
      const a = await account(c);
      await c.query(
        `UPDATE employee_bank_accounts SET status = 'REJECTED', decided_by = $2, decided_at = now() WHERE id = $1`,
        [a.id, a.approver],
      );
      return pgErrorCode(
        c.query(
          `UPDATE employee_bank_accounts SET status = 'PENDING', decided_by = NULL, decided_at = NULL WHERE id = $1`,
          [a.id],
        ),
      );
    });
    expect(reopened).toBe('23514');
    const twoActive = await inTenant(app, TENANT_A, async (c) => {
      const a = await account(c);
      await c.query(
        `UPDATE employee_bank_accounts SET status = 'ACTIVE', decided_by = $2, decided_at = now() WHERE id = $1`,
        [a.id, a.approver],
      );
      return pgErrorCode(
        c.query(
          `INSERT INTO employee_bank_accounts (id, tenant_id, employment_id, scheme, holder_name, account_enc, account_last4, status, requested_by, decided_by, decided_at, updated_at)
           VALUES ($1, $2, $3, 'IBAN', 'Autre', 'v1:x', '0001', 'ACTIVE', $4, $5, now(), now())`,
          [uuidv7(), TENANT_A, a.employment, a.requester, a.approver],
        ),
      );
    });
    expect(twoActive).toBe('23505');
  });

  it('journal des fichiers produits en ajout seul ; le worker n’a pas accès', async () => {
    const worker = createPool('worker');
    try {
      for (const table of [
        'employee_bank_accounts',
        'payroll_export_templates',
        'payroll_exports',
      ]) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code).toBe('42501');
      }
    } finally {
      await worker.end();
    }
    const update = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(c.query(`UPDATE payroll_exports SET row_count = 0`)),
    );
    expect(update).toBe('42501');
  });
});

describe('Notifications et e-mails : garanties de la base (ADR-066)', () => {
  const someUser = async (c: pg.PoolClient) => {
    const id = uuidv7();
    await c.query(
      `INSERT INTO users (id, tenant_id, email, display_name, status, updated_at)
       VALUES ($1, $2, $3, 'Sara', 'ACTIVE', now())`,
      [id, TENANT_A, `${id}@atlas.test`],
    );
    return id;
  };
  const email = (c: pg.PoolClient, userId: string, status: string, content: string | null) =>
    c.query(
      `INSERT INTO email_messages (id, tenant_id, user_id, to_address, locale, event_type, category, content_enc, status, dedup_key, sent_at)
       VALUES ($1, $2, $3, 'sara@atlas.test', 'fr', 'workflow.task_assigned', 'TASKS', $4, $5::"EmailMessageStatus", $6,
               CASE WHEN $5 = 'SENT' THEN now() END)`,
      [uuidv7(), TENANT_A, userId, content, status, uuidv7()],
    );

  it('contenu des e-mails présent seulement en attente d’envoi ; e-mails de sécurité imposés', async () => {
    // Envoyé mais contenu conservé : refusé
    const kept = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(email(c, await someUser(c), 'SENT', 'v1.chiffre')),
    );
    expect(kept).toBe('23514');
    // En attente sans contenu : refusé
    const empty = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(email(c, await someUser(c), 'QUEUED', null)),
    );
    expect(empty).toBe('23514');
    const sent = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(email(c, await someUser(c), 'SENT', null)),
    );
    expect(sent).toBeUndefined();
    // Préférence : l'e-mail de sécurité ne se désactive pas
    const security = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO notification_preferences (tenant_id, user_id, category, email, updated_at)
           VALUES ($1, $2, 'SECURITY', false, now())`,
          [TENANT_A, await someUser(c)],
        ),
      ),
    );
    expect(security).toBe('23514');
    // Lien d'une notification : chemin interne à l'application seulement
    for (const link of ['https://phishing.example/app', '//evil.example', '/app/../../x"']) {
      const code = await inTenant(app, TENANT_A, async (c) =>
        pgErrorCode(
          c.query(
            `INSERT INTO notifications (id, tenant_id, user_id, event_type, category, title, body, link, dedup_key)
             VALUES ($1, $2, $3, 'workflow.task_assigned', 'TASKS', 'Titre', 'Texte', $4, $5)`,
            [uuidv7(), TENANT_A, await someUser(c), link, uuidv7()],
          ),
        ),
      );
      expect(code, link).toBe('23514');
    }
  });

  it('le worker n’a pas accès ; le SuperAdmin met en file sans rien relire ; relances en ajout seul', async () => {
    const worker = createPool('worker');
    try {
      for (const table of [
        'notifications',
        'notification_templates',
        'notification_preferences',
        'notification_settings',
        'workflow_task_reminders',
        'email_messages',
        'tenant_mail_servers',
      ]) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
    const platform = createPool('platform');
    try {
      const read = await inTenant(platform, TENANT_A, (c) =>
        pgErrorCode(c.query(`SELECT content_enc FROM email_messages LIMIT 1`)),
      );
      expect(read).toBe('42501');
      const notifications = await inTenant(platform, TENANT_A, (c) =>
        pgErrorCode(c.query(`SELECT 1 FROM notifications LIMIT 1`)),
      );
      expect(notifications).toBe('42501');
    } finally {
      await platform.end();
    }
    const update = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(c.query(`UPDATE workflow_task_reminders SET number = 2`)),
    );
    expect(update).toBe('42501');
  });
});

describe('Formation : garanties de la base (ADR-067)', () => {
  async function session(c: pg.PoolClient, status = 'PLANNED') {
    const { rows } = await c.query<{ id: string; currency_code: string }>(
      'SELECT id, currency_code FROM companies LIMIT 1',
    );
    const company = rows[0]!;
    const course = uuidv7();
    await c.query(
      `INSERT INTO training_courses (id, tenant_id, code, title, modality, duration_hours, updated_at)
       VALUES ($1, $2, $3, 'Formation', 'IN_PERSON', 7, now())`,
      [course, TENANT_A, `C${course.slice(-8)}`],
    );
    const id = uuidv7();
    await c.query(
      `INSERT INTO training_sessions (id, tenant_id, reference, course_id, company_id, start_date, end_date, hours, currency_code, status, completed_at, cancellation_reason, updated_at)
       VALUES ($1, $2, $3, $4, $5, '2026-01-10', '2026-01-11', 7, $6, $7::"TrainingSessionStatus",
               CASE WHEN $7 = 'COMPLETED' THEN now() END, CASE WHEN $7 = 'CANCELLED' THEN 'Annulée' END, now())`,
      [id, TENANT_A, `R${id.slice(-10)}`, course, company.id, company.currency_code, status],
    );
    return id;
  }

  it('session clôturée ou annulée figée ; dates, coûts, motif d’annulation contrôlés', async () => {
    for (const status of ['COMPLETED', 'CANCELLED']) {
      const code = await inTenant(app, TENANT_A, async (c) => {
        const id = await session(c, status);
        return pgErrorCode(c.query(`UPDATE training_sessions SET cost = 1 WHERE id = $1`, [id]));
      });
      expect(code, status).toBe('23514');
    }
    const dates = await inTenant(app, TENANT_A, async (c) => {
      const id = await session(c);
      return pgErrorCode(
        c.query(`UPDATE training_sessions SET end_date = '2025-01-01' WHERE id = $1`, [id]),
      );
    });
    expect(dates).toBe('23514');
    const silentCancel = await inTenant(app, TENANT_A, async (c) => {
      const id = await session(c);
      return pgErrorCode(
        c.query(`UPDATE training_sessions SET status = 'CANCELLED' WHERE id = $1`, [id]),
      );
    });
    expect(silentCancel).toBe('23514');
    const deleted = await inTenant(app, TENANT_A, async (c) => {
      const id = await session(c);
      return pgErrorCode(c.query(`DELETE FROM training_sessions WHERE id = $1`, [id]));
    });
    expect(deleted).toBe('42501');
  });

  it('niveaux de compétence 1 à 4 ; le worker n’a pas accès', async () => {
    const level = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO training_course_skills (tenant_id, course_id, skill_id, level)
           VALUES ($1, $2, $3, 7)`,
          [TENANT_A, uuidv7(), uuidv7()],
        ),
      ),
    );
    expect(level).toBe('23514');
    const worker = createPool('worker');
    try {
      for (const table of [
        'training_sessions',
        'training_requests',
        'employee_skills',
        'training_evaluations',
      ]) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
  });
});

describe('Entretiens : garanties de la base (ADR-068)', () => {
  it('poids et taux contrôlés ; le worker n’a pas accès', async () => {
    const weight = await inTenant(app, TENANT_A, async (c) => {
      return pgErrorCode(
        c.query(
          `INSERT INTO objectives (id, tenant_id, employment_id, year, title, weight, achievement, updated_at)
           VALUES ($1, $2, $3, 2026, 'Objectif', 0, 250, now())`,
          [uuidv7(), TENANT_A, uuidv7()],
        ),
      );
    });
    expect(weight).toBe('23514');
    const worker = createPool('worker');
    try {
      for (const table of ['reviews', 'review_campaigns', 'objectives', 'development_actions']) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
    const deleted = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(c.query(`DELETE FROM reviews WHERE false`)),
    );
    expect(deleted).toBe('42501');
  });
});

describe('Carrière et talents : garanties de la base (ADR-070)', () => {
  it('niveaux, seuil et étapes contrôlés ; suppressions interdites ; le worker n’a pas accès', async () => {
    // Session lancée sans critères figés, seuil d'anonymat hors bornes : refusés par la base
    const session = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO talent_review_sessions (id, tenant_id, name, year, company_ids, status,
             committee_user_ids, launched_at, updated_at)
           VALUES ($1, $2, 'Revue', 2026, ARRAY[$3]::uuid[], 'PROPOSALS', '{}', now(), now())`,
          [uuidv7(), TENANT_A, uuidv7()],
        ),
      ),
    );
    expect(session).toBe('23514');
    const threshold = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO talent_settings (tenant_id, criteria, anonymity_threshold, updated_at)
           VALUES ($1, '[]', 1, now())`,
          [TENANT_A],
        ),
      ),
    );
    expect(threshold).toBe('23514');
    const worker = createPool('worker');
    try {
      for (const table of [
        'talent_review_sessions',
        'talent_assessments',
        'positions',
        'succession_candidates',
        'talent_pools',
        'talent_pool_members',
        'mobility_wishes',
        'feedback_requests',
        'feedback_respondents',
      ]) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
    for (const table of [
      'talent_assessments',
      'feedback_respondents',
      'mobility_wishes',
      'positions',
    ]) {
      const deleted = await inTenant(app, TENANT_A, (c) =>
        pgErrorCode(c.query(`DELETE FROM ${table} WHERE false`)),
      );
      expect(deleted, table).toBe('42501');
    }
  });
});

describe('Temps et présences : garanties de la base (ADR-071)', () => {
  it('lundi, plages et motifs contrôlés ; suppressions interdites ; le worker n’a pas accès', async () => {
    const planned = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO time_planned_days (id, tenant_id, employment_id, date, kind, start_time, end_time, updated_at)
           VALUES ($1, $2, $3, '2026-11-16', 'WORK', '17:00', '09:00', now())`,
          [uuidv7(), TENANT_A, uuidv7()],
        ),
      ),
    );
    expect(planned).toBe('23514');
    const sheet = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO time_timesheets (id, tenant_id, employment_id, week_start, days, updated_at)
           VALUES ($1, $2, $3, '2026-11-17', '{}', now())`,
          [uuidv7(), TENANT_A, uuidv7()],
        ),
      ),
    );
    expect(sheet).toBe('23514');
    const worker = createPool('worker');
    try {
      for (const table of [
        'time_schedules',
        'time_planned_days',
        'time_badges',
        'time_connectors',
        'time_connector_runs',
        'time_punches',
        'time_days',
        'time_timesheets',
      ]) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
    for (const table of ['time_punches', 'time_days', 'time_timesheets', 'time_connector_runs']) {
      const deleted = await inTenant(app, TENANT_A, (c) =>
        pgErrorCode(c.query(`DELETE FROM ${table} WHERE false`)),
      );
      expect(deleted, table).toBe('42501');
    }
  });
});

describe('Recrutement : garanties de la base (ADR-072)', () => {
  it('effectif borné, candidat anonymisé sans coordonnées ; historique en ajout seul ; worker exclu', async () => {
    const headcount = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO job_requisitions (id, tenant_id, reference, title, company_id, reason, headcount,
             currency_code, justification, requested_by, updated_at)
           VALUES ($1, $2, 'REQ-X', 'X', $3, 'CREATION', 0, 'MAD', 'x', $4, now())`,
          [uuidv7(), TENANT_A, uuidv7(), uuidv7()],
        ),
      ),
    );
    expect(headcount).toBe('23514');
    const anonymized = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO candidates (id, tenant_id, first_name, last_name, email, source, retention_until,
             anonymized_at, updated_at)
           VALUES ($1, $2, 'Anonyme', 'X', 'reste@example.test', 'MANUAL', '2030-01-01', now(), now())`,
          [uuidv7(), TENANT_A],
        ),
      ),
    );
    expect(anonymized).toBe('23514');
    const tables = [
      'recruitment_settings',
      'job_requisitions',
      'job_openings',
      'candidates',
      'job_applications',
      'application_events',
      'interviews',
      'interview_evaluations',
      'job_offers',
    ];
    const worker = createPool('worker');
    try {
      for (const table of tables) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
    // Rien n'est supprimé (anonymisation à échéance) ; historique et évaluations définitifs
    for (const table of tables) {
      const deleted = await inTenant(app, TENANT_A, (c) =>
        pgErrorCode(c.query(`DELETE FROM ${table} WHERE false`)),
      );
      expect(deleted, table).toBe('42501');
    }
    for (const table of ['application_events', 'interview_evaluations']) {
      const updated = await inTenant(app, TENANT_A, (c) =>
        pgErrorCode(c.query(`UPDATE ${table} SET tenant_id = tenant_id WHERE false`)),
      );
      expect(updated, table).toBe('42501');
    }
  });
});

describe('Heures supplémentaires : garanties de la base (ADR-074)', () => {
  it('lundi, minutes et validation bornées ; suppressions interdites ; le worker n’a pas accès', async () => {
    const week = (start: string, extra = '', values = '') =>
      inTenant(app, TENANT_A, (c) =>
        pgErrorCode(
          c.query(
            `INSERT INTO overtime_weeks (id, tenant_id, employment_id, week_start, period, days, worked_minutes,
               day_minutes, night_minutes, rest_day_minutes, rest_night_minutes, total_minutes, alerts,
               updated_at${extra})
             VALUES ($1, $2, $3, '${start}', '2026-11', '[]', 2700, 60, 0, 0, 0, 60, '[]', now()${values})`,
            [uuidv7(), TENANT_A, uuidv7()],
          ),
        ),
      );
    // Semaine commençant un mardi
    expect(await week('2026-11-17')).toBe('23514');
    // Validée au-delà des minutes détectées
    expect(
      await week(
        '2026-11-16',
        ', status, approved_day, approved_night, approved_rest_day, approved_rest_night, compensation, decided_at, decided_by',
        `, 'APPROVED', 120, 0, 0, 0, 'PAY', now(), '${uuidv7()}'`,
      ),
    ).toBe('23514');
    // Repos crédité par demi-journées entières seulement
    expect(
      await week(
        '2026-11-16',
        ', status, approved_day, approved_night, approved_rest_day, approved_rest_night, compensation, decided_at, decided_by, rest_minutes, rest_days',
        `, 'APPROVED', 60, 0, 0, 0, 'REST', now(), '${uuidv7()}', 60, 0.25`,
      ),
    ).toBe('23514');
    const request = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO overtime_requests (id, tenant_id, employment_id, date, minutes, reason, requested_by, updated_at)
           VALUES ($1, $2, $3, '2026-11-16', 5, 'Inventaire', $4, now())`,
          [uuidv7(), TENANT_A, uuidv7(), uuidv7()],
        ),
      ),
    );
    expect(request).toBe('23514');
    const tables = [
      'overtime_settings',
      'overtime_requests',
      'overtime_weeks',
      'overtime_cap_alerts',
    ];
    const worker = createPool('worker');
    try {
      for (const table of tables) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
    for (const table of tables) {
      const deleted = await inTenant(app, TENANT_A, (c) =>
        pgErrorCode(c.query(`DELETE FROM ${table} WHERE false`)),
      );
      expect(deleted, table).toBe('42501');
    }
    const updated = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(c.query('UPDATE overtime_cap_alerts SET year = year WHERE false')),
    );
    expect(updated).toBe('42501');
  });
});

describe('Rappels et corrections de paie : garanties de la base (ADR-075)', () => {
  it('séparation des tâches, motifs, résultats cohérents ; suppressions interdites ; worker exclu', async () => {
    const someone = uuidv7();
    // La personne qui demande une correction ne la décide pas
    const sod = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO payroll_corrections (id, tenant_id, origin_period_id, employment_id, kind, status,
             reason, delta_enc, reference_at, requested_by, decided_by, decided_at, updated_at)
           VALUES ($1, $2, $3, $4, 'CANCEL', 'APPROVED', 'Bulletin versé à tort', 'x', now(), $5, $5,
             now(), now())`,
          [uuidv7(), TENANT_A, uuidv7(), uuidv7(), someone],
        ),
      ),
    );
    expect(sod).toBe('23514');
    // Rappel écarté sans motif ; rappel sans recalcul ni erreur
    const retro = (status: string, extra: string) =>
      inTenant(app, TENANT_A, (c) =>
        pgErrorCode(
          c.query(
            `INSERT INTO payroll_retros (id, tenant_id, period_id, employment_id, origin_period_id, status,
               changes, decided_at, decided_by, updated_at${extra ? ', recomputed_enc, delta_enc' : ''})
             VALUES ($1, $2, $3, $4, $5, '${status}', '{PAY_PROFILE}', now(), $6, now()${extra})`,
            [uuidv7(), TENANT_A, uuidv7(), uuidv7(), uuidv7(), someone],
          ),
        ),
      );
    expect(await retro('EXCLUDED', ", 'x', 'x'")).toBe('23514');
    expect(await retro('INCLUDED', '')).toBe('23514');
    const settings = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO payroll_settings (tenant_id, retro_months, updated_at) VALUES ($1, 0, now())`,
          [TENANT_A],
        ),
      ),
    );
    expect(settings).toBe('23514');
    const tables = [
      'payroll_settings',
      'payroll_retros',
      'payroll_corrections',
      'payroll_reopenings',
    ];
    const worker = createPool('worker');
    try {
      for (const table of tables) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
    for (const table of ['payroll_settings', 'payroll_corrections', 'payroll_reopenings']) {
      const deleted = await inTenant(app, TENANT_A, (c) =>
        pgErrorCode(c.query(`DELETE FROM ${table} WHERE false`)),
      );
      expect(deleted, table).toBe('42501');
    }
  });
});

describe('Déclarations et attestations : garanties de la base (ADR-076)', () => {
  it('période cohérente avec le type, registre en ajout seul, refus motivé, worker exclu', async () => {
    const someone = uuidv7();
    // Déclaration annuelle avec une période mensuelle
    const period = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO payroll_declarations (id, tenant_id, company_id, type, period, due_date, currency,
             summary_enc, issues, source_at, prepared_by, updated_at)
           VALUES ($1, $2, $3, 'IR_ANNUAL', '2026-10', '2027-02-28', 'MAD', 'x', '[]', now(), $4, now())`,
          [uuidv7(), TENANT_A, uuidv7(), someone],
        ),
      ),
    );
    expect(period).toBe('23514');
    // Déposée sans référence
    const filed = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO payroll_declarations (id, tenant_id, company_id, type, period, status, due_date,
             currency, summary_enc, issues, source_at, prepared_by, filed_on, filed_by, updated_at)
           VALUES ($1, $2, $3, 'CNSS_MONTHLY', '2026-10', 'FILED', '2026-11-10', 'MAD', 'x', '[]', now(),
             $4, '2026-11-08', $4, now())`,
          [uuidv7(), TENANT_A, uuidv7(), someone],
        ),
      ),
    );
    expect(filed).toBe('23514');
    // Demande refusée sans motif
    const rejected = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO attestation_requests (id, tenant_id, template_id, employment_id, language, status,
             requested_by, decided_by, decided_at, updated_at)
           VALUES ($1, $2, $3, $4, 'fr', 'REJECTED', $5, $5, now(), now())`,
          [uuidv7(), TENANT_A, uuidv7(), uuidv7(), someone],
        ),
      ),
    );
    expect(rejected).toBe('23514');
    const tables = [
      'payroll_declaration_settings',
      'payroll_declarations',
      'attestation_templates',
      'attestation_requests',
      'attestations',
    ];
    const worker = createPool('worker');
    try {
      for (const table of tables) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
    for (const table of tables) {
      const deleted = await inTenant(app, TENANT_A, (c) =>
        pgErrorCode(c.query(`DELETE FROM ${table} WHERE false`)),
      );
      expect(deleted, table).toBe('42501');
    }
    const updated = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(c.query('UPDATE attestations SET language = language WHERE false')),
    );
    expect(updated).toBe('42501');
  });
});

describe('Tableau de bord RH : garanties de la base (ADR-077)', () => {
  it('seuil cohérent, un seul objectif « toutes sociétés », worker exclu, réglages conservés', async () => {
    const indicator = `T_${uuidv7().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
    // Plafond avec un seuil d'alerte en deçà de l'objectif
    const threshold = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO analytics_targets (id, tenant_id, indicator, comparator, target, alert_threshold,
             updated_at)
           VALUES ($1, $2, $3, 'AT_MOST', 4, 3, now())`,
          [uuidv7(), TENANT_A, indicator],
        ),
      ),
    );
    expect(threshold).toBe('23514');
    // Évaluation incomplète (mois sans situation)
    const evaluation = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO analytics_targets (id, tenant_id, indicator, comparator, target,
             last_evaluated_month, updated_at)
           VALUES ($1, $2, $3, 'AT_LEAST', 80, '2026-10', now())`,
          [uuidv7(), TENANT_A, indicator],
        ),
      ),
    );
    expect(evaluation).toBe('23514');
    // Deux objectifs « toutes sociétés » pour le même indicateur (même transaction)
    const duplicate = await inTenant(app, TENANT_A, async (c) => {
      const insert = () =>
        c.query(
          `INSERT INTO analytics_targets (id, tenant_id, indicator, comparator, target, updated_at)
           VALUES ($1, $2, $3, 'AT_MOST', 4, now())`,
          [uuidv7(), TENANT_A, indicator],
        );
      await insert();
      return pgErrorCode(insert());
    });
    expect(duplicate).toBe('23505');
    const tables = [
      'analytics_settings',
      'analytics_targets',
      'analytics_views',
      'analytics_preferences',
    ];
    const worker = createPool('worker');
    try {
      for (const table of tables) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
    const deleted = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(c.query('DELETE FROM analytics_settings WHERE false')),
    );
    expect(deleted).toBe('42501');
  });
});

describe('Rapports personnalisés : garanties de la base (ADR-078)', () => {
  it('programmation cohérente avec la fréquence, définition objet, worker exclu', async () => {
    // Hebdomadaire sans jour de la semaine
    const weekly = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO report_schedules (tenant_id, report_id, frequency, hour, timezone, next_run_at,
             updated_at)
           VALUES ($1, $2, 'WEEKLY', 8, 'UTC', now(), now())`,
          [TENANT_A, uuidv7()],
        ),
      ),
    );
    expect(weekly).toBe('23514');
    // Définition qui n'est pas un objet
    const definition = await inTenant(app, TENANT_A, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO reports (id, tenant_id, name, definition, owner_id, updated_at)
           VALUES ($1, $2, 'X', '[]', $3, now())`,
          [uuidv7(), TENANT_A, uuidv7()],
        ),
      ),
    );
    expect(definition).toBe('23514');
    const worker = createPool('worker');
    try {
      for (const table of ['reports', 'report_shares', 'report_schedules']) {
        const code = await inTenant(worker, TENANT_A, (c) =>
          pgErrorCode(c.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        );
        expect(code, table).toBe('42501');
      }
    } finally {
      await worker.end();
    }
  });
});

describe('Mise à niveau : sessions de formation importées (ADR-079)', () => {
  async function imported(c: pg.PoolClient, status: string, isImported: boolean) {
    const { rows } = await c.query<{ id: string; currency_code: string }>(
      'SELECT id, currency_code FROM companies LIMIT 1',
    );
    const company = rows[0]!;
    const course = uuidv7();
    await c.query(
      `INSERT INTO training_courses (id, tenant_id, code, title, modality, duration_hours, updated_at)
       VALUES ($1, $2, $3, 'Historique', 'IN_PERSON', 7, now())`,
      [course, TENANT_A, `H${course.slice(-8)}`],
    );
    const id = uuidv7();
    await c.query(
      `INSERT INTO training_sessions (id, tenant_id, reference, course_id, company_id, start_date, end_date, hours, currency_code, status, imported, completed_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, '2025-03-10', '2025-03-11', 7, $6, $7::"TrainingSessionStatus", $8,
               CASE WHEN $7 = 'COMPLETED' THEN now() END, now())`,
      [
        id,
        TENANT_A,
        `H${id.slice(-10)}`,
        course,
        company.id,
        company.currency_code,
        status,
        isImported,
      ],
    );
    return id;
  }
  const participant = (c: pg.PoolClient, sessionId: string, employmentId: string) =>
    c.query(
      `INSERT INTO training_participants (id, tenant_id, session_id, employment_id, status, hours_attended, result, updated_at)
       VALUES ($1, $2, $3, $4, 'ATTENDED', 7, 'PASSED', now()) RETURNING id`,
      [uuidv7(), TENANT_A, sessionId, employmentId],
    );

  it('session importée clôturée ; participants ajoutés seulement, jamais modifiés', async () => {
    const planned = await inTenant(app, TENANT_A, (c) => pgErrorCode(imported(c, 'PLANNED', true)));
    expect(planned).toBe('23514');
    // Contrat dans la société de la session (créé dans la transaction du test)
    const employmentOf = async (c: pg.PoolClient) => {
      const company = (await c.query<{ id: string }>('SELECT id FROM companies LIMIT 1')).rows[0]!;
      const employee = uuidv7();
      const id = uuidv7();
      await c.query(`INSERT INTO employees (id, tenant_id, updated_at) VALUES ($1, $2, now())`, [
        employee,
        TENANT_A,
      ]);
      await c.query(
        `INSERT INTO employments (id, tenant_id, employee_id, company_id, employee_number, hire_date, seniority_date, updated_at)
         VALUES ($1, $2, $3, $4, $5, '2024-01-01', '2024-01-01', now())`,
        [id, TENANT_A, employee, company.id, `H${id.slice(-8)}`],
      );
      return id;
    };
    // Session clôturée ordinaire : aucun participant ajouté
    const ordinary = await inTenant(app, TENANT_A, async (c) =>
      pgErrorCode(participant(c, await imported(c, 'COMPLETED', false), await employmentOf(c))),
    );
    expect(ordinary).toBe('23514');
    // Session importée : ajout permis, puis participant figé
    const update = await inTenant(app, TENANT_A, async (c) => {
      const added = await participant(
        c,
        await imported(c, 'COMPLETED', true),
        await employmentOf(c),
      );
      return pgErrorCode(
        c.query(`UPDATE training_participants SET result = 'FAILED' WHERE id = $1`, [
          added.rows[0]!.id,
        ]),
      );
    });
    expect(update).toBe('23514');
  });
});
