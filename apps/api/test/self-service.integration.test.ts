/**
 * Libre-service du collaborateur (ADR-060) : relier un compte à son dossier lui attribue le rôle
 * « Collaborateur » (périmètre « soi-même ») — il voit et demande ses congés sans autre action ;
 * l'attribution est visible, auditée, révocable ; un retrait manuel est respecté ; délier le
 * compte retire la seule attribution automatique (jamais une attribution manuelle).
 */
import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { E, L, leaveHelpers, request_ } from './leave-helpers.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import { assign, inviteAndActivate, tenantSignIn } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
const { world } = leaveHelpers(() => ({ app, superadmin }));
const IAM = '/api/v1/iam';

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

interface AssignmentDto {
  id: string;
  role: { code: string };
  origin: string;
  active: boolean;
  validTo: string | null;
  scopes: { type: string }[];
}

const assignmentsOf = async (admin: Browser, userId: string) =>
  (await admin.send('get', `${IAM}/users/${userId}/assignments`).expect(200))
    .body as AssignmentDto[];
const current = (list: AssignmentDto[]) => list.filter((a) => a.active);

describe('Libre-service du collaborateur', () => {
  it('relier le compte suffit pour demander ses congés ; attribution visible et auditée', async () => {
    const { t, types, monday, bob } = await world();
    const account = await inviteAndActivate(app, t.browser, t.slug);
    const session = new Browser(app);
    await tenantSignIn(session, account);
    const preview = () =>
      session.send(
        'post',
        `${L}/requests/preview`,
        request_(bob.employmentId, types.JOUR, monday, monday),
      );
    // Sans lien ni rôle : aucun accès
    expect([403, 404]).toContain((await preview()).status);

    await t.browser.send('patch', `${E}/${bob.id}`, { userId: account.userId }).expect(200);
    const granted = current(await assignmentsOf(t.browser, account.userId));
    expect(granted).toHaveLength(1);
    expect(granted[0]).toMatchObject({
      role: { code: 'EMPLOYEE' },
      origin: 'EMPLOYEE_LINK',
      scopes: [{ type: 'SELF' }],
    });
    // Droits effectifs aussitôt (même session) : ses congés, son dossier
    expect((await preview()).status).toBe(200);
    expect((await session.send('get', `${L}/me`).expect(200)).body.employee.id).toBe(bob.id);
    await session.send('get', `${E}/${bob.id}`).expect(200);
    // Le libre-service reste limité à soi-même
    const other = await t.browser.send('get', `${E}?limit=50`).expect(200);
    const someoneElse = (other.body.data as { id: string }[]).find((e) => e.id !== bob.id)!;
    expect((await session.send('get', `${E}/${someoneElse.id}`)).status).toBe(404);

    const audit = await t.browser.send('get', '/api/v1/audit/logs?action=assignment&limit=20');
    const entry = (
      audit.body.data as { action: string; entityId: string; afterData: unknown }[]
    ).find((e) => e.action === 'assignment.created' && e.entityId === account.userId);
    expect(entry?.afterData).toMatchObject({ automatic: true, role: 'EMPLOYEE' });
  });

  it('pas de doublon ; un retrait manuel est respecté ; délier retire l’attribution automatique', async () => {
    const { t, bob, alice } = await world();
    const account = await inviteAndActivate(app, t.browser, t.slug);
    await t.browser.send('patch', `${E}/${bob.id}`, { userId: account.userId }).expect(200);
    // Ré-enregistrer le même lien ne crée rien
    await t.browser.send('patch', `${E}/${bob.id}`, { userId: account.userId }).expect(200);
    const [auto] = current(await assignmentsOf(t.browser, account.userId));
    expect(current(await assignmentsOf(t.browser, account.userId))).toHaveLength(1);

    // L'administrateur retire le libre-service : décision conservée tant que le lien ne change pas
    await t.browser
      .send('delete', `${IAM}/users/${account.userId}/assignments/${auto!.id}`)
      .expect(204);
    await t.browser.send('patch', `${E}/${bob.id}`, { userId: account.userId }).expect(200);
    expect(current(await assignmentsOf(t.browser, account.userId))).toHaveLength(0);

    // Attribution MANUELLE du même rôle à un autre compte : jamais retirée par la déliaison
    const manual = await inviteAndActivate(app, t.browser, t.slug);
    const employeeRole = (
      (await t.browser.send('get', `${IAM}/roles`).expect(200)).body as {
        id: string;
        code: string;
      }[]
    ).find((r) => r.code === 'EMPLOYEE')!;
    await assign(t.browser, manual.userId, employeeRole.id, [{ type: 'SELF' }]);
    await t.browser.send('patch', `${E}/${alice.id}`, { userId: manual.userId }).expect(200);
    // Déjà titulaire : aucune attribution automatique en plus
    expect(current(await assignmentsOf(t.browser, manual.userId))).toEqual([
      expect.objectContaining({ origin: 'MANUAL' }),
    ]);
    await t.browser.send('patch', `${E}/${alice.id}`, { userId: null }).expect(200);
    expect(current(await assignmentsOf(t.browser, manual.userId))).toEqual([
      expect.objectContaining({ origin: 'MANUAL' }),
    ]);

    // Déplacer le lien : l'ancien compte perd l'attribution automatique, le nouveau la reçoit
    const first = await inviteAndActivate(app, t.browser, t.slug);
    const second = await inviteAndActivate(app, t.browser, t.slug);
    await t.browser.send('patch', `${E}/${alice.id}`, { userId: first.userId }).expect(200);
    expect(current(await assignmentsOf(t.browser, first.userId))).toHaveLength(1);
    await t.browser.send('patch', `${E}/${alice.id}`, { userId: second.userId }).expect(200);
    expect(current(await assignmentsOf(t.browser, first.userId))).toHaveLength(0);
    expect(current(await assignmentsOf(t.browser, second.userId))).toEqual([
      expect.objectContaining({ origin: 'EMPLOYEE_LINK' }),
    ]);
  });
});
