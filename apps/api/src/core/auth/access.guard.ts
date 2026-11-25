import {
  CSRF_HEADER,
  ErrorCode,
  PLATFORM_COOKIES,
  TENANT_COOKIES,
  type PermissionCode,
  type PlatformRole,
} from '@ghr/contracts';
import { runInTenantContext } from '@ghr/database';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { CapabilityService } from '../authorization/capability.service.js';
import { RequestContext } from '../context/request-context.js';
import { PlatformPrismaService } from '../database/platform-prisma.service.js';
import { PrismaService } from '../database/prisma.service.js';
import {
  CsrfTokenError,
  DomainError,
  ForbiddenError,
  UnauthenticatedError,
} from '../errors/domain-error.js';
import { AccessTokenService } from '../security/access-token.js';
import { SessionCookies } from '../security/session-cookies.js';
import {
  ACCESS_METADATA,
  type AccessRule,
  RECENT_AUTH_METADATA,
  REQUIRED_MODULE_METADATA,
} from './access.decorators.js';
import { assertRecentAuth } from './recent-auth.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const sessionExpired = () =>
  new UnauthenticatedError(ErrorCode.SESSION_EXPIRED, 'The session has expired.');

/**
 * Garde GLOBAL d'accès. Ordre des contrôles :
 *  1. la route déclare-t-elle une règle d'accès ? (sinon refus — deny by default)
 *  2. jeton signé valide (signature EdDSA, audience de l'espace visé, expiration)
 *  3. session non révoquée, non expirée, compte actif — et pour un tenant : tenant ACTIF
 *     (vérifié en base à chaque requête : révocation et suspension immédiates)
 *  4. jeton anti-CSRF lié à la session pour toute méthode non sûre
 *  5. rôle plateforme ou permission tenant exigés par la route
 *  6. module soumis à licence (@RequiresModule) : activé pour le tenant
 *  7. action critique (@RecentAuth) : authentification de moins de 5 minutes (ADR-047)
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
    private readonly platformDb: PlatformPrismaService,
    private readonly prisma: PrismaService,
    private readonly capabilities: CapabilityService,
    private readonly cookies: SessionCookies,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AccessGuard.name);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!rule) {
      this.logger.error(
        { handler: `${context.getClass().name}.${context.getHandler().name}` },
        'Route without access rule: denied',
      );
      throw new ForbiddenError();
    }
    if (rule.kind === 'public') return true;

    const req = context.switchToHttp().getRequest<Request>();
    const cookies = (req.cookies as Record<string, string> | undefined) ?? {};
    const reauthenticatedAt =
      rule.kind === 'platform'
        ? await this.checkPlatform(req, cookies[PLATFORM_COOKIES.access], rule.roles)
        : await this.checkTenant(req, cookies[TENANT_COOKIES.access], rule.permission);
    RequestContext.assign({ reauthenticatedAt });

    // Module soumis à licence : activé pour ce tenant ? (espace client uniquement)
    const requiredModule = this.reflector.getAllAndOverride<string | undefined>(
      REQUIRED_MODULE_METADATA,
      [context.getHandler(), context.getClass()],
    );
    const tenantId = RequestContext.get()?.tenantId;
    if (
      requiredModule &&
      (!tenantId || !(await this.capabilities.modules(tenantId)).has(requiredModule))
    ) {
      throw new DomainError(
        ErrorCode.MODULE_DISABLED,
        403,
        'This feature is not enabled for your workspace.',
      );
    }

    const critical = this.reflector.getAllAndOverride<boolean | undefined>(RECENT_AUTH_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (critical) assertRecentAuth();
    return true;
  }

  private async checkPlatform(
    req: Request,
    token: string | undefined,
    roles: PlatformRole[],
  ): Promise<Date> {
    if (!token) throw new UnauthenticatedError();
    const claims = await this.tokens.verifyPlatform(token).catch(() => {
      throw sessionExpired();
    });
    const session = await this.platformDb.client.platformSession.findUnique({
      where: { id: claims.sid },
      select: {
        revokedAt: true,
        expiresAt: true,
        reauthenticatedAt: true,
        user: { select: { id: true, email: true, role: true, status: true } },
      },
    });
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.id !== claims.sub ||
      session.user.status !== 'ACTIVE'
    ) {
      throw sessionExpired();
    }
    if (
      !SAFE_METHODS.has(req.method) &&
      !this.cookies.isValidCsrf(claims.sid, req.header(CSRF_HEADER), 'platform')
    ) {
      throw new CsrfTokenError();
    }
    if (roles.length > 0 && !roles.includes(session.user.role)) throw new ForbiddenError();
    RequestContext.assign({
      platform: {
        userId: session.user.id,
        email: session.user.email,
        role: session.user.role,
        sessionId: claims.sid,
      },
    });
    return session.reauthenticatedAt;
  }

  private async checkTenant(
    req: Request,
    token: string | undefined,
    permission: PermissionCode | null,
  ): Promise<Date> {
    if (!token) throw new UnauthenticatedError();
    const claims = await this.tokens.verifyTenant(token).catch(() => {
      throw sessionExpired();
    });

    // Contexte RLS du tenant du jeton : une session d'un autre tenant est invisible
    const state = await runInTenantContext(
      this.prisma.client,
      { tenantId: claims.tid, userId: claims.sub },
      async (tx) => {
        // Une seule requête (relations jointes, ADR-082) : session, compte et statut du client.
        // Sous RLS, la session n'est visible que dans le tenant du jeton : son client est celui-ci.
        const session = await tx.userSession.findUnique({
          where: { id: claims.sid },
          select: {
            revokedAt: true,
            expiresAt: true,
            reauthenticatedAt: true,
            user: { select: { id: true, email: true, status: true } },
            tenant: { select: { status: true } },
          },
        });
        return { session, tenant: session?.tenant ?? null };
      },
    );
    const { session, tenant } = state;
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.id !== claims.sub ||
      session.user.status !== 'ACTIVE'
    ) {
      throw sessionExpired();
    }
    if (tenant?.status !== 'ACTIVE') {
      throw new DomainError(
        ErrorCode.TENANT_SUSPENDED,
        403,
        'Access to this workspace is suspended.',
      );
    }
    if (
      !SAFE_METHODS.has(req.method) &&
      !this.cookies.isValidCsrf(claims.sid, req.header(CSRF_HEADER), 'tenant')
    ) {
      throw new CsrfTokenError();
    }

    const capabilities = await this.capabilities.load(claims.tid, claims.sub);
    RequestContext.assign({
      tenantId: claims.tid,
      userId: claims.sub,
      sessionId: claims.sid,
      tenantUser: { email: session.user.email, capabilities },
    });
    if (permission && !capabilities.has(permission)) throw new ForbiddenError();
    return session.reauthenticatedAt;
  }
}
