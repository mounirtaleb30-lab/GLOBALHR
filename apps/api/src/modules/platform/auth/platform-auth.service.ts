import { randomInt } from 'node:crypto';
import {
  ErrorCode,
  type AuthStepResponse,
  type MfaSetupResponse,
  type PlatformMe,
} from '@ghr/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { APP_CONFIG, type AppConfig } from '../../../config/app-config.js';
import { RequestContext } from '../../../core/context/request-context.js';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import { BusinessRuleError, UnauthenticatedError } from '../../../core/errors/domain-error.js';
import { AccessTokenService } from '../../../core/security/access-token.js';
import { SecretBox, randomToken, sha256 } from '../../../core/security/crypto.js';
import {
  hashPassword,
  passwordPolicyViolations,
  verifyAgainstDummy,
  verifyPassword,
} from '../../../core/security/password.js';
import { generateTotpSecret, otpauthUri, verifyTotp } from '../../../core/security/totp.js';
import { PlatformAuditService } from '../shared/platform-audit.service.js';

/** Paramètres de sécurité des comptes plateforme (plus stricts que les défauts tenant) */
export const PLATFORM_LOCKOUT_THRESHOLD = 5;
export const PLATFORM_LOCKOUT_MINUTES = 15;
export const PLATFORM_PASSWORD_MIN_LENGTH = 14;
export const CHALLENGE_TTL_MINUTES = 5;
export const CHALLENGE_MAX_ATTEMPTS = 5;
export const RECOVERY_CODE_COUNT = 10;
const MFA_ISSUER = 'GLOBAL HR PLATFORM';
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

type Stage = 'MFA_SETUP' | 'MFA_VERIFY' | 'PASSWORD_CHANGE';

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

