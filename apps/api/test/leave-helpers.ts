/**
 * Outils des tests d'intégration des congés (ADR-057 / ADR-059) : société MA01, horaire et
 * calendrier par défaut, types CP / MAL / JOUR, Alice (manager) → Bob, comptes et circuits.
 */
import type { NestExpressApplication } from '@nestjs/platform-express';
import type request from 'supertest';
import { expect } from 'vitest';
import type { Browser } from './platform-helpers.js';
import { Browser as SessionBrowser } from './platform-helpers.js';
import {
  addDays,
  assign,
  createRole,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
} from './tenant-helpers.js';

export const O = '/api/v1/organization';
export const E = '/api/v1/employees';
export const L = '/api/v1/leave';
export const S = '/api/v1/leave/settings';
export const W = '/api/v1/workflow';
export const fr = (v: string) => ({ fr: v });

/** Lundi d'une semaine future (au moins 7 jours plus tard), même année si possible */
export function futureMonday(weeksAhead = 2): string {
  const d = new Date(`${addDays(7 * weeksAhead)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  // Les scénarios s'étendent sur ~4 semaines : en fin d'année, semaine de test reportée en
  // janvier (une demande à cheval sur deux années de congés est refusée : REQUEST_CROSSES_PERIOD)
  const year = d.getUTCFullYear();
  if (new Date(d.getTime() + 28 * 86_400_000).getUTCFullYear() !== year) {
    d.setUTCFullYear(year + 1, 0, 8);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  }
  return d.toISOString().slice(0, 10);
}
export const plus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const rule = (res: request.Response) => {
  expect(res.status, res.text).toBe(422);
  return (JSON.parse(res.text) as { errors?: { code: string }[] }).errors?.[0]?.code;
};

export const request_ = (
  employmentId: string,
  leaveTypeId: string,
  startDate: string,
  endDate: string,
  extra: object = {},
) => ({
  employmentId,
  leaveTypeId,
  startDate,
  endDate,
  ...extra,
});

export type Tenant = Awaited<ReturnType<typeof tenantWithAdmin>>;

/** Outils liés à l'application de test (créée dans le beforeAll de chaque fichier) */
export function leaveHelpers(ctx: () => { app: NestExpressApplication; superadmin: Browser }) {
  async function user(t: Tenant, permissions: string[], scopes: object[], linkTo?: string) {
    const account = await inviteAndActivate(ctx().app, t.browser, t.slug);
    if (linkTo)
      await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
    if (permissions.length) {
      const role = await createRole(t.browser, permissions);
      await assign(t.browser, account.userId, role.id, scopes);
    }
    const session = new SessionBrowser(ctx().app);
    await tenantSignIn(session, account);
    return { session, userId: account.userId };
  }

  /**
   * Société MA01 (Maroc), horaire par défaut lundi → vendredi, calendrier marocain avec un jour
   * férié le mercredi de la semaine de test ; Alice (manager) → Bob ; types CP (décompté), MAL
   * (maladie, jours calendaires), JOUR (journées entières seulement)
   */
  async function world() {
    const t = await tenantWithAdmin(ctx().app, ctx().superadmin);
    const monday = futureMonday();
    const company = (
      await t.browser
        .send('post', `${O}/companies`, {
          code: 'MA01',
          legalName: 'MA01 SA',
          countryCode: 'MA',
          currencyCode: 'MAD',
          timezone: 'UTC',
          validFrom: addDays(-800),
        })
        .expect(201)
    ).body.id as string;
    await t.browser
      .send('post', `${S}/schedules`, {
        code: 'STD',
        labels: fr('Standard'),
        days: [1, 1, 1, 1, 1, 0, 0],
        isDefault: true,
      })
      .expect(201);
    const calendar = (
      await t.browser
        .send('post', `${S}/calendars`, {
          code: 'MA',
          labels: fr('Maroc'),
          countryCode: 'MA',
          isDefault: true,
        })
        .expect(201)
    ).body.id as string;
    await t.browser
      .send('post', `${S}/calendars/${calendar}/holidays`, {
        date: plus(monday, 2),
        labels: fr('Fête'),
      })
      .expect(201);
    const type = async (body: object) =>
      (await t.browser.send('post', `${S}/types`, body).expect(201)).body.id as string;
    const types = {
      CP: await type({
        code: 'CP',
        labels: fr('Congés payés'),
        category: 'ANNUAL',
        tracksBalance: true,
      }),
      MAL: await type({
        code: 'MAL',
        labels: fr('Maladie'),
        category: 'SICK',
        countMethod: 'CALENDAR_DAYS',
      }),
      JOUR: await type({
        code: 'JOUR',
        labels: fr('Jour entier'),
        category: 'EXCEPTIONAL',
        allowHalfDays: false,
      }),
    };
    const hire = async (firstName: string, extra: object = {}) => {
      const res = await t.browser
        .send('post', E, {
          firstName,
          lastName: 'Test',
          companyId: company,
          hireDate: addDays(-400),
          ...extra,
        })
        .expect(201);
      return { id: res.body.id as string, employmentId: res.body.employments[0].id as string };
    };
    const alice = await hire('Alice');
    const bob = await hire('Bob', { assignment: { managerEmploymentId: alice.employmentId } });
    return { t, company, calendar, monday, types, alice, bob, hire };
  }

  async function leaveWorkflow(t: Tenant, subjectType = 'LEAVE_REQUEST', code = 'CONGES') {
    const created = await t.browser
      .send('post', `${W}/definitions`, {
        code,
        labels: fr(code),
        subjectType,
      })
      .expect(201);
    const id = created.body.id as string;
    await t.browser
      .send('put', `${W}/definitions/${id}/draft`, {
        graph: {
          nodes: [
            { key: 'start', type: 'start', labels: fr('Début') },
            {
              key: 'manager',
              type: 'approval',
              labels: fr('Manager'),
              approvers: [{ type: 'SUBJECT_MANAGER', level: 1 }],
              mode: 'ANY',
            },
            { key: 'ok', type: 'end', result: 'APPROVED', labels: fr('OK') },
            { key: 'ko', type: 'end', result: 'REJECTED', labels: fr('KO') },
          ],
          transitions: [
            { from: 'start', to: 'manager' },
            { from: 'manager', to: 'ok', outcome: 'APPROVED' },
            { from: 'manager', to: 'ko', outcome: 'REJECTED' },
          ],
        },
      })
      .expect(200);
    await t.browser.send('post', `${W}/definitions/${id}/publish`).expect(200);
    await t.browser.send('patch', `${W}/definitions/${id}`, { isActive: true }).expect(200);
  }

  return { user, world, leaveWorkflow };
}
