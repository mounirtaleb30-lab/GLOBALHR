/**
 * Coordonnées bancaires (validation par une autre personne) et exports de paie (virements,
 * écritures comptables, déclarations) — avec les RÔLES SYSTÈME et des périmètres restreints :
 * Responsable paie du Maroc, Gestionnaire paie d'une société (lui-même salarié).
 */
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { ErrorCode } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import { assign, inviteAndActivate, tenantSignIn, tenantWithAdmin } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const P = '/api/v1/payroll';
const E = '/api/v1/employees';
const MONTH = '2026-10';

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();

beforeAll(async () => {
  app = await createApp(
    testConfig({ PAYROLL_RUNNER_ENABLED: 'true', PAYROLL_SWEEP_INTERVAL_MS: '300' }),
  );
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
});

const problem = (res: { text: string }) =>
  JSON.parse(res.text) as { code: string; errors?: { code: string; path?: string }[] };

/** IBAN valide (clé ISO 13616 calculée) */
function iban(country: string, bban: string) {
  const digits = [...`${bban}${country}00`]
    .map((ch) => (/\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55)))
    .join('');
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return `${country}${String(98 - rest).padStart(2, '0')}${bban}`;
}

async function world() {
  const t = await tenantWithAdmin(app, superadmin, { modules: ['leave', 'contract', 'payroll'] });
  const company = async (code: string, countryCode: string, currencyCode: string) =>
    (
      await t.browser
        .send('post', '/api/v1/organization/companies', {
          code,
          legalName: `${code} SA`,
          countryCode,
          currencyCode,
          timezone: 'UTC',
          validFrom: '2019-01-01',
          socialSecurityNumber: '1234567',
        })
        .expect(201)
    ).body.id as string;
  const ma = await company('MA01', 'MA', 'MAD');
  const ci = await company('CI01', 'CI', 'XOF');
  const hire = async (firstName: string, companyId: string) => {
    const res = await t.browser
      .send('post', E, { firstName, lastName: 'Test', companyId, hireDate: '2020-01-01' })
      .expect(201);
    return { id: res.body.id as string, employmentId: res.body.employments[0].id as string };
  };
  const karim = await hire('Karim', ma);
  const paul = await hire('Paul', ma);
  const pack = (await t.browser.send('post', `${P}/packs/install`, { packCode: 'MA' }).expect(201))
    .body;
  await t.browser
    .send('post', `${P}/versions/${pack.id}/publish`, { version: pack.version })
    .expect(200);
  const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
    id: string;
    code: string;
  }[];
  const user = async (role: string, scopes: object[], linkTo?: string) => {
    const account = await inviteAndActivate(app, t.browser, t.slug);
    await assign(t.browser, account.userId, roles.find((r) => r.code === role)!.id, scopes);
    if (linkTo)
      await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
    const session = new Browser(app);
    await tenantSignIn(session, account);
    return { session, userId: account.userId };
  };
  const manager = await user('PAYROLL_MANAGER', [{ type: 'COUNTRY', refCode: 'MA' }]);
  const officer = await user('PAYROLL_OFFICER', [{ type: 'COMPANY', refId: ma }], paul.id);
  const bank = (employmentId: string, browser: Browser, identifier: string, holder = 'Titulaire') =>
    browser.send('post', `${P}/employments/${employmentId}/bank-accounts`, {
      scheme: 'IBAN',
      identifier,
      bic: 'BCMAMAMC',
      holderName: holder,
      bankName: 'Banque test',
    });
  return { t, ma, ci, karim, paul, user, manager, officer, bank };
}

