import {
  TENANT_COOKIES,
  acceptInvitationSchema,
  capabilitiesSchema,
  challengeRequestSchema,
  changeOwnPasswordSchema,
  invitationInfoSchema,
  invitationLookupSchema,
  mfaActivateRequestSchema,
  mfaSetupResponseSchema,
  mfaVerifyRequestSchema,
  type Reauthenticate,
  reauthenticateSchema,
  recoveryCodesSchema,
  requiredPasswordChangeSchema,
  selfMfaActivateSchema,
  sessionSchema,
  tenantAuthStepSchema,
  tenantLoginSchema,
  tenantMeSchema,
  themePreferenceSchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Public, TenantAccess } from '../../../core/auth/access.decorators.js';
import { CapabilityService } from '../../../core/authorization/capability.service.js';
import { RequestContext } from '../../../core/context/request-context.js';
import { UnauthenticatedError } from '../../../core/errors/domain-error.js';
import { openApiSchema } from '../../../core/openapi/zod-openapi.js';
import { AuthRateLimited } from '../../../core/security/rate-limit.decorators.js';
import { SessionCookies } from '../../../core/security/session-cookies.js';
import {
  type IssuedSession,
  TenantAuthService,
  type TenantAuthOutcome,
} from './tenant-auth.service.js';

const cookie = (req: Request, name: string): string | undefined =>
  (req.cookies as Record<string, string> | undefined)?.[name];

/**
 * Authentification des utilisateurs clients : /api/v1/auth/*
 * Parcours : espace (slug) + identifiants → [MFA : enrôlement ou vérification]
 * → [mot de passe provisoire à remplacer] → session.
 */
@ApiTags('auth')
@Controller({ path: 'auth' })
export class TenantAuthController {
  constructor(
    private readonly auth: TenantAuthService,
    private readonly cookies: SessionCookies,
  ) {}

  private setCookies(res: Response, session: IssuedSession) {
    this.cookies.setSession(res, 'tenant', {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      sessionId: session.sessionId,
      sessionExpiresAt: session.expiresAt,
    });
  }

  private finish(res: Response, outcome: TenantAuthOutcome) {
    if (outcome.session) this.setCookies(res, outcome.session);
    res.setHeader('Cache-Control', 'no-store');
    return outcome.response;
  }

  @Post('login')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Étape 1 — espace client + identifiants' })
  @ApiOkResponse({ schema: openApiSchema(tenantAuthStepSchema) })
  async login(
    @Body({ schema: tenantLoginSchema }) body: z.infer<typeof tenantLoginSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.finish(res, await this.auth.login(body.tenant, body.email, body.password));
  }

