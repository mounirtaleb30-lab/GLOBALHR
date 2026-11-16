import type { InvitationIssued, ProvisionResult } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Authenticator, Browser, STRONG_PASSWORD, unique } from './platform-helpers.js';

const P = '/api/v1/platform';

export interface TenantFixture {
  tenantId: string;
  slug: string;
  admin: TenantAccount;
}

export interface TenantAccount {
  slug: string;
  email: string;
  password: string;
  userId?: string;
  authenticator?: Authenticator;
  recoveryCodes?: string[];
}

export const today = () => new Date().toISOString().slice(0, 10);
export const addDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

export function parseInvitation(url: string): { tenant: string; token: string } {
  const fragment = new URLSearchParams(new URL(url).hash.slice(1));
  return { tenant: fragment.get('tenant')!, token: fragment.get('token')! };
}

/** Provisionne un tenant via l'API SuperAdmin (même chemin que la production) */
export async function provisionTenant(
  superadmin: Browser,
  options: { maxUsers?: number; modules?: string[] } = {},
): Promise<{ result: ProvisionResult; slug: string; adminEmail: string }> {
  const name = unique('Client');
  const client = await superadmin
    .send('post', `${P}/clients`, { name, legalName: `${name} SA`, countryCode: 'MA' })
    .expect(201);
  const slug = unique('t').toLowerCase();
  const adminEmail = `admin@${slug}.test`;
  const res = await superadmin
    .send('post', `${P}/tenants`, {
      clientId: client.body.id,
      slug,
      name: `Tenant ${slug}`,
      environment: 'PRODUCTION',
      modules: options.modules ?? ['leave'],
      license: {
        plan: 'ENTERPRISE',
        startsOn: today(),
        endsOn: `${new Date().getUTCFullYear() + 1}-12-31`,
        maxEmployees: 500,
        maxUsers: options.maxUsers ?? 20,
      },
      admin: { email: adminEmail, displayName: 'Admin Client' },
    })
    .expect(201);
  return { result: res.body as ProvisionResult, slug, adminEmail };
}

/**
 * Boîte aux lettres de test : quand le lien part par e-mail (ADR-066), il n'est plus renvoyé à
 * l'administrateur ; la suite qui active l'envoi fournit de quoi le lire dans l'e-mail.
 */
type Mailbox = (invitation: InvitationIssued) => Promise<string>;
let mailbox: Mailbox | null = null;
export function useMailbox(m: Mailbox | null): void {
  mailbox = m;
}

/** Active un compte invité (choix du mot de passe) */
export async function acceptInvitation(
  app: NestExpressApplication,
  invitation: InvitationIssued,
  password = STRONG_PASSWORD,
): Promise<TenantAccount> {
  const url = invitation.invitationUrl ?? (mailbox ? await mailbox(invitation) : null);
  if (!url) throw new Error('No invitation link: e-mail delivery is on but no test mailbox is set');
  const { tenant, token } = parseInvitation(url);
  await new Browser(app)
    .send('post', '/api/v1/auth/invitations/accept', { tenant, token, password })
    .expect(200);
  return { slug: tenant, email: invitation.email, password, userId: invitation.userId };
}

/**
 * Connexion d'un utilisateur client ; gère l'enrôlement MFA (exigé pour les rôles
 * privilégiés) et la vérification. Le navigateur sort connecté ; le compte est complété.
 */
export async function tenantSignIn(
  browser: Browser,
  account: TenantAccount,
): Promise<TenantAccount> {
  const login = await browser
    .send('post', '/api/v1/auth/login', {
      tenant: account.slug,
      email: account.email,
      password: account.password,
    })
    .expect(200);
  if (login.body.step === 'DONE') return account;
  if (login.body.step === 'MFA_SETUP') {
    const setup = await browser
      .send('post', '/api/v1/auth/mfa/setup', { challengeToken: login.body.challengeToken })
      .expect(200);
    const authenticator = new Authenticator(setup.body.secret);
    const activate = await browser
      .send('post', '/api/v1/auth/mfa/activate', {
        challengeToken: login.body.challengeToken,
        code: authenticator.next(),
      })
      .expect(200);
    return { ...account, authenticator, recoveryCodes: activate.body.recoveryCodes };
  }
  await browser
    .send('post', '/api/v1/auth/mfa/verify', {
      challengeToken: login.body.challengeToken,
      code: account.authenticator!.next(),
    })
    .expect(200);
  return account;
}

/** Tenant provisionné, administrateur activé et connecté (MFA enrôlée) */
export async function tenantWithAdmin(
  app: NestExpressApplication,
  superadmin: Browser,
  options: { maxUsers?: number; modules?: string[] } = {},
): Promise<TenantFixture & { browser: Browser }> {
  const { result, slug } = await provisionTenant(superadmin, options);
  const browser = new Browser(app);
  const admin = await tenantSignIn(browser, await acceptInvitation(app, result.invitation));
  return { tenantId: result.tenant.id, slug, admin, browser };
}

/** Invite un utilisateur via l'administration client, puis l'active */
export async function inviteAndActivate(
  app: NestExpressApplication,
  admin: Browser,
  slug: string,
  displayName = 'Utilisateur Test',
): Promise<TenantAccount & { userId: string }> {
  const email = `${unique('user')}@${slug}.test`;
  const invited = await admin.send('post', '/api/v1/iam/users', { email, displayName }).expect(201);
  const account = await acceptInvitation(app, invited.body as InvitationIssued);
  return { ...account, userId: invited.body.userId };
}

/** Rôle personnalisé non privilégié (pas de MFA exigée) */
export async function createRole(
  admin: Browser,
  permissions: string[],
  code = unique('ROLE').toUpperCase().replace(/-/g, '_'),
) {
  const res = await admin
    .send('post', '/api/v1/iam/roles', { code, labels: { fr: code }, permissions })
    .expect(201);
  return res.body as { id: string; code: string };
}

export async function assign(
  admin: Browser,
  userId: string,
  roleId: string,
  scopes: object[] = [{ type: 'TENANT' }],
) {
  const res = await admin
    .send('post', `/api/v1/iam/users/${userId}/assignments`, { roleId, validFrom: today(), scopes })
    .expect(201);
  return res.body as { id: string };
}
