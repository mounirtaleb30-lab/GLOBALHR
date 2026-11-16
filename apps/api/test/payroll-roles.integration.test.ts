/**
 * Paie avec les RÔLES SYSTÈME et des périmètres restreints, comme en exploitation (et non avec
 * l'administrateur ou des rôles sur tout le tenant) : Responsable paie sur un pays,
 * Gestionnaire paie sur une société et lui-même salarié, deux pays (Maroc, Côte d'Ivoire).
 * Vérifie : règles par pays, séparation des tâches sur sa propre paie, règles d'un autre pays
 * refusées, période sans contrat, chaîne complète calcul → validation → clôture.
 */
import 'reflect-metadata';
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
  JSON.parse(res.text) as { code: string; errors?: { code: string }[] };
const rule = (res: { text: string }) => problem(res).errors?.[0]?.code;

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
  const awa = await hire('Awa', ci);

  // Règles marocaines publiées par l'administrateur (le validateur devra être un autre)
  const pack = (await t.browser.send('post', `${P}/packs/install`, { packCode: 'MA' }).expect(201))
    .body;
  const version = (
    await t.browser
      .send('post', `${P}/versions/${pack.id}/publish`, { version: pack.version })
      .expect(200)
  ).body as { id: string; version: number; ruleSetId: string };

  const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
    id: string;
    code: string;
  }[];
  const roleId = (code: string) => roles.find((r) => r.code === code)!.id;
  const user = async (role: string, scopes: object[], linkTo?: string) => {
    const account = await inviteAndActivate(app, t.browser, t.slug);
    await assign(t.browser, account.userId, roleId(role), scopes);
    if (linkTo)
      await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
    const session = new Browser(app);
    await tenantSignIn(session, account);
    return { session, userId: account.userId };
  };
  // Responsable paie du Maroc ; gestionnaire paie de la société MA01, lui-même salarié (Paul)
  const manager = await user('PAYROLL_MANAGER', [{ type: 'COUNTRY', refCode: 'MA' }]);
  const officer = await user('PAYROLL_OFFICER', [{ type: 'COMPANY', refId: ma }], paul.id);
  const profile = (employmentId: string, baseSalary: string, browser = t.browser) =>
    browser.send('post', `${P}/employments/${employmentId}/pay-profiles`, {
      validFrom: '2020-01-01',
      baseSalary,
      dependents: 0,
      pensionRate: '0',
    });
  return { t, ma, ci, karim, paul, awa, version, user, manager, officer, profile, company };
}

