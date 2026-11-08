import {
  ErrorCode,
  type InvitationInfo,
  type TenantAuthStep,
  type TenantMe,
  type UserSession,
} from '@ghr/contracts';
import { type Prisma, runInTenantContext, type TenantTransaction } from '@ghr/database';
import { Inject, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { APP_CONFIG, type AppConfig } from '../../../config/app-config.js';
import { recordUserAudit } from '../../../core/audit/tenant-audit.js';
import { RequestContext } from '../../../core/context/request-context.js';
import { PrismaService } from '../../../core/database/prisma.service.js';
import {
  BusinessRuleError,
  DomainError,
  ResourceNotFoundError,
  UnauthenticatedError,
} from '../../../core/errors/domain-error.js';
import { AccessTokenService } from '../../../core/security/access-token.js';
import { SecretBox, sha256 } from '../../../core/security/crypto.js';
import {
  CHALLENGE_MAX_ATTEMPTS,
  CHALLENGE_TTL_MINUTES,
  MFA_ISSUER,
  generateRecoveryCodes,
  newTenantToken,
  tenantOfToken,
} from '../../../core/security/mfa.js';
import {
  hashPassword,
  passwordPolicyViolations,
  verifyAgainstDummy,
  verifyPassword,
} from '../../../core/security/password.js';
import { generateTotpSecret, otpauthUri, verifyTotp } from '../../../core/security/totp.js';
import type { InvitationPurpose } from '../../invitations/index.js';

type Stage = 'MFA_SETUP' | 'MFA_VERIFY';

const DEFAULT_POLICY = {
  passwordMinLength: 12,
  passwordHistoryCount: 5,
  requireMfaForPrivileged: true,
  requireMfaForAll: false,
  lockoutThreshold: 5,
  lockoutDurationMinutes: 15,
  sessionIdleTimeoutMinutes: 30,
  refreshTokenTtlHours: 8,
};
type Policy = typeof DEFAULT_POLICY;

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

export interface TenantAuthOutcome {
  response: TenantAuthStep;
  session?: IssuedSession;
}

const invalidCredentials = () =>
  new UnauthenticatedError(ErrorCode.INVALID_CREDENTIALS, 'Invalid email or password.');
const challengeExpired = () =>
  new UnauthenticatedError(
    ErrorCode.CHALLENGE_EXPIRED,
    'This sign-in step has expired. Please sign in again.',
  );
const sessionExpired = () =>
  new UnauthenticatedError(ErrorCode.SESSION_EXPIRED, 'The session has expired.');
const invalidMfa = () =>
  new UnauthenticatedError(ErrorCode.INVALID_MFA_CODE, 'The verification code is invalid.');
const invitationInvalid = () =>
  new BusinessRuleError(
    ErrorCode.INVITATION_INVALID,
    'This invitation link is invalid or has expired.',
    400,
  );
const tenantSuspended = () =>
  new DomainError(ErrorCode.TENANT_SUSPENDED, 403, 'Access to this workspace is suspended.');

const secretContext = (tenantId: string, userId: string) => `user:${tenantId}:${userId}:totp`;

/**
 * Authentification des utilisateurs clients (docs/07 §3), paramétrée par la politique de
 * sécurité du tenant. Toutes les lectures/écritures se font sous le contexte RLS du tenant.
 */
@Injectable()
export class TenantAuthService {
  constructor(
    private readonly db: PrismaService,
    private readonly tokens: AccessTokenService,
    private readonly box: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private inTenant<T>(
    tenantId: string,
    fn: (tx: TenantTransaction) => Promise<T>,
    userId?: string,
  ): Promise<T> {
    return runInTenantContext(this.db.client, { tenantId, userId: userId ?? null }, fn, {
      timeoutMs: 20_000,
    });
  }

  private async policy(tx: TenantTransaction, tenantId: string): Promise<Policy> {
    const row = await tx.securityPolicy.findUnique({ where: { tenantId } });
    return row ? { ...DEFAULT_POLICY, ...row } : DEFAULT_POLICY;
  }

  private async isPrivileged(tx: TenantTransaction, userId: string): Promise<boolean> {
    const today = new Date(new Date().toISOString().slice(0, 10));
    const count = await tx.userRoleAssignment.count({
      where: {
        userId,
        status: 'ACTIVE',
        validFrom: { lte: today },
        OR: [{ validTo: null }, { validTo: { gt: today } }],
        role: { isActive: true, isPrivileged: true },
      },
    });
    return count > 0;
  }

  /** MFA obligatoire pour ce compte selon la politique du tenant ? */
  private async mfaRequired(
    tx: TenantTransaction,
    policy: Policy,
    userId: string,
  ): Promise<boolean> {
    return (
      policy.requireMfaForAll ||
      (policy.requireMfaForPrivileged && (await this.isPrivileged(tx, userId)))
    );
  }

  private async passwordViolations(
    tx: TenantTransaction,
    policy: Policy,
    p: { password: string; email: string; userId: string; currentHash: string | null },
  ): Promise<string[]> {
    const violations = passwordPolicyViolations({
      password: p.password,
      email: p.email,
      minLength: policy.passwordMinLength,
    });
    const previous = [
      ...(p.currentHash ? [p.currentHash] : []),
      ...(policy.passwordHistoryCount > 0
        ? (
            await tx.passwordHistory.findMany({
              where: { userId: p.userId },
              orderBy: { createdAt: 'desc' },
              take: policy.passwordHistoryCount,
              select: { passwordHash: true },
            })
          ).map((h) => h.passwordHash)
        : []),
    ];
    for (const hash of previous) {
      if (await verifyPassword(hash, p.password)) {
        violations.push('password was used recently');
        break;
      }
    }
    return violations;
  }

  private async setPassword(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    password: string,
  ): Promise<void> {
    const passwordHash = await hashPassword(password);
    await tx.user.update({
      where: { tenantId_id: { tenantId, id: userId } },
      data: { passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    });
    await tx.passwordHistory.create({ data: { tenantId, userId, passwordHash } });
  }

  // -------------------------------------------------------------------------
  // Connexion
  // -------------------------------------------------------------------------
  async login(slug: string, email: string, password: string): Promise<TenantAuthOutcome> {
    const tenant = await this.db.client.tenant.findUnique({
      where: { slug },
      select: { id: true, status: true },
    });
    if (!tenant) {
      await verifyAgainstDummy(password); // aucun indice sur l'existence du tenant
      throw invalidCredentials();
    }

    const result = await this.inTenant(tenant.id, async (tx) => {
      const user = await tx.user.findUnique({
        where: { tenantId_email: { tenantId: tenant.id, email } },
      });
      const now = new Date();
      if (!user || !user.passwordHash) {
        await verifyAgainstDummy(password);
        if (user)
          await recordUserAudit(tx, tenant.id, {
            action: 'auth.login',
            outcome: 'FAILURE',
            actorUserId: user.id,
            after: { reason: 'not_activated' },
          });
        return { error: invalidCredentials() };
      }
      if (user.status !== 'ACTIVE' || (user.lockedUntil && user.lockedUntil > now)) {
        await verifyAgainstDummy(password);
        await recordUserAudit(tx, tenant.id, {
          action: 'auth.login',
          outcome: 'DENIED',
          actorUserId: user.id,
          after: { reason: user.status !== 'ACTIVE' ? 'account_disabled' : 'account_locked' },
        });
        return { error: invalidCredentials() };
      }
      const policy = await this.policy(tx, tenant.id);
      if (!(await verifyPassword(user.passwordHash, password))) {
        const failures = user.failedLoginCount + 1;
        const lock = failures >= policy.lockoutThreshold;
        await tx.user.update({
          where: { tenantId_id: { tenantId: tenant.id, id: user.id } },
          data: {
            failedLoginCount: lock ? 0 : failures,
            lockedUntil: lock
              ? new Date(now.getTime() + policy.lockoutDurationMinutes * 60_000)
              : user.lockedUntil,
          },
        });
        await recordUserAudit(tx, tenant.id, {
          action: lock ? 'auth.account_locked' : 'auth.login',
          outcome: 'FAILURE',
          actorUserId: user.id,
          after: { reason: 'bad_password', failures },
        });
        return { error: invalidCredentials() };
      }
      // Identifiants valides : seulement maintenant, on peut indiquer la suspension du tenant
      if (tenant.status !== 'ACTIVE') {
        await recordUserAudit(tx, tenant.id, {
          action: 'auth.login',
          outcome: 'DENIED',
          actorUserId: user.id,
          after: { reason: 'tenant_suspended' },
        });
        return { error: tenantSuspended() };
      }
      await tx.user.update({
        where: { tenantId_id: { tenantId: tenant.id, id: user.id } },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
      if (user.mfaEnabledAt) return { stage: 'MFA_VERIFY' as Stage, userId: user.id };
      if (await this.mfaRequired(tx, policy, user.id))
        return { stage: 'MFA_SETUP' as Stage, userId: user.id };
      return { stage: undefined, session: user.id };
    });

    if ('error' in result) throw result.error;
    if (result.stage === undefined) return this.issueSession(tenant.id, result.session);
    return {
      response: {
        step: result.stage,
        challengeToken: await this.createChallenge(tenant.id, result.userId, result.stage),
      },
    };
  }

  // -------------------------------------------------------------------------
  // MFA
  // -------------------------------------------------------------------------
  async mfaSetup(challengeToken: string): Promise<{ secret: string; otpauthUri: string }> {
    const { tenantId, user } = await this.loadChallenge(challengeToken, 'MFA_SETUP');
    return this.ensurePendingSecret(tenantId, user.id, user.email);
  }

  /** Secret « en attente » créé une seule fois (écriture conditionnelle), puis renvoyé à l'identique */
  private async ensurePendingSecret(tenantId: string, userId: string, email: string) {
    const context = secretContext(tenantId, userId);
    const secret = await this.inTenant(tenantId, async (tx) => {
      await tx.user.updateMany({
        where: { id: userId, mfaSecretEnc: null, mfaEnabledAt: null },
        data: { mfaSecretEnc: this.box.encrypt(generateTotpSecret(), context) },
      });
      const stored = await tx.user.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id: userId } },
        select: { mfaSecretEnc: true },
      });
      if (!stored.mfaSecretEnc) throw challengeExpired();
      return this.box.decrypt(stored.mfaSecretEnc, context);
    });
    return { secret, otpauthUri: otpauthUri({ issuer: MFA_ISSUER, account: email, secret }) };
  }

  private async activateMfa(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    step: number,
  ): Promise<string[]> {
    const codes = generateRecoveryCodes();
    await tx.user.update({
      where: { tenantId_id: { tenantId, id: userId } },
      data: { mfaEnabledAt: new Date(), mfaEnabled: true, mfaLastUsedStep: BigInt(step) },
    });
    await tx.userRecoveryCode.deleteMany({ where: { userId } });
    await tx.userRecoveryCode.createMany({
      data: codes.map((c) => ({ tenantId, userId, codeHash: new Uint8Array(sha256(c)) })),
    });
    await recordUserAudit(tx, tenantId, { action: 'auth.mfa_enrolled', actorUserId: userId });
    return codes;
  }

  async mfaActivate(challengeToken: string, code: string): Promise<TenantAuthOutcome> {
    const { tenantId, challenge, user } = await this.loadChallenge(challengeToken, 'MFA_SETUP');
    if (!user.mfaSecretEnc) throw challengeExpired();
    const step = verifyTotp(
      this.box.decrypt(user.mfaSecretEnc, secretContext(tenantId, user.id)),
      code,
      { nowMs: Date.now() },
    );
    if (step === null) {
      await this.failChallenge(tenantId, challenge.id, challenge.attempts, user.id);
      throw invalidMfa();
    }
    const recoveryCodes = await this.inTenant(tenantId, async (tx) => {
      const codes = await this.activateMfa(tx, tenantId, user.id, step);
      await tx.userAuthChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      });
      return codes;
    });
    const outcome = await this.issueSession(tenantId, user.id);
    return { ...outcome, response: { ...outcome.response, recoveryCodes } };
  }

  async mfaVerify(
    challengeToken: string,
    code?: string,
    recoveryCode?: string,
  ): Promise<TenantAuthOutcome> {
    const { tenantId, challenge, user } = await this.loadChallenge(challengeToken, 'MFA_VERIFY');
    const ok = await this.inTenant(tenantId, async (tx) => {
      if (code) {
        if (!user.mfaSecretEnc) return false;
        const step = verifyTotp(
          this.box.decrypt(user.mfaSecretEnc, secretContext(tenantId, user.id)),
          code,
          {
            nowMs: Date.now(),
            lastUsedStep: user.mfaLastUsedStep === null ? null : Number(user.mfaLastUsedStep),
          },
        );
        if (step === null) return false;
        const updated = await tx.user.updateMany({
          where: {
            id: user.id,
            OR: [{ mfaLastUsedStep: null }, { mfaLastUsedStep: { lt: BigInt(step) } }],
          },
          data: { mfaLastUsedStep: BigInt(step) },
        });
        return updated.count === 1;
      }
      if (recoveryCode) {
        const used = await tx.userRecoveryCode.updateMany({
          where: { userId: user.id, codeHash: new Uint8Array(sha256(recoveryCode)), usedAt: null },
          data: { usedAt: new Date() },
        });
        if (used.count === 1)
          await recordUserAudit(tx, tenantId, {
            action: 'auth.recovery_code_used',
            actorUserId: user.id,
          });
        return used.count === 1;
      }
      return false;
    });
    if (!ok) {
      await this.failChallenge(tenantId, challenge.id, challenge.attempts, user.id);
      throw invalidMfa();
    }
    await this.inTenant(tenantId, (tx) =>
      tx.userAuthChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      }),
    );
    return this.issueSession(tenantId, user.id);
  }

  // -------------------------------------------------------------------------
  // Sessions
  // -------------------------------------------------------------------------
  async issueSession(tenantId: string, userId: string): Promise<TenantAuthOutcome> {
    const ctx = RequestContext.get();
    const now = new Date();
    const sessionId = uuidv7();
    const refreshToken = newTenantToken(tenantId);
    const expiresAt = await this.inTenant(tenantId, async (tx) => {
      const policy = await this.policy(tx, tenantId);
      const expires = new Date(now.getTime() + policy.refreshTokenTtlHours * 3_600_000);
      await tx.userSession.create({
        data: {
          id: sessionId,
          tenantId,
          userId,
          ip: ctx?.ip ?? null,
          userAgent: ctx?.userAgent ?? null,
          expiresAt: expires,
          lastSeenAt: now,
        },
      });
      await tx.userRefreshToken.create({
        data: {
          tenantId,
          sessionId,
          tokenHash: new Uint8Array(sha256(refreshToken)),
          expiresAt: expires,
        },
      });
      await tx.user.update({
        where: { tenantId_id: { tenantId, id: userId } },
        data: { lastLoginAt: now },
      });
      await recordUserAudit(tx, tenantId, {
        action: 'auth.login',
        actorUserId: userId,
        entityType: 'session',
        entityId: sessionId,
      });
      return expires;
    });
    const session: IssuedSession = {
      sessionId,
      refreshToken,
      expiresAt,
      accessToken: await this.tokens.signTenant({ sub: userId, sid: sessionId, tid: tenantId }),
    };
    return { response: { step: 'DONE', user: await this.me(tenantId, userId) }, session };
  }

  async refresh(refreshToken: string | undefined): Promise<IssuedSession> {
    const tenantId = tenantOfToken(refreshToken);
    if (!refreshToken || !tenantId) throw sessionExpired();
    const now = new Date();
    const result = await this.inTenant(tenantId, async (tx) => {
      const record = await tx.userRefreshToken.findUnique({
        where: { tokenHash: new Uint8Array(sha256(refreshToken)) },
        include: { session: { include: { user: { select: { id: true, status: true } } } } },
      });
      if (!record) return { error: sessionExpired() };
      const { session } = record;
      const policy = await this.policy(tx, tenantId);
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { status: true },
      });
      const revoke = (reason: string) =>
        tx.userSession.update({
          where: { id: session.id },
          data: { revokedAt: now, revokeReason: reason },
        });

      if (record.usedAt) {
        // Jeton déjà utilisé : vol probable → révocation de toute la session
        if (!session.revokedAt) await revoke('refresh_token_reuse');
        await recordUserAudit(tx, tenantId, {
          action: 'auth.refresh_token_reuse',
          outcome: 'DENIED',
          actorUserId: session.user.id,
          entityType: 'session',
          entityId: session.id,
        });
        return { error: sessionExpired() };
      }
      if (
        session.revokedAt ||
        session.expiresAt <= now ||
        record.expiresAt <= now ||
        session.user.status !== 'ACTIVE'
      ) {
        return { error: sessionExpired() };
      }
      if (tenant?.status !== 'ACTIVE') return { error: tenantSuspended() };
      if (
        session.lastSeenAt.getTime() <
        now.getTime() - policy.sessionIdleTimeoutMinutes * 60_000
      ) {
        await revoke('idle_timeout');
        return { error: sessionExpired() };
      }
      const consumed = await tx.userRefreshToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) return { error: sessionExpired() };
      const next = newTenantToken(tenantId);
      await tx.userRefreshToken.create({
        data: {
          tenantId,
          sessionId: session.id,
          tokenHash: new Uint8Array(sha256(next)),
          expiresAt: session.expiresAt,
        },
      });
      await tx.userSession.update({ where: { id: session.id }, data: { lastSeenAt: now } });
      return { next, sessionId: session.id, userId: session.user.id, expiresAt: session.expiresAt };
    });
    if ('error' in result) throw result.error;
    return {
      sessionId: result.sessionId,
      refreshToken: result.next,
      expiresAt: result.expiresAt,
      accessToken: await this.tokens.signTenant({
        sub: result.userId,
        sid: result.sessionId,
        tid: tenantId,
      }),
    };
  }

  async logout(input: {
    accessToken?: string | undefined;
    refreshToken?: string | undefined;
  }): Promise<void> {
    let target: { tenantId: string; sessionId: string } | null = null;
    if (input.accessToken) {
      const claims = await this.tokens.verifyTenant(input.accessToken).catch(() => null);
      if (claims) target = { tenantId: claims.tid, sessionId: claims.sid };
    }
    const tenantId = target?.tenantId ?? tenantOfToken(input.refreshToken);
    if (!tenantId) return;
    await this.inTenant(tenantId, async (tx) => {
      const sessionId =
        target?.sessionId ??
        (input.refreshToken
          ? (
              await tx.userRefreshToken.findUnique({
                where: { tokenHash: new Uint8Array(sha256(input.refreshToken)) },
                select: { sessionId: true },
              })
            )?.sessionId
          : undefined);
      if (!sessionId) return;
      const session = await tx.userSession.findUnique({ where: { id: sessionId } });
      if (!session || session.revokedAt) return;
      await tx.userSession.update({
        where: { id: sessionId },
        data: { revokedAt: new Date(), revokeReason: 'logout' },
      });
      await recordUserAudit(tx, tenantId, {
        action: 'auth.logout',
        actorUserId: session.userId,
        entityType: 'session',
        entityId: sessionId,
      });
    });
  }

  async me(tenantId: string, userId: string): Promise<TenantMe> {
    return this.inTenant(tenantId, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id: userId } },
      });
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { id: true, slug: true, name: true },
      });
      return {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        locale: user.locale,
        mfaEnabled: user.mfaEnabledAt !== null,
        lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
        tenant,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Liens à usage unique : invitation (activation) et réinitialisation du mot de passe
  // -------------------------------------------------------------------------
  /** Lien valide pour cet objet ; un lien d'activation ne sert pas de lien de réinitialisation */
  private async loadLink(tx: TenantTransaction, token: string, purpose: InvitationPurpose) {
    const link = await tx.userInvitation.findUnique({
      where: { tokenHash: new Uint8Array(sha256(token)) },
      include: { user: true },
    });
    const expectedStatus = purpose === 'ACTIVATION' ? 'INVITED' : 'ACTIVE';
    if (
      !link ||
      link.purpose !== purpose ||
      link.acceptedAt ||
      link.revokedAt ||
      link.expiresAt <= new Date() ||
      link.user.status !== expectedStatus ||
      (purpose === 'PASSWORD_RESET' && !link.user.passwordHash)
    ) {
      return null;
    }
    return link;
  }

  private async tenantForLink(slug: string) {
    const tenant = await this.db.client.tenant.findUnique({
      where: { slug },
      select: { id: true, name: true, status: true },
    });
    if (!tenant || tenant.status !== 'ACTIVE') throw invitationInvalid();
    return tenant;
  }

  /** Vérifie un lien sans le consommer (affichage de la page d'activation / réinitialisation) */
  async lookupLink(
    slug: string,
    token: string,
    purpose: InvitationPurpose,
  ): Promise<InvitationInfo> {
    const tenant = await this.tenantForLink(slug);
    return this.inTenant(tenant.id, async (tx) => {
      const link = await this.loadLink(tx, token, purpose);
      if (!link) throw invitationInvalid();
      const policy = await this.policy(tx, tenant.id);
      return {
        tenantName: tenant.name,
        email: link.user.email,
        displayName: link.user.displayName,
        expiresAt: link.expiresAt.toISOString(),
        passwordMinLength: policy.passwordMinLength,
      };
    });
  }

  /**
   * Consomme le lien et fixe le mot de passe (politique et historique du tenant).
   * Activation : le compte devient actif. Réinitialisation : toutes les sessions sont fermées
   * et le verrouillage levé. Dans les deux cas, la connexion suit, avec MFA si exigée.
   */
  async consumeLink(
    slug: string,
    token: string,
    password: string,
    purpose: InvitationPurpose,
  ): Promise<{ email: string }> {
    const tenant = await this.tenantForLink(slug);
    return this.inTenant(tenant.id, async (tx) => {
      const link = await this.loadLink(tx, token, purpose);
      if (!link) throw invitationInvalid();
      const policy = await this.policy(tx, tenant.id);
      const violations = await this.passwordViolations(tx, policy, {
        password,
        email: link.user.email,
        userId: link.userId,
        currentHash: purpose === 'PASSWORD_RESET' ? link.user.passwordHash : null,
      });
      if (violations.length)
        throw new BusinessRuleError(
          ErrorCode.PASSWORD_POLICY_VIOLATION,
          violations.join('; '),
          400,
        );
      // Consommation conditionnelle : un lien ne sert qu'une fois, même en cas de course
      const consumed = await tx.userInvitation.updateMany({
        where: { id: link.id, acceptedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (consumed.count !== 1) throw invitationInvalid();
      await this.setPassword(tx, tenant.id, link.userId, password);
      if (purpose === 'ACTIVATION') {
        await tx.user.update({
          where: { tenantId_id: { tenantId: tenant.id, id: link.userId } },
          data: { status: 'ACTIVE' },
        });
      } else {
        await tx.userSession.updateMany({
          where: { userId: link.userId, revokedAt: null },
          data: { revokedAt: new Date(), revokeReason: 'password_reset' },
        });
      }
      await recordUserAudit(tx, tenant.id, {
        action: purpose === 'ACTIVATION' ? 'user.activated' : 'auth.password_reset',
        actorUserId: link.userId,
        entityType: 'user',
        entityId: link.userId,
      });
      return { email: link.user.email };
    });
  }
  // -------------------------------------------------------------------------
  // Compte de l'utilisateur connecté
  // -------------------------------------------------------------------------
  private current() {
    const ctx = RequestContext.get();
    if (!ctx?.tenantId || !ctx.userId || !ctx.sessionId) throw new UnauthenticatedError();
    return { tenantId: ctx.tenantId, userId: ctx.userId, sessionId: ctx.sessionId };
  }

  /**
   * Ré-authentification avant une action critique (ADR-047) : mot de passe, et code TOTP si
   * la double authentification est activée. Les échecs comptent pour le verrouillage (la
   * politique du tenant s'applique) ; un compte verrouillé ne peut pas se ré-authentifier.
   */
  async reauthenticate(password: string, code?: string): Promise<void> {
    const { tenantId, userId, sessionId } = this.current();
    const failure = await this.inTenant(
      tenantId,
      async (tx) => {
        const user = await tx.user.findUniqueOrThrow({
          where: { tenantId_id: { tenantId, id: userId } },
        });
        const now = new Date();
        const policy = await this.policy(tx, tenantId);
        const fail = async (reason: string, error: DomainError) => {
          const failures = user.failedLoginCount + 1;
          const lock = failures >= policy.lockoutThreshold;
          await tx.user.update({
            where: { tenantId_id: { tenantId, id: userId } },
            data: {
              failedLoginCount: lock ? 0 : failures,
              lockedUntil: lock
                ? new Date(now.getTime() + policy.lockoutDurationMinutes * 60_000)
                : user.lockedUntil,
            },
          });
          if (lock) {
            // Verrouillage : toutes les sessions du compte sont fermées
            await tx.userSession.updateMany({
              where: { userId, revokedAt: null },
              data: { revokedAt: now, revokeReason: 'account_locked' },
            });
          }
          await recordUserAudit(tx, tenantId, {
            action: lock ? 'auth.account_locked' : 'auth.reauth',
            outcome: 'FAILURE',
            after: { reason, failures },
          });
          return error;
        };
        if (user.lockedUntil && user.lockedUntil > now) return invalidCredentials();
        if (!user.passwordHash || !(await verifyPassword(user.passwordHash, password))) {
          return fail('bad_password', invalidCredentials());
        }
        if (user.mfaEnabledAt) {
          const step =
            code && user.mfaSecretEnc
              ? verifyTotp(
                  this.box.decrypt(user.mfaSecretEnc, secretContext(tenantId, userId)),
                  code,
                  {
                    nowMs: now.getTime(),
                    lastUsedStep:
                      user.mfaLastUsedStep === null ? null : Number(user.mfaLastUsedStep),
                  },
                )
              : null;
          if (step === null) return fail('bad_mfa_code', invalidMfa());
          await tx.user.update({
            where: { tenantId_id: { tenantId, id: userId } },
            data: { mfaLastUsedStep: BigInt(step) },
          });
        }
        await tx.user.update({
          where: { tenantId_id: { tenantId, id: userId } },
          data: { failedLoginCount: 0 },
        });
        await tx.userSession.update({ where: { id: sessionId }, data: { reauthenticatedAt: now } });
        await recordUserAudit(tx, tenantId, { action: 'auth.reauth' });
        return null;
      },
      userId,
    );
    if (failure) throw failure;
  }

  async changeOwnPassword(currentPassword: string, newPassword: string): Promise<void> {
    const { tenantId, userId, sessionId } = this.current();
    await this.inTenant(
      tenantId,
      async (tx) => {
        const user = await tx.user.findUniqueOrThrow({
          where: { tenantId_id: { tenantId, id: userId } },
        });
        if (!user.passwordHash || !(await verifyPassword(user.passwordHash, currentPassword))) {
          await recordUserAudit(tx, tenantId, {
            action: 'auth.password_change',
            outcome: 'FAILURE',
            after: { reason: 'bad_current_password' },
          });
          throw invalidCredentials();
        }
        const policy = await this.policy(tx, tenantId);
        const violations = await this.passwordViolations(tx, policy, {
          password: newPassword,
          email: user.email,
          userId,
          currentHash: user.passwordHash,
        });
        if (violations.length)
          throw new BusinessRuleError(
            ErrorCode.PASSWORD_POLICY_VIOLATION,
            violations.join('; '),
            400,
          );
        await this.setPassword(tx, tenantId, userId, newPassword);
        // Les AUTRES sessions sont révoquées (la session courante reste ouverte)
        await tx.userSession.updateMany({
          where: { userId, revokedAt: null, id: { not: sessionId } },
          data: { revokedAt: new Date(), revokeReason: 'password_changed' },
        });
        await recordUserAudit(tx, tenantId, { action: 'auth.password_changed' });
      },
      userId,
    );
  }

  async mySessions(): Promise<UserSession[]> {
    const { tenantId, userId, sessionId } = this.current();
    const rows = await this.inTenant(tenantId, (tx) =>
      tx.userSession.findMany({
        where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { lastSeenAt: 'desc' },
      }),
    );
    return rows.map((s) => ({
      id: s.id,
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      ip: s.ip,
      userAgent: s.userAgent,
      current: s.id === sessionId,
    }));
  }

  /** Révoque une de mes sessions, ou toutes les autres (`target` = 'others') */
  async revokeMySession(target: string | 'others'): Promise<void> {
    const { tenantId, userId, sessionId } = this.current();
    await this.inTenant(
      tenantId,
      async (tx) => {
        const where: Prisma.UserSessionWhereInput =
          target === 'others'
            ? { userId, revokedAt: null, id: { not: sessionId } }
            : { userId, revokedAt: null, id: target };
        const { count } = await tx.userSession.updateMany({
          where,
          data: { revokedAt: new Date(), revokeReason: 'user_revoked' },
        });
        if (target !== 'others' && count === 0) throw new ResourceNotFoundError();
        await recordUserAudit(tx, tenantId, {
          action: 'auth.sessions_revoked',
          after: { target, count },
        });
      },
      userId,
    );
  }

  async selfMfaSetup(): Promise<{ secret: string; otpauthUri: string }> {
    const { tenantId, userId } = this.current();
    const user = await this.inTenant(tenantId, (tx) =>
      tx.user.findUniqueOrThrow({ where: { tenantId_id: { tenantId, id: userId } } }),
    );
    if (user.mfaEnabledAt)
      throw new BusinessRuleError(
        ErrorCode.INVALID_STATE_TRANSITION,
        'Two-factor authentication is already enabled.',
      );
    return this.ensurePendingSecret(tenantId, userId, user.email);
  }

  async selfMfaActivate(code: string): Promise<{ recoveryCodes: string[] }> {
    const { tenantId, userId } = this.current();
    return this.inTenant(
      tenantId,
      async (tx) => {
        const user = await tx.user.findUniqueOrThrow({
          where: { tenantId_id: { tenantId, id: userId } },
        });
        if (user.mfaEnabledAt || !user.mfaSecretEnc)
          throw new BusinessRuleError(ErrorCode.INVALID_STATE_TRANSITION, 'Start the setup first.');
        const step = verifyTotp(
          this.box.decrypt(user.mfaSecretEnc, secretContext(tenantId, userId)),
          code,
          { nowMs: Date.now() },
        );
        if (step === null) throw invalidMfa();
        return { recoveryCodes: await this.activateMfa(tx, tenantId, userId, step) };
      },
      userId,
    );
  }

  // -------------------------------------------------------------------------
  // Défis de connexion
  // -------------------------------------------------------------------------
  private async createChallenge(tenantId: string, userId: string, stage: Stage): Promise<string> {
    const token = newTenantToken(tenantId);
    await this.inTenant(tenantId, (tx) =>
      tx.userAuthChallenge.create({
        data: {
          tenantId,
          userId,
          stage,
          tokenHash: new Uint8Array(sha256(token)),
          expiresAt: new Date(Date.now() + CHALLENGE_TTL_MINUTES * 60_000),
        },
      }),
    );
    return token;
  }

  private async loadChallenge(token: string, stage: Stage) {
    const tenantId = tenantOfToken(token);
    if (!tenantId) throw challengeExpired();
    const challenge = await this.inTenant(tenantId, (tx) =>
      tx.userAuthChallenge.findUnique({
        where: { tokenHash: new Uint8Array(sha256(token)) },
        include: { user: true },
      }),
    );
    if (
      !challenge ||
      challenge.stage !== stage ||
      challenge.consumedAt ||
      challenge.expiresAt <= new Date() ||
      challenge.attempts >= CHALLENGE_MAX_ATTEMPTS ||
      challenge.user.status !== 'ACTIVE'
    ) {
      throw challengeExpired();
    }
    return { tenantId, challenge, user: challenge.user };
  }

  private async failChallenge(
    tenantId: string,
    challengeId: string,
    attempts: number,
    userId: string,
  ): Promise<void> {
    const next = attempts + 1;
    await this.inTenant(tenantId, async (tx) => {
      await tx.userAuthChallenge.update({
        where: { id: challengeId },
        data: {
          attempts: next,
          ...(next >= CHALLENGE_MAX_ATTEMPTS ? { consumedAt: new Date() } : {}),
        },
      });
      await recordUserAudit(tx, tenantId, {
        action: 'auth.mfa_failed',
        outcome: 'FAILURE',
        actorUserId: userId,
        after: { attempts: next },
      });
    });
  }
}