async function settle(browser: Browser, periodId: string) {
  for (let i = 0; i < 150; i += 1) {
    const p = (await browser.send('get', `${P}/periods/${periodId}`).expect(200)).body;
    if (p.lastRun && !['QUEUED', 'RUNNING'].includes(p.lastRun.status)) return p;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('The payroll run did not finish');
}

const KARIM_IBAN = iban('MA', '011519000001205000534921');
const PAUL_IBAN = iban('MA', '007780000123400000012345');

describe('Coordonnées bancaires : demande validée par une autre personne', () => {
  it('demande, contrôles, validation, remplacement, refus et retrait', async () => {
    const { t, karim, paul, manager, officer, bank } = await world();
    const accounts = (employmentId: string, browser: Browser) =>
      browser.send('get', `${P}/employments/${employmentId}/bank-accounts`).expect(200);

    // IBAN invalide (clé) : refusé ; sa propre fiche : séparation des tâches
    await bank(karim.employmentId, officer.session, `${KARIM_IBAN.slice(0, -1)}0`).expect(400);
    expect(
      problem(await bank(paul.employmentId, officer.session, PAUL_IBAN).expect(403)).code,
    ).toBe(ErrorCode.SOD_VIOLATION);

    const requested = (await bank(karim.employmentId, officer.session, KARIM_IBAN).expect(201))
      .body;
    expect(requested).toMatchObject({
      status: 'PENDING',
      masked: `•••• ${KARIM_IBAN.slice(-4)}`,
      canCancel: true,
      canDecide: false,
    });
    // Notifications (ADR-066) : les validateurs habilités SUR Karim sont prévenus, pas l'auteur
    const events = async (browser: Browser) =>
      (
        (await browser.send('get', '/api/v1/account/notifications').expect(200)).body.data as {
          eventType: string;
          title: string;
          body: string;
        }[]
      ).map((n) => ({ ...n, text: `${n.title} ${n.body}` }));
    expect((await events(manager.session))[0]).toMatchObject({
      eventType: 'payroll.bank_change_pending',
      title: 'Coordonnées bancaires à valider : Karim Test',
    });
    expect((await events(t.browser)).map((n) => n.eventType)).toContain(
      'payroll.bank_change_pending',
    );
    expect((await events(officer.session)).map((n) => n.eventType)).not.toContain(
      'payroll.bank_change_pending',
    );
    // Jamais le numéro de compte dans une notification
    expect((await events(manager.session))[0]!.text).not.toContain(KARIM_IBAN.slice(-4));
    // Une seule demande en attente
    await bank(karim.employmentId, officer.session, KARIM_IBAN).expect(409);
    // Le gestionnaire ne valide pas (droit réservé au responsable)
    await officer.session
      .send(
        'post',
        `${P}/employments/${karim.employmentId}/bank-accounts/${requested.id}/validate`,
        {},
      )
      .expect(403);
    // Le responsable voit la demande, lit le numéro complet (journalisé), valide
    const seen = (await accounts(karim.employmentId, manager.session)).body;
    expect(seen[0]).toMatchObject({ status: 'PENDING', canDecide: true, canCancel: false });
    const number = await manager.session
      .send('get', `${P}/employments/${karim.employmentId}/bank-accounts/${requested.id}/number`)
      .expect(200);
    expect(number.body).toEqual({ identifier: KARIM_IBAN, bic: 'BCMAMAMC' });
    const validated = await manager.session
      .send(
        'post',
        `${P}/employments/${karim.employmentId}/bank-accounts/${requested.id}/validate`,
        {},
      )
      .expect(200);
    expect(validated.body.status).toBe('ACTIVE');
    expect((await events(officer.session))[0]!.eventType).toBe('payroll.bank_change_approved');

    // Nouvelle demande du responsable : il ne peut pas la valider lui-même
    const second = (await bank(karim.employmentId, manager.session, PAUL_IBAN).expect(201)).body;
    expect(
      problem(
        await manager.session
          .send(
            'post',
            `${P}/employments/${karim.employmentId}/bank-accounts/${second.id}/validate`,
            {},
          )
          .expect(403),
      ).code,
    ).toBe(ErrorCode.SOD_VIOLATION);
    // Refus (motif obligatoire) par l'administrateur
    await t.browser
      .send('post', `${P}/employments/${karim.employmentId}/bank-accounts/${second.id}/reject`, {})
      .expect(400);
    await t.browser
      .send('post', `${P}/employments/${karim.employmentId}/bank-accounts/${second.id}/reject`, {
        comment: 'RIB non conforme au document fourni.',
      })
      .expect(200);
    const rejected = (await events(manager.session))[0]!;
    expect(rejected.eventType).toBe('payroll.bank_change_rejected');
    expect(rejected.body).toContain('RIB non conforme au document fourni.');
    // Retrait : par son auteur seulement
    const third = (await bank(karim.employmentId, manager.session, PAUL_IBAN).expect(201)).body;
    await officer.session
      .send('post', `${P}/employments/${karim.employmentId}/bank-accounts/${third.id}/cancel`)
      .expect(403);
    await manager.session
      .send('post', `${P}/employments/${karim.employmentId}/bank-accounts/${third.id}/cancel`)
      .expect(200);
    // Remplacement : le compte validé précédent est clos
    const fourth = (await bank(karim.employmentId, officer.session, PAUL_IBAN).expect(201)).body;
    await t.browser
      .send(
        'post',
        `${P}/employments/${karim.employmentId}/bank-accounts/${fourth.id}/validate`,
        {},
      )
      .expect(200);
    const history = (await accounts(karim.employmentId, manager.session)).body as {
      id: string;
      status: string;
    }[];
    expect(history.map((h) => h.status)).toEqual(['ACTIVE', 'CANCELLED', 'REJECTED', 'SUPERSEDED']);
    // Numéros jamais dans le journal d'audit
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=payroll.bank_account_requested&limit=10')
      .expect(200);
    expect(audit.body.data).toHaveLength(4);
    expect(JSON.stringify(audit.body.data)).not.toContain(KARIM_IBAN.slice(4, 20));
  });
});

describe('Exports de paie : modèles, contrôle, production (période clôturée)', () => {
  it('bibliothèque, périmètres, anomalies, fichiers et journal', async () => {
    const { t, ma, karim, paul, user, manager, officer, bank } = await world();
    const T = `${P}/export-templates`;

    // Bibliothèque ; installation par le responsable paie du pays (pas par le gestionnaire)
    const library = (await officer.session.send('get', `${T}/library`).expect(200)).body as {
      code: string;
    }[];
    expect(library.map((l) => l.code)).toEqual([
      'GENERIC_TRANSFER_CSV',
      'SEPA_PAIN_001',
      'CNSS_MA_BDS',
      'ACCOUNTING_MA_JOURNAL',
      'IR_MA_MONTHLY_STATEMENT',
      'IR_MA_9421',
    ]);
    const install = (
      libraryCode: string,
      code: string,
      countryCode = 'MA',
      browser = manager.session,
    ) => browser.send('post', `${T}/install`, { libraryCode, countryCode, code });
    await install('GENERIC_TRANSFER_CSV', 'VIR_MA', 'MA', officer.session).expect(403);
    const transfer = (await install('GENERIC_TRANSFER_CSV', 'VIR_MA').expect(201)).body;
    expect(transfer).toMatchObject({
      code: 'VIR_MA',
      sourceLibrary: 'GENERIC_TRANSFER_CSV@1',
      canManage: true,
    });
    await install('GENERIC_TRANSFER_CSV', 'VIR_MA').expect(409);
    await install('CNSS_MA_BDS', 'CNSS_CI', 'CI').expect(400);
    const journal = (await install('ACCOUNTING_MA_JOURNAL', 'JOURNAL_MA').expect(201)).body;
    const cnss = (await install('CNSS_MA_BDS', 'CNSS_MA').expect(201)).body;
    const ivorian = await user('PAYROLL_MANAGER', [{ type: 'COUNTRY', refCode: 'CI' }]);
    expect((await ivorian.session.send('get', T).expect(200)).body).toEqual([]);
    expect((await officer.session.send('get', T).expect(200)).body).toHaveLength(3);

    // Définition invalide : variable inconnue, signalée avec son chemin
    const broken = structuredClone(transfer.definition);
    broken.rowRecords[0].fields[0].value = 'UNKNOWN_VARIABLE';
    const invalid = await manager.session
      .send('put', `${T}/${transfer.id}`, {
        name: transfer.name,
        kind: transfer.kind,
        definition: broken,
        active: true,
        version: transfer.version,
      })
      .expect(422);
    expect(problem(invalid).code).toBe(ErrorCode.PAYROLL_EXPORT_INVALID);
    expect(problem(invalid).errors?.[0]?.path).toBe('definition.rowRecords.0.fields.0.value');

    // Aperçu sur données fictives
    const preview = await officer.session
      .send('post', `${T}/preview`, { countryCode: 'MA', definition: journal.definition })
      .expect(200);
    expect(preview.body.content.split('\r\n')[0]).toBe('Journal;Date;Compte;Libellé;Débit;Crédit');
    expect(preview.body.anomalies).toEqual([]);

    // Paie du mois : la production n'est possible qu'après clôture
    for (const [e, salary] of [
      [karim, '8000'],
      [paul, '9000'],
    ] as const) {
      await t.browser
        .send('post', `${P}/employments/${e.employmentId}/pay-profiles`, {
          validFrom: '2020-01-01',
          baseSalary: salary,
          dependents: 0,
          pensionRate: '0',
        })
        .expect(201);
    }
    const period = (
      await officer.session
        .send('post', `${P}/periods`, { companyId: ma, period: MONTH })
        .expect(201)
    ).body.id as string;
    await officer.session.send('post', `${P}/periods/${period}/runs`).expect(201);
    const detail = await settle(officer.session, period);
    const X = `${P}/periods/${period}/exports`;
    expect(
      problem(
        await manager.session.send('post', `${X}/check`, { templateId: transfer.id }).expect(422),
      ).errors?.[0]?.code,
    ).toBe('PERIOD_NOT_CLOSED');
    await manager.session
      .send('post', `${P}/periods/${period}/close`, { runId: detail.lastRun.id })
      .expect(200);

    // Le gestionnaire ne produit pas de fichier (droit du responsable)
    await officer.session.send('post', `${X}/check`, { templateId: transfer.id }).expect(403);

    // Contrôle : aucun compte validé = anomalie ; demande en attente = avertissement
    await bank(karim.employmentId, officer.session, KARIM_IBAN).expect(201);
    const check = (
      await manager.session.send('post', `${X}/check`, { templateId: transfer.id }).expect(200)
    ).body;
    expect(check.fileName).toBe(`virements-MA01-${MONTH}.csv`);
    expect(check.rowCount).toBe(2);
    expect(new Set(check.anomalies.map((a: { rule: string }) => a.rule))).toEqual(
      new Set(['REQUIRED_MISSING']),
    );
    expect(check.warnings.map((w: { rule: string }) => w.rule)).toEqual(['PENDING_BANK_CHANGE']);
    const blocked = await manager.session.send('post', X, { templateId: transfer.id }).expect(422);
    expect(problem(blocked).errors?.[0]?.code).toBe('HAS_ANOMALIES');

    // Comptes validés par une autre personne : le fichier se produit
    const validateAll = async () => {
      for (const e of [karim, paul]) {
        const list = (
          await t.browser
            .send('get', `${P}/employments/${e.employmentId}/bank-accounts`)
            .expect(200)
        ).body as { id: string; status: string }[];
        const pending = list.find((a) => a.status === 'PENDING');
        if (pending) {
          await t.browser
            .send(
              'post',
              `${P}/employments/${e.employmentId}/bank-accounts/${pending.id}/validate`,
              {},
            )
            .expect(200);
        }
      }
    };
    await bank(paul.employmentId, manager.session, PAUL_IBAN, 'Paul Test').expect(201);
    await validateAll();
    const file = await manager.session
      .binary('post', X, JSON.stringify({ templateId: transfer.id }), {
        'Content-Type': 'application/json',
      })
      .expect(200);
    const body = file.body as Buffer;
    expect(file.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(file.headers['x-export-sha256']).toBe(createHash('sha256').update(body).digest('hex'));
    expect(file.headers['cache-control']).toBe('no-store');
    const lines = body.subarray(3).toString('utf8').split('\r\n').filter(Boolean);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(KARIM_IBAN);
    expect(lines[2]).toContain(PAUL_IBAN);

    // Écritures comptables équilibrées
    const entries = await manager.session
      .binary('post', X, JSON.stringify({ templateId: journal.id }), {
        'Content-Type': 'application/json',
      })
      .expect(200);
    const rows = (entries.body as Buffer)
      .subarray(3)
      .toString('utf8')
      .split('\r\n')
      .filter(Boolean)
      .slice(1);
    const total = (i: number) =>
      rows.reduce((s, r) => s + Number(r.split(';')[i]!.replace(',', '.')), 0).toFixed(2);
    expect(total(4)).toBe(total(5));

    // Déclaration : n° d'immatriculation manquant = anomalie
    const declaration = (
      await manager.session.send('post', `${X}/check`, { templateId: cnss.id }).expect(200)
    ).body;
    expect(declaration.anomalies.map((a: { rule: string }) => a.rule)).toEqual([
      'REQUIRED_MISSING',
      'REQUIRED_MISSING',
    ]);

    // Modèle d'un autre pays ; modèle désactivé ; suppression impossible après production
    const ci = (await install('GENERIC_TRANSFER_CSV', 'VIR_CI', 'CI', t.browser).expect(201)).body;
    expect(
      problem(await t.browser.send('post', `${X}/check`, { templateId: ci.id }).expect(422))
        .errors?.[0]?.code,
    ).toBe('TEMPLATE_NOT_APPLICABLE');
    const latest = (await manager.session.send('get', T).expect(200)).body.find(
      (x: { id: string }) => x.id === transfer.id,
    );
    await manager.session
      .send('put', `${T}/${transfer.id}`, {
        name: latest.name,
        kind: latest.kind,
        definition: latest.definition,
        active: false,
        version: latest.version,
      })
      .expect(200);
    expect(
      problem(
        await manager.session.send('post', `${X}/check`, { templateId: transfer.id }).expect(422),
      ).errors?.[0]?.code,
    ).toBe('TEMPLATE_INACTIVE');
    await manager.session.send('delete', `${T}/${transfer.id}`).expect(409);
    await manager.session.send('delete', `${T}/${cnss.id}`).expect(204);

    // Journal des fichiers produits ; audit sans montant
    const logs = (await officer.session.send('get', X).expect(200)).body;
    expect(logs.map((l: { template: { code: string } }) => l.template.code)).toEqual([
      'JOURNAL_MA',
      'VIR_MA',
    ]);
    expect(logs[1].sha256).toBe(file.headers['x-export-sha256']);
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=payroll.export_generated&limit=10')
      .expect(200);
    expect(audit.body.data).toHaveLength(2);
    expect(JSON.stringify(audit.body.data)).not.toContain(KARIM_IBAN);

    // Isolation : un autre client ne voit ni modèles ni fichiers
    const other = await tenantWithAdmin(app, superadmin, {
      modules: ['leave', 'contract', 'payroll'],
    });
    expect((await other.browser.send('get', T).expect(200)).body).toEqual([]);
    await other.browser.send('get', X).expect(404);
  });
});
