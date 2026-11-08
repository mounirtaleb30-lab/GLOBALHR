/**
 * Paramétrage no-code (ADR-050) : module soumis à licence, champs personnalisés (types,
 * calculs, validation partagée, archivage), formulaire de fiche versionné, permissions.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  assign,
  createRole,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
const B = '/api/v1/builder';
const code = (res: request.Response) => (JSON.parse(res.text) as { code: string }).code;
const L = (fr: string) => ({ fr });

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
});

async function tenantWithBuilder() {
  const t = await tenantWithAdmin(app, superadmin);
  await superadmin
    .send('put', `/api/v1/platform/tenants/${t.tenantId}/modules/builder`, { enabled: true })
    .expect(200);
  return t;
}

const field = (key: string, options: object, extra: object = {}) => ({
  entityType: 'USER',
  key,
  labels: L(key),
  options,
  ...extra,
});

describe('Module soumis à licence', () => {
  it('refuse le paramétrage et masque les champs tant que le module n’est pas activé', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const res = await t.browser.send('get', `${B}/fields?entity=USER`).expect(403);
    expect(code(res)).toBe(ErrorCode.MODULE_DISABLED);
    const user = await inviteAndActivate(app, t.browser, t.slug);
    const detail = await t.browser.send('get', `/api/v1/iam/users/${user.userId}`).expect(200);
    expect(detail.body.attributes).toBeNull();
    const patch = await t.browser
      .send('patch', `/api/v1/iam/users/${user.userId}`, { customAttributes: {} })
      .expect(403);
    expect(code(patch)).toBe(ErrorCode.MODULE_DISABLED);
    const caps = await t.browser.send('get', '/api/v1/account/capabilities').expect(200);
    expect(caps.body.modules).not.toContain('builder');

    // Activation par l'éditeur : effet immédiat
    await superadmin
      .send('put', `/api/v1/platform/tenants/${t.tenantId}/modules/builder`, { enabled: true })
      .expect(200);
    await t.browser.send('get', `${B}/fields?entity=USER`).expect(200);
    expect(
      (await t.browser.send('get', '/api/v1/account/capabilities').expect(200)).body.modules,
    ).toContain('builder');
  });
});

describe('Champs personnalisés', () => {
  it('crée des champs typés, refuse les définitions invalides', async () => {
    const t = await tenantWithBuilder();
    await t.browser
      .send('post', `${B}/fields`, field('badge', { type: 'TEXT', maxLength: 10 }))
      .expect(201);
    await t.browser
      .send('post', `${B}/fields`, field('level', { type: 'NUMBER', min: 1, max: 5, decimals: 0 }))
      .expect(201);
    await t.browser
      .send(
        'post',
        `${B}/fields`,
        field('site', {
          type: 'SELECT',
          choices: [
            { value: 'PAR', labels: L('Paris') },
            { value: 'CAS', labels: L('Casablanca') },
          ],
        }),
      )
      .expect(201);
    await t.browser
      .send(
        'post',
        `${B}/fields`,
        field('langs', {
          type: 'MULTI_SELECT',
          choices: [
            { value: 'fr', labels: L('FR') },
            { value: 'ar', labels: L('AR') },
          ],
        }),
      )
      .expect(201);
    const computed = await t.browser
      .send(
        'post',
        `${B}/fields`,
        field('score', { type: 'COMPUTED', expression: 'level * 10', resultType: 'number' }),
      )
      .expect(201);
    expect(computed.body).toMatchObject({
      fieldType: 'COMPUTED',
      options: { expression: 'level * 10', resultType: 'number' },
    });

    // Calcul sur une liste multiple ou une variable inconnue : refusé à la création
    const multi = await t.browser
      .send(
        'post',
        `${B}/fields`,
        field('bad', { type: 'COMPUTED', expression: 'langs == "fr"', resultType: 'boolean' }),
      )
      .expect(400);
    expect(JSON.parse(multi.text).errors[0]).toMatchObject({
      path: 'options.expression',
      code: 'UNKNOWN_VARIABLE',
    });
    await t.browser
      .send(
        'post',
        `${B}/fields`,
        field('bad2', { type: 'COMPUTED', expression: 'level > 1', resultType: 'number' }),
      )
      .expect(400);
    // Clé en double, sensibilité non disponible, calcul obligatoire, bornes incohérentes
    expect(
      code(
        await t.browser.send('post', `${B}/fields`, field('badge', { type: 'TEXT' })).expect(409),
      ),
    ).toBe(ErrorCode.CONFLICT);
    await t.browser
      .send('post', `${B}/fields`, field('secret', { type: 'TEXT' }, { sensitivity: 'C3' }))
      .expect(400);
    await t.browser
      .send(
        'post',
        `${B}/fields`,
        field(
          'req',
          { type: 'COMPUTED', expression: 'level', resultType: 'number' },
          { isRequired: true },
        ),
      )
      .expect(400);
    await t.browser
      .send('post', `${B}/fields`, field('range', { type: 'NUMBER', min: 5, max: 1, decimals: 0 }))
      .expect(400);
    // Le type d'un champ est immuable
    const badge = (await t.browser.send('get', `${B}/fields?entity=USER`).expect(200)).body.find(
      (f: { key: string }) => f.key === 'badge',
    );
    await t.browser
      .send('patch', `${B}/fields/${badge.id}`, {
        options: { type: 'NUMBER', min: null, max: null, decimals: 0 },
      })
      .expect(422);
  });

  it('valide les valeurs saisies avec le schéma partagé et calcule les champs calculés', async () => {
    const t = await tenantWithBuilder();
    await t.browser
      .send(
        'post',
        `${B}/fields`,
        field('badge', { type: 'TEXT', maxLength: 10 }, { isRequired: true }),
      )
      .expect(201);
    await t.browser
      .send('post', `${B}/fields`, field('level', { type: 'NUMBER', min: 1, max: 5, decimals: 1 }))
      .expect(201);
    await t.browser.send('post', `${B}/fields`, field('since', { type: 'DATE' })).expect(201);
    await t.browser.send('post', `${B}/fields`, field('remote', { type: 'BOOLEAN' })).expect(201);
    await t.browser
      .send(
        'post',
        `${B}/fields`,
        field('score', { type: 'COMPUTED', expression: 'level * 10', resultType: 'number' }),
      )
      .expect(201);
    const user = await inviteAndActivate(app, t.browser, t.slug);
    const url = `/api/v1/iam/users/${user.userId}`;

    const invalid = await t.browser
      .send('patch', url, {
        customAttributes: { badge: 'B-0042', level: 7.25, unknown: 1, score: 3 },
      })
      .expect(400);
    expect(JSON.parse(invalid.text).errors.map((e: { path: string }) => e.path)).toEqual(
      expect.arrayContaining(['customAttributes.level', 'customAttributes']),
    );
    await t.browser.send('patch', url, { customAttributes: { level: 2 } }).expect(400); // badge obligatoire

    const saved = await t.browser
      .send('patch', url, {
        customAttributes: { badge: 'B-0042', level: 2.5, since: '2026-01-15', remote: true },
      })
      .expect(200);
    expect(saved.body.attributes.values).toEqual({
      badge: 'B-0042',
      level: 2.5,
      since: '2026-01-15',
      remote: true,
    });
    expect(saved.body.attributes.computed).toEqual({ score: '25' });

    // Archivage : refusé si un calcul en dépend ; sinon la valeur est conservée et masquée
    const fields = (await t.browser.send('get', `${B}/fields?entity=USER`).expect(200)).body as {
      id: string;
      key: string;
    }[];
    const id = (k: string) => fields.find((f) => f.key === k)!.id;
    expect(
      code(
        await t.browser
          .send('patch', `${B}/fields/${id('level')}`, { isActive: false })
          .expect(422),
      ),
    ).toBe(ErrorCode.INVALID_STATE_TRANSITION);
    await t.browser.send('patch', `${B}/fields/${id('remote')}`, { isActive: false }).expect(200);
    const afterArchive = await t.browser
      .send('patch', url, { customAttributes: { badge: 'B-0043' } })
      .expect(200);
    expect(afterArchive.body.attributes.values).toEqual({
      badge: 'B-0043',
      level: null,
      since: null,
    });
    await t.browser.send('patch', `${B}/fields/${id('remote')}`, { isActive: true }).expect(200);
    const restored = await t.browser.send('get', url).expect(200);
    expect(restored.body.attributes.values.remote).toBe(true); // jamais perdue
  });
});

describe('Formulaire de fiche', () => {
  it('propose une mise en page, signale les anomalies, publie une version immuable', async () => {
    const t = await tenantWithBuilder();
    await t.browser.send('post', `${B}/fields`, field('badge', { type: 'TEXT' })).expect(201);
    await t.browser
      .send(
        'post',
        `${B}/fields`,
        field('site', {
          type: 'SELECT',
          choices: [
            { value: 'PAR', labels: L('Paris') },
            { value: 'CAS', labels: L('Casablanca') },
          ],
        }),
      )
      .expect(201);
    await t.browser
      .send('post', `${B}/fields`, field('mandatory', { type: 'TEXT' }, { isRequired: true }))
      .expect(201);

    const initial = await t.browser.send('get', `${B}/forms/USER`).expect(200);
    expect(initial.body).toMatchObject({ editable: true, publishedVersion: null });
    expect(initial.body.layout.sections[0].fields).toEqual(['badge', 'site', 'mandatory']);
    // Le concepteur reçoit les définitions actives (sans exiger la gestion des champs)
    expect(initial.body.fields.map((f: { key: string }) => f.key)).toEqual([
      'badge',
      'site',
      'mandatory',
    ]);

    const broken = {
      sections: [
        { key: 'main', labels: L('Général'), fields: ['site', 'ghost', 'site'] },
        { key: 'casa', labels: L('Casablanca'), fields: ['badge'], visibleWhen: 'site == 1' },
      ],
    };
    const draft = await t.browser
      .send('put', `${B}/forms/USER/draft`, { layout: broken })
      .expect(200);
    expect(draft.body.issues.map((i: { code: string }) => i.code)).toEqual(
      expect.arrayContaining([
        'UNKNOWN_FIELD',
        'DUPLICATE_FIELD',
        'INVALID_CONDITION',
        'MISSING_REQUIRED',
      ]),
    );
    await t.browser.send('post', `${B}/forms/USER/publish`).expect(400);

    const layout = {
      sections: [
        { key: 'main', labels: L('Général'), fields: ['site', 'mandatory'] },
        { key: 'casa', labels: L('Casablanca'), fields: ['badge'], visibleWhen: 'site == "CAS"' },
      ],
    };
    await t.browser.send('put', `${B}/forms/USER/draft`, { layout }).expect(200);
    const published = await t.browser.send('post', `${B}/forms/USER/publish`).expect(200);
    expect(published.body).toMatchObject({ editable: false, publishedVersion: 1, issues: [] });

    const user = await inviteAndActivate(app, t.browser, t.slug);
    const detail = await t.browser.send('get', `/api/v1/iam/users/${user.userId}`).expect(200);
    expect(detail.body.attributes.layout).toEqual(layout);
  });
});

describe('Permissions et cloisonnement', () => {
  it('réserve le paramétrage aux permissions dédiées et cloisonne les clients', async () => {
    const t = await tenantWithBuilder();
    const other = await tenantWithBuilder();
    const created = await t.browser
      .send('post', `${B}/fields`, field('badge', { type: 'TEXT' }))
      .expect(201);

    const reader = await inviteAndActivate(app, t.browser, t.slug);
    const role = await createRole(t.browser, ['iam.user:read']);
    await assign(t.browser, reader.userId, role.id);
    const session = new Browser(app);
    await tenantSignIn(session, reader);
    expect(code(await session.send('get', `${B}/fields?entity=USER`).expect(403))).toBe(
      ErrorCode.FORBIDDEN,
    );
    // Un lecteur voit néanmoins les champs sur la fiche (définitions incluses)
    const detail = await session.send('get', `/api/v1/iam/users/${reader.userId}`).expect(200);
    expect(detail.body.attributes.fields.map((f: { key: string }) => f.key)).toEqual(['badge']);

    await other.browser
      .send('patch', `${B}/fields/${created.body.id}`, { isActive: false })
      .expect(404);
    expect((await other.browser.send('get', `${B}/fields?entity=USER`).expect(200)).body).toEqual(
      [],
    );
    await other.browser.send('get', `${B}/fields?entity=CONTRACT`).expect(400);
    // Formulaire : celui de l'autre client ne voit aucun champ ni version du premier
    const otherForm = await other.browser.send('get', `${B}/forms/USER`).expect(200);
    expect(otherForm.body).toMatchObject({ fields: [], versions: [], publishedVersion: null });
  });
});
