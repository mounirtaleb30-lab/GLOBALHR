/**
 * Identité visuelle des clients et thème de l'interface (ADR-061) : couleur #rrggbb, logo
 * ré-encodé en PNG (taille bornée, transparence conservée, faux fichiers refusés), droits,
 * page de connexion sans authentification (sans révéler l'existence d'un client), SuperAdmin,
 * audit, préférence de thème par utilisateur.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PNG } from 'pngjs';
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
const B = '/api/v1/branding';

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

const json = <T>(res: request.Response) =>
  (Buffer.isBuffer(res.body) ? JSON.parse(res.body.toString('utf8')) : res.body) as T;

/** PNG de test : moitié gauche rouge opaque, moitié droite transparente */
function samplePng(width = 1200, height = 600): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      png.data[i] = 220;
      png.data[i + 1] = 20;
      png.data[i + 2] = 60;
      png.data[i + 3] = x < width / 2 ? 255 : 0;
    }
  }
  return PNG.sync.write(png);
}

const upload = (b: Browser, path: string, bytes: Buffer) =>
  b.binary('put', path, bytes, { 'X-File-Name': 'logo.png' });

describe('Identité visuelle du client', () => {
  it('couleur et logo par l’administrateur ; lecture par tous ; droits et validations', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    expect((await t.browser.send('get', B).expect(200)).body).toEqual({
      primaryColor: null,
      logoVersion: null,
    });
    const color = await t.browser.send('put', B, { primaryColor: ' #1D4ED8 ' }).expect(200);
    expect(color.body.primaryColor).toBe('#1d4ed8');
    for (const bad of ['red', '#12345', 'url(javascript:x)']) {
      await t.browser.send('put', B, { primaryColor: bad }).expect(400);
    }

    // Logo : ré-encodé en PNG, 512 px au plus, transparence conservée
    const set = json<{ logoVersion: string }>(
      await upload(t.browser, `${B}/logo`, samplePng()).expect(200),
    );
    expect(set.logoVersion).toMatch(/^[0-9a-f-]{36}$/);
    const logo = await t.browser.send('get', `${B}/logo`).expect(200);
    expect(logo.headers['content-type']).toBe('image/png');
    expect(logo.headers['x-content-type-options']).toBe('nosniff');
    const stored = PNG.sync.read(logo.body as Buffer);
    expect([stored.width, stored.height]).toEqual([512, 256]);
    expect(stored.data[3]).toBe(255); // coin gauche opaque
    expect(stored.data[(stored.width - 1) * 4 + 3]).toBe(0); // coin droit transparent

    // Faux fichiers et fichiers trop lourds refusés ; rien n'est remplacé
    const fake = await upload(t.browser, `${B}/logo`, Buffer.from('%PDF-1.7 not an image')).expect(
      422,
    );
    expect(json<{ code: string }>(fake).code).toBe(ErrorCode.FILE_REJECTED);
    await upload(t.browser, `${B}/logo`, Buffer.alloc(2 * 1024 * 1024 + 1, 1)).expect(422);
    expect((await t.browser.send('get', B).expect(200)).body.logoVersion).toBe(set.logoVersion);

    // Un utilisateur sans le droit lit, mais ne modifie pas
    const reader = await inviteAndActivate(app, t.browser, t.slug);
    const role = await createRole(t.browser, ['iam.user:read']);
    await assign(t.browser, reader.userId, role.id);
    const session = new Browser(app);
    await tenantSignIn(session, reader);
    expect((await session.send('get', B).expect(200)).body.primaryColor).toBe('#1d4ed8');
    await session.send('get', `${B}/logo`).expect(200);
    await session.send('put', B, { primaryColor: '#000000' }).expect(403);
    await upload(session, `${B}/logo`, samplePng()).expect(403);
    await session.send('delete', `${B}/logo`).expect(403);

    const audit = await t.browser.send('get', '/api/v1/audit/logs?action=branding&limit=10');
    expect(audit.body.data.map((e: { action: string }) => e.action)).toEqual(
      expect.arrayContaining(['branding.color_updated', 'branding.logo_updated']),
    );

    // Retrait du logo
    expect((await t.browser.send('delete', `${B}/logo`).expect(200)).body.logoVersion).toBeNull();
    await t.browser.send('get', `${B}/logo`).expect(404);
  });

  it('page de connexion : identité d’un client actif, rien pour un identifiant inconnu', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    await t.browser.send('put', B, { primaryColor: '#0f766e' }).expect(200);
    await upload(t.browser, `${B}/logo`, samplePng(300, 300)).expect(200);
    const anonymous = new Browser(app);
    const pub = await anonymous
      .send('get', `/api/v1/public/tenants/${t.slug}/branding`)
      .expect(200);
    expect(pub.body.primaryColor).toBe('#0f766e');
    expect(pub.body.logoVersion).not.toBeNull();
    const logo = await anonymous.send('get', `/api/v1/public/tenants/${t.slug}/logo`).expect(200);
    expect(logo.headers['content-type']).toBe('image/png');
    // Inconnu : réponse identique à un client sans identité (aucun oracle d'existence)
    expect(
      (await anonymous.send('get', '/api/v1/public/tenants/inconnu-zz/branding').expect(200)).body,
    ).toEqual({ primaryColor: null, logoVersion: null });
    await anonymous.send('get', '/api/v1/public/tenants/inconnu-zz/logo').expect(404);
    await anonymous.send('get', '/api/v1/public/tenants/Bad_Slug!/branding').expect(400);
    // Client suspendu : identité de la plateforme
    await superadmin
      .send('post', `/api/v1/platform/tenants/${t.tenantId}/suspend`, { reason: 'Test' })
      .expect(200);
    expect(
      (await anonymous.send('get', `/api/v1/public/tenants/${t.slug}/branding`).expect(200)).body
        .primaryColor,
    ).toBeNull();
  });

  it('SuperAdmin : définit l’identité d’un client, tracée aux deux journaux', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const P = `/api/v1/platform/tenants/${t.tenantId}/branding`;
    expect((await superadmin.send('put', P, { primaryColor: '#7c3aed' }).expect(200)).body).toEqual(
      {
        primaryColor: '#7c3aed',
        logoVersion: null,
      },
    );
    await upload(superadmin, `${P}/logo`, samplePng(200, 100)).expect(200);
    await superadmin.send('get', `${P}/logo`).expect(200);
    // Visible du client
    expect((await t.browser.send('get', B).expect(200)).body.primaryColor).toBe('#7c3aed');
    const tenantAudit = await t.browser.send('get', '/api/v1/audit/logs?action=branding&limit=10');
    expect(
      (tenantAudit.body.data as { action: string; actorType: string }[]).find(
        (e) => e.action === 'branding.color_updated',
      ),
    ).toMatchObject({ actorType: 'SYSTEM' });
    // Un tenant inconnu : 404
    await superadmin
      .send('get', '/api/v1/platform/tenants/00000000-0000-7000-8000-000000000000/branding')
      .expect(404);
  });
});

describe('Thème de l’interface', () => {
  it('chaque utilisateur choisit système, clair ou sombre (client et SuperAdmin)', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    expect(
      (await t.browser.send('get', '/api/v1/account/me').expect(200)).body.themePreference,
    ).toBe('SYSTEM');
    const dark = await t.browser
      .send('put', '/api/v1/account/preferences/theme', { theme: 'DARK' })
      .expect(200);
    expect(dark.body.themePreference).toBe('DARK');
    await t.browser.send('put', '/api/v1/account/preferences/theme', { theme: 'PINK' }).expect(400);
    expect(
      (await t.browser.send('get', '/api/v1/account/me').expect(200)).body.themePreference,
    ).toBe('DARK');
    const light = await superadmin
      .send('put', '/api/v1/platform/auth/me/theme', { theme: 'LIGHT' })
      .expect(200);
    expect(light.body.themePreference).toBe('LIGHT');
    await superadmin.send('put', '/api/v1/platform/auth/me/theme', { theme: 'SYSTEM' }).expect(200);
  });
});
