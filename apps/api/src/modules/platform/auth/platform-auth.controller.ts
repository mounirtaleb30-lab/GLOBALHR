import {
  PLATFORM_COOKIES,
  authStepResponseSchema,
  challengeRequestSchema,
  loginRequestSchema,
  mfaActivateRequestSchema,
  mfaSetupResponseSchema,
  mfaVerifyRequestSchema,
  passwordChangeRequestSchema,
  platformMeSchema,
  type Reauthenticate,
  reauthenticateSchema,
  themePreferenceSchema,
} from '@ghr/contracts';
import { Body, Controller, Get, HttpCode, Post, Put, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { PlatformAccess, Public } from '../../../core/auth/access.decorators.js';
import { RequestContext } from '../../../core/context/request-context.js';
import { openApiSchema } from '../../../core/openapi/zod-openapi.js';
import { AuthRateLimited } from '../../../core/security/rate-limit.decorators.js';
import { SessionCookies } from '../../../core/security/session-cookies.js';
import { type AuthOutcome, PlatformAuthService } from './platform-auth.service.js';

const cookie = (req: Request, name: string): string | undefined =>
  (req.cookies as Record<string, string> | undefined)?.[name];

/**
 * Authentification de l'espace SuperAdmin.
 * Parcours : identifiants → MFA (enrôlement obligatoire puis vérification) →
 * [changement du mot de passe initial] → session (cookies httpOnly).
 */
@ApiTags('platform · auth')
@Controller({ path: 'platform/auth' })
export class PlatformAuthController {
  constructor(
    private readonly auth: PlatformAuthService,
    private readonly cookies: SessionCookies,
  ) {}

  private finish(res: Response, outcome: AuthOutcome) {
    if (outcome.session) {
      this.cookies.setPlatformSession(res, {
        accessToken: outcome.session.accessToken,
        refreshToken: outcome.session.refreshToken,
        sessionId: outcome.session.sessionId,
        sessionExpiresAt: outcome.session.expiresAt,
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    return outcome.response;
  }

  @Post('login')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Étape 1 — identifiants' })
  @ApiOkResponse({ schema: openApiSchema(authStepResponseSchema) })
  login(@Body({ schema: loginRequestSchema }) body: z.infer<typeof loginRequestSchema>) {
    return this.auth.login(body.email, body.password);
  }

  @Post('mfa/setup')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Étape 2a — génère le secret TOTP (enrôlement)' })
  @ApiOkResponse({ schema: openApiSchema(mfaSetupResponseSchema) })
  mfaSetup(
    @Body({ schema: challengeRequestSchema }) body: z.infer<typeof challengeRequestSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.auth.mfaSetup(body.challengeToken);
  }

  @Post('mfa/activate')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({
    summary: 'Étape 2b — active la MFA avec un premier code ; renvoie les codes de secours',
  })
  @ApiOkResponse({ schema: openApiSchema(authStepResponseSchema) })
  async mfaActivate(
    @Body({ schema: mfaActivateRequestSchema }) body: z.infer<typeof mfaActivateRequestSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.finish(res, await this.auth.mfaActivate(body.challengeToken, body.code));
  }

  @Post('mfa/verify')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Étape 2 — vérifie un code TOTP ou un code de secours' })
  @ApiOkResponse({ schema: openApiSchema(authStepResponseSchema) })
  async mfaVerify(
    @Body({ schema: mfaVerifyRequestSchema }) body: z.infer<typeof mfaVerifyRequestSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.finish(
      res,
      await this.auth.mfaVerify(body.challengeToken, body.code, body.recoveryCode),
    );
  }

  @Post('password')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Étape 3 — remplace le mot de passe initial' })
  @ApiOkResponse({ schema: openApiSchema(authStepResponseSchema) })
  async changePassword(
    @Body({ schema: passwordChangeRequestSchema })
    body: z.infer<typeof passwordChangeRequestSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.finish(res, await this.auth.changePassword(body.challengeToken, body.newPassword));
  }

  @Post('refresh')
  @HttpCode(204)
  @Public()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Renouvelle la session (rotation du jeton de rafraîchissement)' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    try {
      const session = await this.auth.refresh(cookie(req, PLATFORM_COOKIES.refresh));
      this.cookies.setPlatformSession(res, {
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        sessionId: session.sessionId,
        sessionExpiresAt: session.expiresAt,
      });
    } catch (error) {
      this.cookies.clearPlatformSession(res);
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(204)
  @Public()
  @ApiOperation({ summary: 'Révoque la session courante' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout({
      accessToken: cookie(req, PLATFORM_COOKIES.access),
      refreshToken: cookie(req, PLATFORM_COOKIES.refresh),
    });
    this.cookies.clearPlatformSession(res);
  }

  @Post('reauth')
  @HttpCode(204)
  @PlatformAccess()
  @AuthRateLimited()
  @ApiOperation({
    summary: 'Ré-authentification (mot de passe + code TOTP) avant une action critique',
  })
  async reauthenticate(
    @Body({ schema: reauthenticateSchema }) body: Reauthenticate,
  ): Promise<void> {
    await this.auth.reauthenticate(body.password, body.code);
  }

  @Put('me/theme')
  @PlatformAccess()
  @ApiOperation({ summary: 'Thème de l’interface : système, clair ou sombre' })
  @ApiOkResponse({ schema: openApiSchema(platformMeSchema) })
  setTheme(@Body({ schema: themePreferenceSchema }) body: z.infer<typeof themePreferenceSchema>) {
    const actor = RequestContext.get()?.platform;
    if (!actor) throw new Error('Platform actor missing from context');
    return this.auth.setTheme(actor.userId, body.theme);
  }

  @Get('me')
  @PlatformAccess()
  @ApiOperation({ summary: 'Compte plateforme connecté' })
  @ApiOkResponse({ schema: openApiSchema(platformMeSchema) })
  me() {
    const actor = RequestContext.get()?.platform;
    // Garanti par AccessGuard ; vérification défensive
    if (!actor) throw new Error('Platform actor missing from context');
    return this.auth.me(actor.userId);
  }
}
