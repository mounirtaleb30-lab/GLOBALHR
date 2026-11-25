import { createHmac } from 'node:crypto';
import { PLATFORM_COOKIES, TENANT_COOKIES } from '@ghr/contracts';
import { Inject, Injectable } from '@nestjs/common';
import type { CookieOptions, Response } from 'express';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { decodeMasterKey, deriveKey, safeEqual } from './crypto.js';

export const PLATFORM_REFRESH_PATH = '/api/v1/platform/auth';
export const TENANT_REFRESH_PATH = '/api/v1/auth';

/** Deux espaces de session étanches : l'éditeur (platform) et les utilisateurs clients (tenant) */
export type SessionRealm = 'platform' | 'tenant';

const REALMS = {
  platform: { cookies: PLATFORM_COOKIES, refreshPath: PLATFORM_REFRESH_PATH },
  tenant: { cookies: TENANT_COOKIES, refreshPath: TENANT_REFRESH_PATH },
} as const;

export interface SessionCookieParams {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  sessionExpiresAt: Date;
}

/**
 * Cookies de session (docs/07 §3.2) :
 *  - accès   : JWT 10 min, httpOnly, SameSite=Strict, limité à /api
 *  - refresh : opaque, httpOnly, SameSite=Strict, limité aux routes d'authentification
 *  - csrf    : lisible par le JavaScript (double soumission), LIÉ à la session par HMAC :
 *              un attaquant ne peut ni le deviner ni le réutiliser pour une autre session.
 */
@Injectable()
export class SessionCookies {
  private readonly csrfKey: Buffer;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.csrfKey = deriveKey(decodeMasterKey(config.PLATFORM_ENCRYPTION_KEY), 'csrf');
  }

  csrfTokenFor(sessionId: string, realm: SessionRealm = 'platform'): string {
    return createHmac('sha256', this.csrfKey).update(`${realm}:${sessionId}`).digest('base64url');
  }

  isValidCsrf(
    sessionId: string,
    presented: string | undefined,
    realm: SessionRealm = 'platform',
  ): boolean {
    return (
      typeof presented === 'string' && safeEqual(presented, this.csrfTokenFor(sessionId, realm))
    );
  }

  private base(): CookieOptions {
    // Secure par défaut (AUTH_COOKIE_SECURE, imposé en production) : les navigateurs
    // acceptent les cookies Secure sur http://localhost ; le développement en HTTPS passe
    // par Caddy (audit GHR-08). Désactivable explicitement hors production seulement.
    return { secure: this.config.AUTH_COOKIE_SECURE, sameSite: 'strict' };
  }

  setSession(res: Response, realm: SessionRealm, params: SessionCookieParams): void {
    const { cookies, refreshPath } = REALMS[realm];
    res.cookie(cookies.access, params.accessToken, {
      ...this.base(),
      httpOnly: true,
      path: '/api',
      maxAge: this.config.AUTH_ACCESS_TOKEN_TTL_SECONDS * 1000,
    });
    res.cookie(cookies.refresh, params.refreshToken, {
      ...this.base(),
      httpOnly: true,
      path: refreshPath,
      expires: params.sessionExpiresAt,
    });
    res.cookie(cookies.csrf, this.csrfTokenFor(params.sessionId, realm), {
      ...this.base(),
      httpOnly: false,
      path: '/',
      expires: params.sessionExpiresAt,
    });
  }

  clearSession(res: Response, realm: SessionRealm): void {
    const { cookies, refreshPath } = REALMS[realm];
    res.clearCookie(cookies.access, { ...this.base(), httpOnly: true, path: '/api' });
    res.clearCookie(cookies.refresh, { ...this.base(), httpOnly: true, path: refreshPath });
    res.clearCookie(cookies.csrf, { ...this.base(), path: '/' });
  }

  setPlatformSession(res: Response, params: SessionCookieParams): void {
    this.setSession(res, 'platform', params);
  }

  clearPlatformSession(res: Response): void {
    this.clearSession(res, 'platform');
  }
}