  @Post('mfa/setup')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({
    summary: 'Étape 2a — secret TOTP à enregistrer (enrôlement exigé par la politique)',
  })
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
    summary: 'Étape 2b — active la MFA ; renvoie les codes de secours (une seule fois)',
  })
  @ApiOkResponse({ schema: openApiSchema(tenantAuthStepSchema) })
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
  @ApiOperation({ summary: 'Étape 2 — code TOTP ou code de secours' })
  @ApiOkResponse({ schema: openApiSchema(tenantAuthStepSchema) })
  async mfaVerify(
    @Body({ schema: mfaVerifyRequestSchema }) body: z.infer<typeof mfaVerifyRequestSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.finish(
      res,
      await this.auth.mfaVerify(body.challengeToken, body.code, body.recoveryCode),
    );
  }

  @Post('password/required')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({
    summary:
      'Étape 3 — remplace le mot de passe provisoire fixé par un administrateur, puis ouvre la session',
  })
  @ApiOkResponse({ schema: openApiSchema(tenantAuthStepSchema) })
  async changeRequiredPassword(
    @Body({ schema: requiredPasswordChangeSchema })
    body: z.infer<typeof requiredPasswordChangeSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.finish(
      res,
      await this.auth.changeRequiredPassword(body.challengeToken, body.newPassword),
    );
  }

  @Post('refresh')
  @HttpCode(204)
  @Public()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Renouvelle la session (rotation du jeton de rafraîchissement)' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    try {
      this.setCookies(res, await this.auth.refresh(cookie(req, TENANT_COOKIES.refresh)));
    } catch (error) {
      this.cookies.clearSession(res, 'tenant');
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(204)
  @Public()
  @ApiOperation({ summary: 'Révoque la session courante' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout({
      accessToken: cookie(req, TENANT_COOKIES.access),
      refreshToken: cookie(req, TENANT_COOKIES.refresh),
    });
    this.cookies.clearSession(res, 'tenant');
  }

  @Post('invitations/lookup')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({ summary: "Vérifie un lien d'invitation (sans le consommer)" })
  @ApiOkResponse({ schema: openApiSchema(invitationInfoSchema) })
  lookupInvitation(
    @Body({ schema: invitationLookupSchema }) body: z.infer<typeof invitationLookupSchema>,
  ) {
    return this.auth.lookupLink(body.tenant, body.token, 'ACTIVATION');
  }

  @Post('invitations/accept')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Active le compte invité en choisissant son mot de passe' })
  @ApiOkResponse({ schema: openApiSchema(z.object({ email: z.string() })) })
  acceptInvitation(
    @Body({ schema: acceptInvitationSchema }) body: z.infer<typeof acceptInvitationSchema>,
  ) {
    return this.auth.consumeLink(body.tenant, body.token, body.password, 'ACTIVATION');
  }

  @Post('password-reset/lookup')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Vérifie un lien de réinitialisation (sans le consommer)' })
  @ApiOkResponse({ schema: openApiSchema(invitationInfoSchema) })
  lookupPasswordReset(
    @Body({ schema: invitationLookupSchema }) body: z.infer<typeof invitationLookupSchema>,
  ) {
    return this.auth.lookupLink(body.tenant, body.token, 'PASSWORD_RESET');
  }

  @Post('password-reset/accept')
  @HttpCode(200)
  @Public()
  @AuthRateLimited()
  @ApiOperation({
    summary: 'Fixe le nouveau mot de passe (les sessions sont fermées ; la MFA reste exigée)',
  })
  @ApiOkResponse({ schema: openApiSchema(z.object({ email: z.string() })) })
  acceptPasswordReset(
    @Body({ schema: acceptInvitationSchema }) body: z.infer<typeof acceptInvitationSchema>,
  ) {
    return this.auth.consumeLink(body.tenant, body.token, body.password, 'PASSWORD_RESET');
  }
}

/** « Mon compte » : /api/v1/account/* — tout utilisateur authentifié du tenant */
@ApiTags('account')
@Controller({ path: 'account' })
export class AccountController {
  constructor(
    private readonly auth: TenantAuthService,
    private readonly capabilityService: CapabilityService,
  ) {}

  @Get('me')
  @TenantAccess()
  @ApiOperation({ summary: 'Utilisateur connecté' })
  @ApiOkResponse({ schema: openApiSchema(tenantMeSchema) })
  me() {
    const ctx = RequestContext.get();
    if (!ctx?.tenantId || !ctx.userId) throw new UnauthenticatedError();
    return this.auth.me(ctx.tenantId, ctx.userId);
  }

  @Put('preferences/theme')
  @TenantAccess()
  @ApiOperation({ summary: 'Thème de l’interface : système, clair ou sombre' })
  @ApiOkResponse({ schema: openApiSchema(tenantMeSchema) })
  setTheme(@Body({ schema: themePreferenceSchema }) body: z.infer<typeof themePreferenceSchema>) {
    const ctx = RequestContext.get();
    if (!ctx?.tenantId || !ctx.userId) throw new UnauthenticatedError();
    return this.auth.setTheme(ctx.tenantId, ctx.userId, body.theme);
  }

  @Get('capabilities')
  @TenantAccess()
  @ApiOperation({ summary: 'Permissions et périmètres effectifs (pilotent la navigation)' })
  @ApiOkResponse({ schema: openApiSchema(capabilitiesSchema) })
  async capabilities() {
    const ctx = RequestContext.get();
    const capabilities = ctx?.tenantUser?.capabilities;
    if (!capabilities || !ctx.tenantId) throw new UnauthenticatedError();
    const modules = await this.capabilityService.modules(ctx.tenantId);
    return { ...capabilities.toJSON(), modules: [...modules].sort() };
  }

  @Post('password')
  @HttpCode(204)
  @TenantAccess()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Change mon mot de passe (les autres sessions sont révoquées)' })
  @ApiNoContentResponse()
  async changePassword(
    @Body({ schema: changeOwnPasswordSchema }) body: z.infer<typeof changeOwnPasswordSchema>,
  ) {
    await this.auth.changeOwnPassword(body.currentPassword, body.newPassword);
  }

  @Post('reauth')
  @HttpCode(204)
  @TenantAccess()
  @AuthRateLimited()
  @ApiOperation({
    summary: 'Ré-authentification (mot de passe + code TOTP si MFA) avant une action critique',
  })
  @ApiNoContentResponse()
  async reauthenticate(@Body({ schema: reauthenticateSchema }) body: Reauthenticate) {
    await this.auth.reauthenticate(body.password, body.code);
  }

  @Get('sessions')
  @TenantAccess()
  @ApiOperation({ summary: 'Mes sessions actives' })
  @ApiOkResponse({ schema: openApiSchema(z.array(sessionSchema)) })
  sessions() {
    return this.auth.mySessions();
  }

  @Post('sessions/revoke-others')
  @HttpCode(204)
  @TenantAccess()
  @ApiOperation({ summary: 'Ferme toutes mes autres sessions' })
  async revokeOthers() {
    await this.auth.revokeMySession('others');
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @TenantAccess()
  @ApiOperation({ summary: "Ferme l'une de mes sessions" })
  async revokeSession(@Param('id', { schema: z.uuid() }) id: string) {
    await this.auth.revokeMySession(id);
  }

  @Post('mfa/setup')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Démarre l’enrôlement MFA volontaire' })
  @ApiOkResponse({ schema: openApiSchema(mfaSetupResponseSchema) })
  mfaSetup(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.auth.selfMfaSetup();
  }

  @Post('mfa/activate')
  @HttpCode(200)
  @TenantAccess()
  @AuthRateLimited()
  @ApiOperation({ summary: 'Active la MFA ; renvoie les codes de secours (une seule fois)' })
  @ApiOkResponse({ schema: openApiSchema(recoveryCodesSchema) })
  mfaActivate(
    @Body({ schema: selfMfaActivateSchema }) body: z.infer<typeof selfMfaActivateSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.auth.selfMfaActivate(body.code);
  }
}
