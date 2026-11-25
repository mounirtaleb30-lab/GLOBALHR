/**
 * Menu de navigation personnalisé (T4-07, ADR-051) : cibles du catalogue uniquement, liens
 * HTTPS, deux niveaux, filtrage serveur selon les droits de chaque utilisateur, cloisonnement.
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
const M = '/api/v1/builder/menu';
const code = (res: request.Response) => (JSON.parse(res.text) as { code: string }).code;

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

const MENU = {
  items: [
    { type: 'SYSTEM_PAGE', page: 'companies', labels: { fr: 'Nos sociétés' } },
    {
      type: 'GROUP',
      labels: { fr: 'Administration', en: 'Administration' },
      children: [
        { type: 'SYSTEM_PAGE', page: 'users' },
        { type: 'SYSTEM_PAGE', page: 'audit' },
        {
          type: 'EXTERNAL_LINK',
          url: 'https://intranet.example.com/rh',
          labels: { fr: 'Intranet RH' },
        },
      ],
    },
    {
      type: 'EXTERNAL_LINK',
      url: 'https://wiki.example.com/',
      labels: { fr: 'Wiki' },
      requiredPermission: 'iam.user:read',
    },
    {
      type: 'GROUP',
      labels: { fr: 'Vide pour Nadia' },
      children: [{ type: 'SYSTEM_PAGE', page: 'roles' }],
    },
  ],
};

describe('Menu personnalisé', () => {
  it('propose le menu standard, enregistre, relit dans l’ordre et revient au standard', async () => {
    const t = await tenantWithBuilder();
    const initial = await t.browser.send('get', M).expect(200);
    expect(initial.body.custom).toBe(false);
    expect(initial.body.items.map((e: { page: string }) => e.page)).toEqual([
      'tasks',
      'analytics',
      'reports',
      'employees',
      'imports',
      'attestations',
      'leave',
      'payroll',
      'payslips',
      'users',
      'roles',
      'security',
      'workflows',
      'builder',
      'audit',
      'branding',
      'training',
      'performance',
      'recruitment',
      'time',
      'talent',
      'notifications',
      'organization',
      'companies',
    ]);
    // Le menu standard n'est pas « personnalisé » : la navigation par défaut s'applique
    expect((await t.browser.send('get', '/api/v1/account/menu').expect(200)).body).toEqual({
      menu: null,
    });

    const saved = await t.browser.send('put', M, MENU).expect(200);
    expect(saved.body.custom).toBe(true);
    expect(saved.body.items).toEqual(MENU.items);
    expect(saved.body.updatedAt).not.toBeNull();
    expect((await t.browser.send('get', M).expect(200)).body.items).toEqual(MENU.items);

    const audit = await t.browser.send('get', '/api/v1/audit/logs?action=builder.menu&limit=10');
    expect(audit.body.data.map((e: { action: string }) => e.action)).toContain(
      'builder.menu_updated',
    );

    const reset = await t.browser.send('delete', M).expect(200);
    expect(reset.body.custom).toBe(false);
    expect((await t.browser.send('get', '/api/v1/account/menu').expect(200)).body.menu).toBeNull();
  });

  it('refuse les cibles hors catalogue, les liens non HTTPS et plus de deux niveaux', async () => {
    const t = await tenantWithBuilder();
    const invalid: unknown[] = [
      [{ type: 'SYSTEM_PAGE', page: 'timesheets' }],
      [{ type: 'SYSTEM_PAGE', page: 'home' }], // épinglée : toujours présente, non plaçable
      [
        { type: 'SYSTEM_PAGE', page: 'users' },
        { type: 'SYSTEM_PAGE', page: 'users' },
      ],
      [{ type: 'EXTERNAL_LINK', url: 'http://intranet.example.com', labels: { fr: 'x' } }],
      [{ type: 'EXTERNAL_LINK', url: 'javascript:alert(1)', labels: { fr: 'x' } }],
      [{ type: 'EXTERNAL_LINK', url: 'https://user:pass@evil.example.com', labels: { fr: 'x' } }],
      [{ type: 'EXTERNAL_LINK', url: 'https://example.com' }],
      [{ type: 'SYSTEM_PAGE', page: 'users', requiredPermission: 'iam.everything:do' }],
      [
        {
          type: 'GROUP',
          labels: { fr: 'A' },
          children: [{ type: 'GROUP', labels: { fr: 'B' }, children: [] }],
        },
      ],
      [{ type: 'GROUP', labels: { fr: 'A' }, children: [], url: 'https://example.com' }],
      Array.from({ length: 31 }, () => ({
        type: 'EXTERNAL_LINK',
        url: 'https://example.com',
        labels: { fr: 'x' },
      })),
    ];
    for (const items of invalid) {
      const res = await t.browser.send('put', M, { items });
      expect(res.status, JSON.stringify(items).slice(0, 120)).toBe(400);
    }
    expect((await t.browser.send('get', M).expect(200)).body.custom).toBe(false);
  });

  it('filtre le menu de chaque utilisateur selon ses droits (le menu ne donne aucun accès)', async () => {
    const t = await tenantWithBuilder();
    await t.browser.send('put', M, MENU).expect(200);
    const nadia = await inviteAndActivate(app, t.browser, t.slug);
    const role = await createRole(t.browser, ['organization.company:read']);
    await assign(t.browser, nadia.userId, role.id);
    const session = new Browser(app);
    await tenantSignIn(session, nadia);

    const menu = (await session.send('get', '/api/v1/account/menu').expect(200)).body.menu;
    // Pages non autorisées et lien soumis à permission retirés ; groupe vide supprimé ;
    // les permissions exigées ne sont jamais renvoyées
    expect(menu.items).toEqual([
      { type: 'SYSTEM_PAGE', page: 'companies', labels: { fr: 'Nos sociétés' } },
      {
        type: 'GROUP',
        labels: { fr: 'Administration', en: 'Administration' },
        children: [
          {
            type: 'EXTERNAL_LINK',
            url: 'https://intranet.example.com/rh',
            labels: { fr: 'Intranet RH' },
          },
        ],
      },
    ]);
    // Le menu reste un confort d'affichage : les pages et l'API gardent leurs contrôles
    await session.send('get', '/api/v1/iam/users').expect(403);
    expect(code(await session.send('get', M).expect(403))).toBe(ErrorCode.FORBIDDEN);

    // L'administrateur voit toutes les entrées (sans la permission exigée)
    const admin = (await t.browser.send('get', '/api/v1/account/menu').expect(200)).body.menu;
    expect(admin.items).toHaveLength(4);
    expect(admin.items[2]).toEqual({
      type: 'EXTERNAL_LINK',
      url: 'https://wiki.example.com/',
      labels: { fr: 'Wiki' },
    });
  });

  it('ignore le menu si le module est désactivé et cloisonne les clients', async () => {
    const t = await tenantWithBuilder();
    const other = await tenantWithBuilder();
    await t.browser.send('put', M, MENU).expect(200);
    expect((await other.browser.send('get', M).expect(200)).body.custom).toBe(false);
    expect(
      (await other.browser.send('get', '/api/v1/account/menu').expect(200)).body.menu,
    ).toBeNull();

    await superadmin
      .send('put', `/api/v1/platform/tenants/${t.tenantId}/modules/builder`, { enabled: false })
      .expect(200);
    expect((await t.browser.send('get', '/api/v1/account/menu').expect(200)).body.menu).toBeNull();
    expect(code(await t.browser.send('get', M).expect(403))).toBe(ErrorCode.MODULE_DISABLED);
  });
});