async function settle(browser: Browser, periodId: string) {
  for (let i = 0; i < 150; i += 1) {
    const p = (await browser.send('get', `${P}/periods/${periodId}`).expect(200)).body;
    if (p.lastRun && !['QUEUED', 'RUNNING'].includes(p.lastRun.status)) return p;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('The payroll run did not finish');
}

describe('Règles de paie et périmètres (rôles système)', () => {
  it('responsable paie d’un pays : voit, et valide, les règles de SON pays', async () => {
    const { manager, version } = await world();
    const sets = (await manager.session.send('get', `${P}/rule-sets`).expect(200)).body;
    expect(sets).toEqual([
      expect.objectContaining({ countryCode: 'MA', canManage: true, canValidate: true }),
    ]);
    const validated = await manager.session
      .send('post', `${P}/versions/${version.id}/validate`, {
        version: version.version,
        comment: 'Règles marocaines vérifiées par le responsable paie.',
      })
      .expect(200);
    expect(validated.body.validationStatus).toBe('VALIDATED');
  });

  it('responsable paie d’un autre pays : règles marocaines introuvables, pack non installable', async () => {
    const { user, version } = await world();
    const ivorian = await user('PAYROLL_MANAGER', [{ type: 'COUNTRY', refCode: 'CI' }]);
    expect((await ivorian.session.send('get', `${P}/rule-sets`).expect(200)).body).toEqual([]);
    await ivorian.session.send('get', `${P}/versions/${version.id}`).expect(404);
    await ivorian.session
      .send('post', `${P}/versions/${version.id}/validate`, {
        version: version.version,
        comment: 'Tentative hors périmètre de pays.',
      })
      .expect(404);
    const packs = (await ivorian.session.send('get', `${P}/packs`).expect(200)).body;
    expect(packs).toEqual([expect.objectContaining({ code: 'MA', canInstall: false })]);
  });

  it('gestionnaire paie d’une société : lit les règles du pays, ne les modifie ni ne les valide', async () => {
    const { officer, version } = await world();
    const sets = (await officer.session.send('get', `${P}/rule-sets`).expect(200)).body;
    expect(sets).toEqual([
      expect.objectContaining({ countryCode: 'MA', canManage: false, canValidate: false }),
    ]);
    // Lecture du contenu (variables du mois) : nécessaire à la saisie
    await officer.session.send('get', `${P}/versions/${version.id}`).expect(200);
    await officer.session
      .send('post', `${P}/versions/${version.id}/publish`, { version: version.version })
      .expect(403);
  });
});

describe('Séparation des tâches sur sa propre paie', () => {
  it('le gestionnaire paie ne saisit ni son salaire, ni ses primes, ni ses variables', async () => {
    const { t, officer, paul, karim, profile, ma } = await world();
    expect(
      problem(await profile(paul.employmentId, '9000', officer.session).expect(403)).code,
    ).toBe(ErrorCode.SOD_VIOLATION);
    await officer.session
      .send('post', `${P}/employments/${paul.employmentId}/pay-items`, {
        code: 'TRANSPORT_ALLOWANCE',
        validFrom: '2026-01-01',
        amount: '500',
      })
      .expect(403);
    // Pour un collègue : autorisé ; devise par défaut = celle de la société
    const created = await profile(karim.employmentId, '8000', officer.session).expect(201);
    expect(created.body.currency).toBe('MAD');
    await profile(paul.employmentId, '9000').expect(201);

    const period = (
      await officer.session
        .send('post', `${P}/periods`, { companyId: ma, period: MONTH })
        .expect(201)
    ).body.id as string;
    const own = await officer.session
      .send('put', `${P}/periods/${period}/variables`, {
        employmentId: paul.employmentId,
        values: { BONUS: '5000' },
      })
      .expect(403);
    expect(problem(own).code).toBe(ErrorCode.SOD_VIOLATION);
    await officer.session
      .send('put', `${P}/periods/${period}/variables`, {
        employmentId: karim.employmentId,
        values: { BONUS: '500' },
      })
      .expect(200);
    // L'administrateur, lui, peut saisir la variable du gestionnaire
    await t.browser
      .send('put', `${P}/periods/${period}/variables`, {
        employmentId: paul.employmentId,
        values: { BONUS: '100' },
      })
      .expect(200);
  });
});

describe('Cohérence pays / société', () => {
  it('règles d’un autre pays refusées ; période d’une société sans contrat refusée au calcul', async () => {
    const { t, awa, version, profile, company } = await world();
    const awaProfile = await profile(awa.employmentId, '500000').expect(201);
    expect(awaProfile.body.currency).toBe('XOF');
    const mismatch = await t.browser
      .send('post', `${P}/simulations`, {
        versionId: version.id,
        period: MONTH,
        employmentId: awa.employmentId,
      })
      .expect(422);
    expect(problem(mismatch).errors?.[0]?.code).toBe('COUNTRY_MISMATCH');
    // Société ivoirienne : pas de règles de paie installées pour la Côte d'Ivoire
    const ci = (
      await t.browser.send('get', '/api/v1/organization/companies?limit=100').expect(200)
    ).body.data.find((c: { code: string }) => c.code === 'CI01').id as string;
    expect(
      rule(
        await t.browser.send('post', `${P}/periods`, { companyId: ci, period: MONTH }).expect(422),
      ),
    ).toBe('NO_RULE_SET');
    // Société marocaine sans salarié : la période s'ouvre, le calcul est refusé
    const empty = await company('MA02', 'MA', 'MAD');
    const period = (
      await t.browser.send('post', `${P}/periods`, { companyId: empty, period: MONTH }).expect(201)
    ).body.id as string;
    expect(rule(await t.browser.send('post', `${P}/periods/${period}/runs`).expect(422))).toBe(
      'NO_EMPLOYMENTS',
    );
  });
});

describe('Jeu de règles créé par le client (sans pack)', () => {
  it('Côte d’Ivoire : socle vide construit, publié, appliqué ; export puis import pour un autre pays', async () => {
    const { t, user, awa, profile, version: moroccan } = await world();
    const ivorian = await user('PAYROLL_MANAGER', [{ type: 'COUNTRY', refCode: 'CI' }]);
    const labels = { fr: 'Côte d’Ivoire', en: 'Ivory Coast', ar: 'ساحل العاج' };
    // Hors périmètre : un responsable paie du Maroc ne crée pas les règles ivoiriennes
    const moroccanManager = await user('PAYROLL_MANAGER', [{ type: 'COUNTRY', refCode: 'MA' }]);
    await moroccanManager.session
      .send('post', `${P}/rule-sets`, {
        countryCode: 'CI',
        labels,
        effectiveFrom: '2026-01-01',
        start: { type: 'EMPTY' },
      })
      .expect(403);

    const created = await ivorian.session
      .send('post', `${P}/rule-sets`, {
        countryCode: 'CI',
        labels,
        effectiveFrom: '2026-01-01',
        start: { type: 'EMPTY' },
      })
      .expect(201);
    expect(created.body).toMatchObject({ status: 'DRAFT', source: 'empty', issues: [] });
    const set = (await ivorian.session.send('get', `${P}/rule-sets`).expect(200)).body[0];
    expect(set).toMatchObject({ countryCode: 'CI', currency: 'XOF', sourcePack: null });
    await ivorian.session
      .send('post', `${P}/rule-sets`, {
        countryCode: 'CI',
        labels,
        effectiveFrom: '2026-01-01',
        start: { type: 'EMPTY' },
      })
      .expect(409);

    // Construction : un taux de cotisation (constante) et la rubrique correspondante
    const content = structuredClone(created.body.content);
    content.constants.push({
      code: 'PENSION_RATE',
      value: '0.063',
      label: { fr: 'Retraite salarié', en: 'Employee pension', ar: 'تقاعد الأجير' },
    });
    content.components.push({
      code: 'PENSION',
      kind: 'CONTRIBUTION',
      order: 100,
      base: 'GROSS_SOCIAL',
      rateEmployee: 'PENSION_RATE',
      label: { fr: 'Retraite', en: 'Pension', ar: 'التقاعد' },
    });
    const saved = await ivorian.session
      .send('put', `${P}/versions/${created.body.id}`, {
        content,
        effectiveFrom: '2026-01-01',
        version: created.body.version,
      })
      .expect(200);
    expect(saved.body.issues).toEqual([]);
    const published = await ivorian.session
      .send('post', `${P}/versions/${created.body.id}/publish`, { version: saved.body.version })
      .expect(200);

    // Appliqué à une salariée de la société ivoirienne (devise XOF)
    await profile(awa.employmentId, '500000').expect(201);
    const simulated = await t.browser
      .send('post', `${P}/simulations`, {
        versionId: published.body.id,
        period: MONTH,
        employmentId: awa.employmentId,
      })
      .expect(200);
    expect(simulated.body).toMatchObject({ currency: 'XOF' });
    expect(simulated.body.totals).toMatchObject({
      GROSS: '500000.00',
      EMPLOYEE_CONTRIBUTIONS: '31500.00',
      NET_PAY: '468500.00',
    });

    // Export puis import pour un autre pays (Sénégal) : contenu repris, à adapter et valider
    const file = (
      await ivorian.session.send('get', `${P}/versions/${published.body.id}/export`).expect(200)
    ).body;
    expect(file).toMatchObject({ format: 'ghr-payroll-rules', countryCode: 'CI', currency: 'XOF' });
    const imported = await t.browser
      .send('post', `${P}/rule-sets`, {
        countryCode: 'SN',
        labels: { fr: 'Sénégal', en: 'Senegal', ar: 'السنغال' },
        effectiveFrom: '2026-01-01',
        start: { type: 'IMPORT', content: file.content },
      })
      .expect(201);
    expect(imported.body).toMatchObject({ source: 'import', status: 'DRAFT' });
    expect(imported.body.content.components.map((c: { code: string }) => c.code)).toContain(
      'PENSION',
    );
    // Copie d'une version d'un autre pays (règles marocaines → Tunisie)
    const copied = await t.browser
      .send('post', `${P}/rule-sets`, {
        countryCode: 'TN',
        labels: { fr: 'Tunisie', en: 'Tunisia', ar: 'تونس' },
        effectiveFrom: '2026-01-01',
        start: { type: 'COPY', versionId: moroccan.id },
      })
      .expect(201);
    expect(copied.body.source).toBe('copy:MA v1');
    // Le responsable ivoirien ne voit que son pays
    expect(
      (await ivorian.session.send('get', `${P}/rule-sets`).expect(200)).body.map(
        (s: { countryCode: string }) => s.countryCode,
      ),
    ).toEqual(['CI']);
  });
});

describe('Bulletins de paie (modèles par pays / société, libre-service)', () => {
  it('modèle par pays, aperçu, bulletin provisoire puis définitif, consultation par le salarié', async () => {
    const { t, officer, manager, user, karim, paul, profile, ma } = await world();
    await profile(karim.employmentId, '8000').expect(201);
    await profile(paul.employmentId, '9000').expect(201);
    const settings = {
      language: 'fr',
      showLogo: true,
      showBases: true,
      showZeroLines: false,
      showInformationLines: true,
      showEmployerContributions: false,
      showCumulatives: true,
      employerIdentifiers: [{ label: 'N° CNSS', value: '1234567' }],
      employeeFields: ['employeeNumber', 'hireDate', 'seniority'],
      hiddenComponents: ['PROFESSIONAL_EXPENSES'],
      legalMentions: 'Bulletin à conserver sans limitation de durée.',
      footer: '',
    };

    // Modèle du pays : par le responsable paie du Maroc ; pas par le gestionnaire (lecture seule)
    await officer.session
      .send('post', `${P}/payslip-templates`, { countryCode: 'MA', name: 'Maroc', settings })
      .expect(403);
    const template = (
      await manager.session
        .send('post', `${P}/payslip-templates`, { countryCode: 'MA', name: 'Maroc', settings })
        .expect(201)
    ).body;
    expect(template).toMatchObject({ countryCode: 'MA', company: null, canManage: true });
    await manager.session
      .send('post', `${P}/payslip-templates`, { countryCode: 'MA', name: 'Doublon', settings })
      .expect(409);
    // Modèle propre à la société (prioritaire) ; une société d'un autre pays est refusée
    await manager.session
      .send('post', `${P}/payslip-templates`, {
        countryCode: 'MA',
        companyId: ma,
        name: 'MA01',
        settings: { ...settings, showEmployerContributions: true },
      })
      .expect(201);
    const ivorian = await user('PAYROLL_MANAGER', [{ type: 'COUNTRY', refCode: 'CI' }]);
    expect((await ivorian.session.send('get', `${P}/payslip-templates`).expect(200)).body).toEqual(
      [],
    );
    // Aperçu avec des données fictives
    const preview = await officer.session
      .send('post', `${P}/payslip-templates/preview`, { countryCode: 'MA', settings })
      .expect(200);
    expect(preview.headers['content-type']).toBe('application/pdf');

    // Bulletin provisoire (période ouverte), téléchargé par le gestionnaire
    const period = (
      await officer.session
        .send('post', `${P}/periods`, { companyId: ma, period: MONTH })
        .expect(201)
    ).body.id as string;
    await officer.session.send('post', `${P}/periods/${period}/runs`).expect(201);
    const detail = await settle(officer.session, period);
    // La personne qui a lancé le calcul est prévenue de sa fin (ADR-066)
    const notified = async (b: Browser) =>
      (await b.send('get', '/api/v1/account/notifications').expect(200)).body.data as {
        eventType: string;
        title: string;
        link: string;
      }[];
    expect(
      (await notified(officer.session)).find((n) => n.eventType === 'payroll.run_completed'),
    ).toMatchObject({ link: `/app/payroll/periods/${period}` });
    const results = (
      await officer.session.send('get', `${P}/periods/${period}/results`).expect(200)
    ).body as { id: string; employmentId: string }[];
    const karimResult = results.find((r) => r.employmentId === karim.employmentId)!.id;
    const paulResult = results.find((r) => r.employmentId === paul.employmentId)!.id;
    const draft = await officer.session
      .binary('get', `${P}/periods/${period}/results/${karimResult}/payslip`)
      .expect(200);
    expect(draft.headers['content-type']).toBe('application/pdf');
    expect((draft.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(draft.headers['cache-control']).toBe('no-store');

    // Libre-service : le salarié lié à son dossier ne voit rien avant la clôture
    const account = await inviteAndActivate(app, t.browser, t.slug);
    await t.browser.send('patch', `${E}/${karim.id}`, { userId: account.userId }).expect(200);
    const karimSession = new Browser(app);
    await tenantSignIn(karimSession, account);
    expect((await karimSession.send('get', '/api/v1/account/payslips').expect(200)).body).toEqual(
      [],
    );

    await manager.session
      .send('post', `${P}/periods/${period}/close`, { runId: detail.lastRun.id })
      .expect(200);
    // Le salarié est prévenu que son bulletin est disponible
    expect((await notified(karimSession))[0]).toMatchObject({
      eventType: 'payroll.payslip_available',
      link: '/app/payslips',
    });
    const mine = (await karimSession.send('get', '/api/v1/account/payslips').expect(200)).body;
    expect(mine).toEqual([
      expect.objectContaining({ resultId: karimResult, period: MONTH, currency: 'MAD' }),
    ]);
    const own = await karimSession
      .binary('get', `/api/v1/account/payslips/${karimResult}/pdf`)
      .expect(200);
    expect((own.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    // Le bulletin d'un collègue : introuvable
    await karimSession.binary('get', `/api/v1/account/payslips/${paulResult}/pdf`).expect(404);
    // Le modèle figé à la clôture ne bouge plus ; le modèle peut, lui, évoluer
    await manager.session
      .send('put', `${P}/payslip-templates/${template.id}`, {
        name: 'Maroc v2',
        settings: { ...settings, language: 'en' },
        version: template.version,
      })
      .expect(200);
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=payroll.payslip_downloaded&limit=10')
      .expect(200);
    expect(audit.body.data.length).toBe(2);
  });
});

describe('Chaîne complète avec les rôles système', () => {
  it('gestionnaire calcule, responsable valide les règles et clôture ; l’inverse est refusé', async () => {
    const { t, officer, manager, karim, paul, version, profile, ma } = await world();
    await profile(karim.employmentId, '8000').expect(201);
    await profile(paul.employmentId, '9000').expect(201);
    const period = (
      await officer.session
        .send('post', `${P}/periods`, { companyId: ma, period: MONTH })
        .expect(201)
    ).body.id as string;
    // Le responsable paie (périmètre pays MA) voit la période de la société MA01
    expect((await manager.session.send('get', `${P}/periods`).expect(200)).body).toHaveLength(1);

    await officer.session.send('post', `${P}/periods/${period}/runs`).expect(201);
    const detail = await settle(officer.session, period);
    expect(detail.lastRun).toMatchObject({ status: 'COMPLETED', total: 2, failed: 0 });

    // Montants : lecture C3 du gestionnaire sur sa société
    const results = (
      await officer.session.send('get', `${P}/periods/${period}/results`).expect(200)
    ).body as { employmentId: string; totals: Record<string, string> | null }[];
    expect(results.find((r) => r.employmentId === karim.employmentId)?.totals?.GROSS).toBe(
      '8800.00',
    );

    // Le gestionnaire n'a pas le droit de clôturer
    await officer.session
      .send('post', `${P}/periods/${period}/close`, { runId: detail.lastRun.id })
      .expect(403);
    // Validation des règles par un expert : FACULTATIVE — la clôture n'en dépend pas
    expect(version).toMatchObject({ validationStatus: 'TO_VALIDATE' });
    const closed = await manager.session
      .send('post', `${P}/periods/${period}/close`, { runId: detail.lastRun.id })
      .expect(200);
    expect(closed.body.status).toBe('CLOSED');
    void t;
  });
});
