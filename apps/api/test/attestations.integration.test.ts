/**
 * Attestations et documents RH (ADR-076) : modèles standard et personnalisés (variables
 * contrôlées, versions), libre-service du collaborateur, demande traitée par les RH,
 * données confidentielles réservées, registre, vérification publique, isolation.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import { assign, inviteAndActivate, tenantSignIn, tenantWithAdmin } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const A = '/api/v1/attestations';

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
const rule = (res: { body: { code?: string; errors?: { code: string }[] } }) =>
  res.body.errors?.[0]?.code ?? res.body.code;
let w: Awaited<ReturnType<typeof world>>;
type Template = {
  id: string;
  code: string;
  sensitivity: string;
  selfService: boolean;
  version: number;
};

async function world() {
  const t = await tenantWithAdmin(app, superadmin, { modules: ['leave', 'contract', 'payroll'] });
  const company = (
    await t.browser
      .send('post', '/api/v1/organization/companies', {
        code: 'MA01',
        legalName: 'MA01 SA',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: 'UTC',
        registrationNumber: '123456',
        validFrom: '2019-01-01',
      })
      .expect(201)
  ).body.id as string;
  const hire = async (firstName: string, extra: object = {}) => {
    const res = await t.browser
      .send('post', '/api/v1/employees', {
        firstName,
        lastName: 'Doc',
        companyId: company,
        hireDate: '2021-03-01',
        ...extra,
      })
      .expect(201);
    return { id: res.body.id as string, employmentId: res.body.employments[0].id as string };
  };
  const amina = await hire('Amina', { gender: 'FEMALE' });
  const bilal = await hire('Bilal');
  await t.browser
    .send('post', `/api/v1/payroll/employments/${amina.employmentId}/pay-profiles`, {
      validFrom: '2021-03-01',
      baseSalary: '8000',
      currency: 'MAD',
      dependents: 0,
      pensionRate: '0',
    })
    .expect(201);
  const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
    id: string;
    code: string;
  }[];
  const user = async (role: string | null, scopes: object[], linkTo?: string) => {
    const account = await inviteAndActivate(app, t.browser, t.slug);
    if (role)
      await assign(t.browser, account.userId, roles.find((r) => r.code === role)!.id, scopes);
    if (linkTo)
      await t.browser
        .send('patch', `/api/v1/employees/${linkTo}`, { userId: account.userId })
        .expect(200);
    const session = new Browser(app);
    await tenantSignIn(session, account);
    return session;
  };
  const hr = await user('HR_OFFICER', [{ type: 'TENANT' }]);
  const aminaSession = await user('EMPLOYEE', [{ type: 'SELF' }], amina.id);
  return { t, company, amina, bilal, hr, aminaSession };
}

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
  w = await world();
}, 240_000);

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
});

let templates: Template[] = [];
const byCode = (code: string) => templates.find((t) => t.code === code)!;
let issuedCode = '';

describe('Attestations et documents RH', () => {
  it('modèles standard installés ; modèle personnalisé contrôlé et versionné', async () => {
    templates = (await w.t.browser.send('post', `${A}/templates/install`).expect(200)).body;
    expect(templates.map((t) => t.code)).toEqual([
      'ANNUAL_INCOME_STATEMENT',
      'EMPLOYMENT_END_CERTIFICATE',
      'SALARY_CERTIFICATE',
      'SALARY_DOMICILIATION',
      'WORK_CERTIFICATE',
    ]);
    expect(byCode('WORK_CERTIFICATE')).toMatchObject({ sensitivity: 'C1', selfService: true });
    expect(byCode('SALARY_CERTIFICATE').sensitivity).toBe('C3');
    // Réinstaller n'ajoute rien
    expect(
      (await w.t.browser.send('post', `${A}/templates/install`).expect(200)).body,
    ).toHaveLength(5);
    // Les RH (sans le paramétrage) ne créent pas de modèle
    await w.hr
      .send('post', `${A}/templates`, {
        code: 'X1',
        labels: { fr: 'X' },
        category: 'OTHER',
        bodies: { fr: { title: 'Titre', body: 'Texte de plus de dix caractères' } },
      })
      .expect(403);
    await w.t.browser
      .send('post', `${A}/templates`, {
        code: 'BAD',
        labels: { fr: 'X' },
        category: 'OTHER',
        bodies: { fr: { title: 'Titre', body: 'Bonjour {{employee.salaireSecret}} !' } },
      })
      .expect(400);
    const updated = (
      await w.t.browser
        .send('patch', `${A}/templates/${byCode('WORK_CERTIFICATE').id}`, {
          signatoryName: 'Sara Directrice',
          signatoryTitle: 'Directrice des ressources humaines',
        })
        .expect(200)
    ).body;
    expect(updated.version).toBe(2);
  });

  it('libre-service : attestation de travail ; document confidentiel réservé aux RH', async () => {
    const res = await w.aminaSession
      .send('post', `${A}/me/issue`, { templateId: byCode('WORK_CERTIFICATE').id, language: 'fr' })
      .expect(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['x-attestation-reference']).toMatch(/^ATT-\d{4}-\d{5}$/);
    issuedCode = res.headers['x-verification-code'] as string;
    expect(issuedCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(
      rule(
        await w.aminaSession
          .send('post', `${A}/me/issue`, { templateId: byCode('SALARY_CERTIFICATE').id })
          .expect(403),
      ),
    ).toBe('NOT_SELF_SERVICE');
    expect(
      rule(
        await w.aminaSession
          .send('post', `${A}/me/issue`, { templateId: byCode('ANNUAL_INCOME_STATEMENT').id })
          .expect(400),
      ),
    ).toBe('YEAR_REQUIRED');
    // Le collaborateur ne délivre rien aux autres
    await w.aminaSession
      .send('post', `${A}/issue`, {
        employmentId: w.bilal.employmentId,
        templateId: byCode('WORK_CERTIFICATE').id,
      })
      .expect(403);
  });

  it('demande aux RH : notification, délivrance, document disponible ; données manquantes', async () => {
    const request = (
      await w.aminaSession
        .send('post', `${A}/me/requests`, {
          templateId: byCode('SALARY_CERTIFICATE').id,
          comment: 'Pour un dossier de crédit',
        })
        .expect(201)
    ).body;
    expect(request).toMatchObject({ status: 'PENDING', canCancel: true, canDecide: false });
    const notes = (await w.hr.send('get', '/api/v1/account/notifications').expect(200)).body
      .data as {
      eventType: string;
    }[];
    expect(notes.some((n) => n.eventType === 'employee.attestation_requested')).toBe(true);
    const pending = (await w.hr.send('get', `${A}/requests?status=PENDING`).expect(200)).body;
    expect(pending.find((r: { id: string }) => r.id === request.id).canDecide).toBe(true);
    await w.hr
      .send('post', `${A}/requests/${request.id}/decide`, { decision: 'REJECT' })
      .expect(400);
    const issued = (
      await w.hr
        .send('post', `${A}/requests/${request.id}/decide`, { decision: 'ISSUE' })
        .expect(200)
    ).body;
    expect(issued.status).toBe('ISSUED');
    expect(issued.documentId).toBeTruthy();
    await w.hr
      .send('post', `${A}/requests/${request.id}/decide`, { decision: 'ISSUE' })
      .expect(409);

    const mine = (await w.aminaSession.send('get', `${A}/me`).expect(200)).body;
    expect(
      mine.documents.map((d: { template: { code: string } }) => d.template.code).sort(),
    ).toEqual(['SALARY_CERTIFICATE', 'WORK_CERTIFICATE']);
    const pdf = await w.aminaSession
      .send('get', `${A}/documents/${issued.documentId}/pdf`)
      .expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');

    // Bilal n'a pas de situation de paie : l'attestation de salaire est refusée
    expect(
      rule(
        await w.hr
          .send('post', `${A}/issue`, {
            employmentId: w.bilal.employmentId,
            templateId: byCode('SALARY_CERTIFICATE').id,
          })
          .expect(422),
      ),
    ).toBe('MISSING_DATA');
    const work = await w.hr
      .send('post', `${A}/issue`, {
        employmentId: w.bilal.employmentId,
        templateId: byCode('WORK_CERTIFICATE').id,
        language: 'en',
      })
      .expect(200);
    expect(work.headers['x-attestation-reference']).toMatch(/^ATT-/);
    const registry = (await w.hr.send('get', `${A}/documents`).expect(200)).body;
    expect(registry).toHaveLength(3);
    // Amina ne voit pas le document de Bilal
    const bilalDoc = registry.find(
      (d: { person: { employmentId: string } }) => d.person.employmentId === w.bilal.employmentId,
    );
    await w.aminaSession.send('get', `${A}/documents/${bilalDoc.id}/pdf`).expect(404);
  });

  it('vérification publique par le code imprimé ; aucune donnée personnelle', async () => {
    const anonymous = new Browser(app);
    const ok = (await anonymous.send('get', `/api/v1/verify/${w.t.slug}/${issuedCode}`).expect(200))
      .body;
    expect(ok).toMatchObject({
      valid: true,
      company: 'MA01 SA',
      template: 'Attestation de travail',
    });
    expect(JSON.stringify(ok)).not.toContain('Amina');
    expect(
      (await anonymous.send('get', `/api/v1/verify/${w.t.slug}/AAAA-BBBB-CCCC`).expect(200)).body
        .valid,
    ).toBe(false);
    expect(
      (await anonymous.send('get', `/api/v1/verify/client-inconnu/${issuedCode}`).expect(200)).body
        .valid,
    ).toBe(false);
  });

  it('isole les documents d’un autre client', async () => {
    const other = await tenantWithAdmin(app, superadmin, { modules: [] });
    const doc = (await w.hr.send('get', `${A}/documents`).expect(200)).body[0];
    expect((await other.browser.send('get', `${A}/documents/${doc.id}/pdf`)).status).toBe(404);
    expect((await other.browser.send('get', `${A}/documents`).expect(200)).body).toEqual([]);
    await other.browser
      .send('post', `${A}/issue`, {
        employmentId: w.amina.employmentId,
        templateId: byCode('WORK_CERTIFICATE').id,
      })
      .expect(404);
    expect(ErrorCode.VALIDATION_FAILED).toBeDefined();
  });
});