export interface AuthOutcome {
  response: AuthStepResponse;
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

function generateRecoveryCode(): string {
  const pick = () =>
    Array.from({ length: 5 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join(
      '',
    );
  return `${pick()}-${pick()}`;
}

@Injectable()
export class PlatformAuthService {
  constructor(
    private readonly db: PlatformPrismaService,
    private readonly tokens: AccessTokenService,
    private readonly box: SecretBox,
    private readonly audit: PlatformAuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private get prisma() {
    return this.db.client;
  }

  // -------------------------------------------------------------------------
  // Étape 1 : identifiants
  // -------------------------------------------------------------------------
  async login(email: string, password: string): Promise<AuthStepResponse> {
    const user = await this.prisma.platformUser.findUnique({ where: { email } });
    const now = new Date();

    if (!user) {
      await verifyAgainstDummy(password);
      await this.audit.record({
        action: 'platform.auth.login',
        outcome: 'FAILURE',
        actor: { email },
        after: { reason: 'unknown_account' },
      });
      throw invalidCredentials();
    }
    const actor = { userId: user.id, email: user.email };

    if (user.status !== 'ACTIVE' || (user.lockedUntil && user.lockedUntil > now)) {
      await verifyAgainstDummy(password);
      await this.audit.record({
        action: 'platform.auth.login',
        outcome: 'DENIED',
        actor,
        after: { reason: user.status !== 'ACTIVE' ? 'account_disabled' : 'account_locked' },
      });
      throw invalidCredentials(); // message identique : aucune information sur l'état du compte
    }

    if (!(await verifyPassword(user.passwordHash, password))) {
      const failures = user.failedLoginCount + 1;
      const lock = failures >= PLATFORM_LOCKOUT_THRESHOLD;
      await this.prisma.platformUser.update({
        where: { id: user.id },
        data: {
          failedLoginCount: lock ? 0 : failures,
          lockedUntil: lock
            ? new Date(now.getTime() + PLATFORM_LOCKOUT_MINUTES * 60_000)
            : user.lockedUntil,
        },
      });
      await this.audit.record({
        action: lock ? 'platform.auth.account_locked' : 'platform.auth.login',
        outcome: 'FAILURE',
        actor,
        after: { reason: 'bad_password', failures },
      });
      throw invalidCredentials();
    }

    await this.prisma.platformUser.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null },
    });
    const stage: Stage = user.mfaEnabledAt ? 'MFA_VERIFY' : 'MFA_SETUP';
    return { step: stage, challengeToken: await this.createChallenge(user.id, stage) };
  }

  /**
   * Ré-authentification avant une action critique (ADR-047) : mot de passe ET code TOTP
   * (la MFA est obligatoire pour l'éditeur). Les échecs comptent pour le verrouillage ; un
   * verrouillage ferme toutes les sessions du compte.
   */
  async reauthenticate(password: string, code: string | undefined): Promise<void> {
    const actorCtx = RequestContext.get()?.platform;
    if (!actorCtx) throw new UnauthenticatedError();
    const user = await this.prisma.platformUser.findUniqueOrThrow({
      where: { id: actorCtx.userId },
    });
    const now = new Date();
    const actor = { userId: user.id, email: user.email };

    if (user.lockedUntil && user.lockedUntil > now) throw invalidCredentials();
    const passwordOk = await verifyPassword(user.passwordHash, password);
    const step =
      passwordOk && code && user.mfaSecretEnc
        ? verifyTotp(this.box.decrypt(user.mfaSecretEnc, `platform-user:${user.id}:totp`), code, {
            nowMs: now.getTime(),
            lastUsedStep: user.mfaLastUsedStep === null ? null : Number(user.mfaLastUsedStep),
          })
        : null;
    if (!passwordOk || step === null) {
      const failures = user.failedLoginCount + 1;
      const lock = failures >= PLATFORM_LOCKOUT_THRESHOLD;
      await this.prisma.$transaction(async (tx) => {
        await tx.platformUser.update({
          where: { id: user.id },
          data: {
            failedLoginCount: lock ? 0 : failures,
            lockedUntil: lock
              ? new Date(now.getTime() + PLATFORM_LOCKOUT_MINUTES * 60_000)
              : user.lockedUntil,
          },
        });
        if (lock) {
          await tx.platformSession.updateMany({
            where: { userId: user.id, revokedAt: null },
            data: { revokedAt: now, revokeReason: 'account_locked' },
          });
        }
        await this.audit.record(
          {
            action: lock ? 'platform.auth.account_locked' : 'platform.auth.reauth',
            outcome: 'FAILURE',
            actor,
            after: { reason: passwordOk ? 'bad_mfa_code' : 'bad_password', failures },
          },
          tx,
        );
      });
      if (!passwordOk) throw invalidCredentials();
      throw new UnauthenticatedError(
        ErrorCode.INVALID_MFA_CODE,
        'The verification code is invalid.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.platformUser.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, mfaLastUsedStep: BigInt(step) },
      });
      await tx.platformSession.update({
        where: { id: actorCtx.sessionId },
        data: { reauthenticatedAt: now },
      });
      await this.audit.record({ action: 'platform.auth.reauth', outcome: 'SUCCESS', actor }, tx);
    });
  }

  // -------------------------------------------------------------------------
  // Étape 2 : MFA (enrôlement obligatoire, puis vérification)
  // -------------------------------------------------------------------------
  async mfaSetup(challengeToken: string): Promise<MfaSetupResponse> {
    const { user } = await this.loadChallenge(challengeToken, 'MFA_SETUP');
    const context = `platform-user:${user.id}:totp`;
    // Secret « en attente » (MFA active seulement après vérification d'un premier code).
    // Il est créé UNE SEULE FOIS puis toujours renvoyé à l'identique : des appels répétés ou
    // concurrents (double exécution des effets React, nouvelle tentative de connexion)
    // ne doivent jamais remplacer le secret que l'utilisateur a déjà scanné.
    // Écriture conditionnelle : en cas de course, la première écriture l'emporte.
    await this.prisma.platformUser.updateMany({
      where: { id: user.id, mfaSecretEnc: null, mfaEnabledAt: null },
      data: { mfaSecretEnc: this.box.encrypt(generateTotpSecret(), context) },
    });
    const stored = await this.prisma.platformUser.findUniqueOrThrow({
      where: { id: user.id },
      select: { mfaSecretEnc: true },
    });
    if (!stored.mfaSecretEnc) throw challengeExpired();
    const secret = this.box.decrypt(stored.mfaSecretEnc, context);
    return { secret, otpauthUri: otpauthUri({ issuer: MFA_ISSUER, account: user.email, secret }) };
  }

  async mfaActivate(challengeToken: string, code: string): Promise<AuthOutcome> {
    const { challenge, user } = await this.loadChallenge(challengeToken, 'MFA_SETUP');
    if (!user.mfaSecretEnc) throw challengeExpired();
    const secret = this.box.decrypt(user.mfaSecretEnc, `platform-user:${user.id}:totp`);
    const step = verifyTotp(secret, code, { nowMs: Date.now() });
    if (step === null) {
      await this.failChallengeAttempt(challenge.id, challenge.attempts, user);
      throw new UnauthenticatedError(
        ErrorCode.INVALID_MFA_CODE,
        'The verification code is invalid.',
      );
    }

    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    await this.prisma.$transaction(async (tx) => {
      await tx.platformUser.update({
        where: { id: user.id },
        data: { mfaEnabledAt: new Date(), mfaLastUsedStep: BigInt(step) },
      });
      await tx.platformRecoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.platformRecoveryCode.createMany({
        data: recoveryCodes.map((c) => ({ userId: user.id, codeHash: new Uint8Array(sha256(c)) })),
      });
      await tx.platformAuthChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'platform.auth.mfa_enrolled',
          outcome: 'SUCCESS',
          actor: { userId: user.id, email: user.email },
        },
        tx,
      );
    });

    const outcome = await this.afterSecondFactor(user.id);
    return { ...outcome, response: { ...outcome.response, recoveryCodes } };
  }

  async mfaVerify(
    challengeToken: string,
    code?: string,
    recoveryCode?: string,
  ): Promise<AuthOutcome> {
    const { challenge, user } = await this.loadChallenge(challengeToken, 'MFA_VERIFY');
    const actor = { userId: user.id, email: user.email };

    if (code) {
      if (!user.mfaSecretEnc) throw challengeExpired();
      const secret = this.box.decrypt(user.mfaSecretEnc, `platform-user:${user.id}:totp`);
      const step = verifyTotp(secret, code, {
        nowMs: Date.now(),
        lastUsedStep: user.mfaLastUsedStep === null ? null : Number(user.mfaLastUsedStep),
      });
      if (step === null) {
        await this.failChallengeAttempt(challenge.id, challenge.attempts, user);
        throw new UnauthenticatedError(
          ErrorCode.INVALID_MFA_CODE,
          'The verification code is invalid.',
        );
      }
      // Mise à jour conditionnelle : deux requêtes simultanées ne peuvent pas consommer le même pas
      const updated = await this.prisma.platformUser.updateMany({
        where: {
          id: user.id,
          OR: [{ mfaLastUsedStep: null }, { mfaLastUsedStep: { lt: BigInt(step) } }],
        },
        data: { mfaLastUsedStep: BigInt(step) },
      });
      if (updated.count !== 1)
        throw new UnauthenticatedError(
          ErrorCode.INVALID_MFA_CODE,
          'The verification code is invalid.',
        );
    } else if (recoveryCode) {
      const used = await this.prisma.platformRecoveryCode.updateMany({
        where: { userId: user.id, codeHash: new Uint8Array(sha256(recoveryCode)), usedAt: null },
        data: { usedAt: new Date() },
      });
      if (used.count !== 1) {
        await this.failChallengeAttempt(challenge.id, challenge.attempts, user);
        throw new UnauthenticatedError(ErrorCode.INVALID_MFA_CODE, 'The recovery code is invalid.');
      }
      await this.audit.record({
        action: 'platform.auth.recovery_code_used',
        outcome: 'SUCCESS',
        actor,
      });
    }

    await this.prisma.platformAuthChallenge.update({
      where: { id: challenge.id },
      data: { consumedAt: new Date() },
    });
    return this.afterSecondFactor(user.id);
  }

  // -------------------------------------------------------------------------
  // Étape 3 : changement du mot de passe initial
  // -------------------------------------------------------------------------
  async changePassword(challengeToken: string, newPassword: string): Promise<AuthOutcome> {
    const { challenge, user } = await this.loadChallenge(challengeToken, 'PASSWORD_CHANGE');
    const violations = passwordPolicyViolations({
      password: newPassword,
      email: user.email,
      minLength: PLATFORM_PASSWORD_MIN_LENGTH,
    });
    if (await verifyPassword(user.passwordHash, newPassword))
      violations.push('new password must differ from the current one');
    if (violations.length) {
      throw new BusinessRuleError(ErrorCode.PASSWORD_POLICY_VIOLATION, violations.join('; '), 400);
    }
    const passwordHash = await hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.platformUser.update({
        where: { id: user.id },
        data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() },
      });
      await tx.platformAuthChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      });
      // Toute session antérieure est révoquée après un changement de mot de passe
      await tx.platformSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'password_changed' },
      });
      await this.audit.record(
        {
          action: 'platform.auth.password_changed',
          outcome: 'SUCCESS',
          actor: { userId: user.id, email: user.email },
        },
        tx,
      );
    });
    return this.issueSession(user.id);
  }

  // -------------------------------------------------------------------------
  // Session : rafraîchissement rotatif, déconnexion, profil
  // -------------------------------------------------------------------------
  async refresh(refreshToken: string | undefined): Promise<IssuedSession> {
    if (!refreshToken) throw sessionExpired();
    const record = await this.prisma.platformRefreshToken.findUnique({
      where: { tokenHash: new Uint8Array(sha256(refreshToken)) },
      include: {
        session: {
          include: { user: { select: { id: true, email: true, role: true, status: true } } },
        },
      },
    });
    if (!record) throw sessionExpired();
    const { session } = record;
    const actor = { userId: session.user.id, email: session.user.email };
    const now = new Date();

    if (record.usedAt) {
      // Jeton déjà utilisé : vol probable → révocation de toute la session
      await this.revokeSession(session.id, 'refresh_token_reuse');
      await this.audit.record({
        action: 'platform.auth.refresh_token_reuse',
        outcome: 'DENIED',
        actor,
        entityType: 'session',
        entityId: session.id,
      });
      throw sessionExpired();
    }
    const idleLimit = new Date(now.getTime() - this.config.AUTH_PLATFORM_IDLE_MINUTES * 60_000);
    if (
      session.revokedAt ||
      session.expiresAt <= now ||
      record.expiresAt <= now ||
      session.user.status !== 'ACTIVE'
    ) {
      throw sessionExpired();
    }
    if (session.lastSeenAt < idleLimit) {
      await this.revokeSession(session.id, 'idle_timeout');
      throw sessionExpired();
    }

    const nextToken = randomToken();
    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.platformRefreshToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) throw sessionExpired();
      await tx.platformRefreshToken.create({
        data: {
          sessionId: session.id,
          tokenHash: new Uint8Array(sha256(nextToken)),
          expiresAt: session.expiresAt,
        },
      });
      await tx.platformSession.update({ where: { id: session.id }, data: { lastSeenAt: now } });
    });

    return {
      sessionId: session.id,
      refreshToken: nextToken,
      expiresAt: session.expiresAt,
      accessToken: await this.tokens.signPlatform({
        sub: session.user.id,
        sid: session.id,
        role: session.user.role,
      }),
    };
  }

  async logout(input: {
    accessToken?: string | undefined;
    refreshToken?: string | undefined;
  }): Promise<void> {
    let sessionId: string | undefined;
    if (input.accessToken) {
      sessionId = await this.tokens.verifyPlatform(input.accessToken).then(
        (c) => c.sid,
        () => undefined,
      );
    }
    if (!sessionId && input.refreshToken) {
      const record = await this.prisma.platformRefreshToken.findUnique({
        where: { tokenHash: new Uint8Array(sha256(input.refreshToken)) },
        select: { sessionId: true },
      });
      sessionId = record?.sessionId;
    }
    if (!sessionId) return;
    const revoked = await this.revokeSession(sessionId, 'logout');
    if (revoked)
      await this.audit.record({
        action: 'platform.auth.logout',
        outcome: 'SUCCESS',
        entityType: 'session',
        entityId: sessionId,
        actor: revoked,
      });
  }

  async me(userId: string): Promise<PlatformMe> {
    const user = await this.prisma.platformUser.findUniqueOrThrow({ where: { id: userId } });
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      mfaEnabled: user.mfaEnabledAt !== null,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      themePreference: user.themePreference,
    };
  }

  /** Thème de l'interface choisi par le compte plateforme connecté (ADR-061) */
  async setTheme(userId: string, theme: 'SYSTEM' | 'LIGHT' | 'DARK'): Promise<PlatformMe> {
    await this.prisma.platformUser.update({
      where: { id: userId },
      data: { themePreference: theme },
    });
    return this.me(userId);
  }

  // -------------------------------------------------------------------------
  // Interne
  // -------------------------------------------------------------------------
  private async afterSecondFactor(userId: string): Promise<AuthOutcome> {
    const user = await this.prisma.platformUser.findUniqueOrThrow({
      where: { id: userId },
      select: { mustChangePassword: true },
    });
    if (user.mustChangePassword) {
      return {
        response: {
          step: 'PASSWORD_CHANGE',
          challengeToken: await this.createChallenge(userId, 'PASSWORD_CHANGE'),
        },
      };
    }
    return this.issueSession(userId);
  }

  private async issueSession(userId: string): Promise<AuthOutcome> {
    const ctx = RequestContext.get();
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + this.config.AUTH_PLATFORM_SESSION_TTL_HOURS * 3_600_000,
    );
    const sessionId = uuidv7();
    const refreshToken = randomToken();

    const user = await this.prisma.$transaction(async (tx) => {
      await tx.platformSession.create({
        data: {
          id: sessionId,
          userId,
          ip: ctx?.ip ?? null,
          userAgent: ctx?.userAgent ?? null,
          expiresAt,
          lastSeenAt: now,
        },
      });
      await tx.platformRefreshToken.create({
        data: { sessionId, tokenHash: new Uint8Array(sha256(refreshToken)), expiresAt },
      });
      const updated = await tx.platformUser.update({
        where: { id: userId },
        data: { lastLoginAt: now },
      });
      await this.audit.record(
        {
          action: 'platform.auth.login',
          outcome: 'SUCCESS',
          actor: { userId, email: updated.email },
          entityType: 'session',
          entityId: sessionId,
        },
        tx,
      );
      return updated;
    });

    const accessToken = await this.tokens.signPlatform({
      sub: userId,
      sid: sessionId,
      role: user.role,
    });
    return {
      response: { step: 'DONE', user: await this.me(userId) },
      session: { sessionId, accessToken, refreshToken, expiresAt },
    };
  }

  private async createChallenge(userId: string, stage: Stage): Promise<string> {
    const token = randomToken();
    await this.prisma.platformAuthChallenge.create({
      data: {
        userId,
        stage,
        tokenHash: new Uint8Array(sha256(token)),
        expiresAt: new Date(Date.now() + CHALLENGE_TTL_MINUTES * 60_000),
      },
    });
    return token;
  }

  private async loadChallenge(token: string, stage: Stage) {
    const challenge = await this.prisma.platformAuthChallenge.findUnique({
      where: { tokenHash: new Uint8Array(sha256(token)) },
      include: { user: true },
    });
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
    return { challenge, user: challenge.user };
  }

  private async failChallengeAttempt(
    challengeId: string,
    attempts: number,
    user: { id: string; email: string },
  ): Promise<void> {
    const next = attempts + 1;
    await this.prisma.platformAuthChallenge.update({
      where: { id: challengeId },
      data: {
        attempts: next,
        ...(next >= CHALLENGE_MAX_ATTEMPTS ? { consumedAt: new Date() } : {}),
      },
    });
    await this.audit.record({
      action: 'platform.auth.mfa_failed',
      outcome: 'FAILURE',
      actor: { userId: user.id, email: user.email },
      after: { attempts: next },
    });
  }

  private async revokeSession(
    sessionId: string,
    reason: string,
  ): Promise<{ userId: string; email: string } | null> {
    const session = await this.prisma.platformSession.findUnique({
      where: { id: sessionId },
      include: { user: { select: { id: true, email: true } } },
    });
    if (!session || session.revokedAt) return null;
    await this.prisma.platformSession.update({
      where: { id: sessionId },
      data: { revokedAt: new Date(), revokeReason: reason },
    });
    return { userId: session.user.id, email: session.user.email };
  }
}
