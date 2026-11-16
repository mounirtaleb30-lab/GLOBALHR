import {
  assignmentSchema,
  auditIntegritySchema,
  createAssignmentSchema,
  createRoleSchema,
  invitationIssuedSchema,
  inviteUserSchema,
  pageOf,
  roleSchema,
  securityPolicySchema,
  setTemporaryPasswordSchema,
  temporaryPasswordIssuedSchema,
  tenantAuditEntrySchema,
  tenantAuditQuerySchema,
  updateRoleSchema,
  updateSecurityPolicySchema,
  updateUserSchema,
  userDetailSchema,
  userListQuerySchema,
  userSummarySchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { TenantAccess, RecentAuth } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { AssignmentsService } from './assignments/assignments.service.js';
import { RolesService } from './roles/roles.service.js';
import { SecurityPolicyService, TenantAuditService } from './security/security-policy.service.js';
import { UsersService } from './users/users.service.js';

const uuid = { schema: z.uuid() };

/** Administration des utilisateurs du tenant : /api/v1/iam/users */
@ApiTags('iam · users')
@Controller({ path: 'iam/users' })
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly assignments: AssignmentsService,
  ) {}

  @Get()
  @TenantAccess('iam.user:read')
  @ApiOperation({ summary: 'Liste des utilisateurs (pagination par curseur)' })
  @ApiOkResponse({ schema: openApiSchema(pageOf(userSummarySchema)) })
  list(@Query({ schema: userListQuerySchema }) query: z.infer<typeof userListQuerySchema>) {
    return this.users.list(query);
  }

  @Post()
  @TenantAccess('iam.user:invite')
  @ApiOperation({ summary: 'Invite un utilisateur (le lien est renvoyé une seule fois)' })
  @ApiCreatedResponse({ schema: openApiSchema(invitationIssuedSchema) })
  invite(@Body({ schema: inviteUserSchema }) body: z.infer<typeof inviteUserSchema>) {
    return this.users.invite(body);
  }

  @Get(':id')
  @TenantAccess('iam.user:read')
  @ApiOperation({ summary: "Détail d'un utilisateur, attributions comprises" })
  @ApiOkResponse({ schema: openApiSchema(userDetailSchema) })
  get(@Param('id', uuid) id: string) {
    return this.users.get(id);
  }

  @Patch(':id')
  @TenantAccess('iam.user:update')
  @ApiOperation({ summary: 'Modifie le nom ou la langue' })
  @ApiOkResponse({ schema: openApiSchema(userDetailSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateUserSchema }) body: z.infer<typeof updateUserSchema>,
  ) {
    return this.users.update(id, body);
  }

  @Post(':id/invitation')
  @HttpCode(200)
  @TenantAccess('iam.user:invite')
  @ApiOperation({ summary: "Émet un nouveau lien d'invitation (l'ancien est révoqué)" })
  @ApiOkResponse({ schema: openApiSchema(invitationIssuedSchema) })
  reinvite(@Param('id', uuid) id: string) {
    return this.users.reinvite(id);
  }

  @Delete(':id/invitation')
  @HttpCode(204)
  @TenantAccess('iam.user:invite')
  @ApiOperation({ summary: "Révoque l'invitation (le compte invité est désactivé)" })
  @ApiNoContentResponse()
  async revokeInvitation(@Param('id', uuid) id: string) {
    await this.users.revokeInvitation(id);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @TenantAccess('iam.user:deactivate')
  @RecentAuth()
  @ApiOperation({ summary: 'Désactive le compte et ferme ses sessions' })
  @ApiOkResponse({ schema: openApiSchema(userDetailSchema) })
  deactivate(@Param('id', uuid) id: string) {
    return this.users.deactivate(id);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @TenantAccess('iam.user:deactivate')
  @RecentAuth()
  @ApiOperation({ summary: 'Réactive un compte désactivé' })
  @ApiOkResponse({ schema: openApiSchema(userDetailSchema) })
  reactivate(@Param('id', uuid) id: string) {
    return this.users.reactivate(id);
  }

  @Post(':id/unlock')
  @HttpCode(200)
  @TenantAccess('iam.user:update')
  @ApiOperation({ summary: 'Lève le verrouillage après échecs de connexion' })
  @ApiOkResponse({ schema: openApiSchema(userDetailSchema) })
  unlock(@Param('id', uuid) id: string) {
    return this.users.unlock(id);
  }

  @Post(':id/reset-mfa')
  @HttpCode(200)
  @TenantAccess('iam.user:reset_mfa')
  @RecentAuth()
  @ApiOperation({ summary: 'Réinitialise la double authentification (réenrôlement requis)' })
  @ApiOkResponse({ schema: openApiSchema(userDetailSchema) })
  resetMfa(@Param('id', uuid) id: string) {
    return this.users.resetMfa(id);
  }

  @Post(':id/password-reset')
  @HttpCode(200)
  @TenantAccess('iam.user:reset_password')
  @RecentAuth()
  @ApiOperation({
    summary: 'Émet un lien de réinitialisation du mot de passe (affiché une seule fois, 24 h)',
  })
  @ApiOkResponse({ schema: openApiSchema(invitationIssuedSchema) })
  issuePasswordReset(@Param('id', uuid) id: string) {
    return this.users.issuePasswordReset(id);
  }

  @Post(':id/temporary-password')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @TenantAccess('iam.user:reset_password')
  @RecentAuth()
  @ApiOperation({
    summary:
      'Fixe un mot de passe provisoire (saisi ou généré, affiché une seule fois, 72 h) : à changer à la prochaine connexion ; sessions fermées',
  })
  @ApiOkResponse({ schema: openApiSchema(temporaryPasswordIssuedSchema) })
  setTemporaryPassword(
    @Param('id', uuid) id: string,
    @Body({ schema: setTemporaryPasswordSchema }) body: z.infer<typeof setTemporaryPasswordSchema>,
  ) {
    return this.users.setTemporaryPassword(id, body);
  }

  @Post(':id/sessions/revoke')
  @HttpCode(200)
  @TenantAccess('iam.session:revoke')
  @ApiOperation({ summary: "Ferme toutes les sessions de l'utilisateur" })
  @ApiOkResponse({ schema: openApiSchema(z.object({ revoked: z.number().int() })) })
  revokeSessions(@Param('id', uuid) id: string) {
    return this.users.revokeSessions(id);
  }

  @Get(':id/assignments')
  @TenantAccess('iam.assignment:read')
  @ApiOperation({ summary: 'Attributions de rôles (historique compris)' })
  @ApiOkResponse({ schema: openApiSchema(z.array(assignmentSchema)) })
  listAssignments(@Param('id', uuid) id: string) {
    return this.assignments.list(id);
  }

  @Post(':id/assignments')
  @TenantAccess('iam.assignment:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Attribue un rôle avec ses périmètres et ses dates' })
  @ApiCreatedResponse({ schema: openApiSchema(assignmentSchema) })
  createAssignment(
    @Param('id', uuid) id: string,
    @Body({ schema: createAssignmentSchema }) body: z.infer<typeof createAssignmentSchema>,
  ) {
    return this.assignments.create(id, body);
  }

  @Delete(':id/assignments/:assignmentId')
  @HttpCode(204)
  @TenantAccess('iam.assignment:manage')
  @RecentAuth()
  @ApiOperation({ summary: "Retire une attribution (fin aujourd'hui, ou suppression si future)" })
  @ApiNoContentResponse()
  async revokeAssignment(
    @Param('id', uuid) id: string,
    @Param('assignmentId', uuid) assignmentId: string,
  ) {
    await this.assignments.revoke(id, assignmentId);
  }
}

/** Rôles du tenant : /api/v1/iam/roles */
@ApiTags('iam · roles')
@Controller({ path: 'iam/roles' })
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @TenantAccess('iam.role:read')
  @ApiOperation({ summary: 'Rôles système et personnalisés, avec leurs permissions' })
  @ApiOkResponse({ schema: openApiSchema(z.array(roleSchema)) })
  list() {
    return this.roles.list();
  }

  @Get(':id')
  @TenantAccess('iam.role:read')
  @ApiOkResponse({ schema: openApiSchema(roleSchema) })
  get(@Param('id', uuid) id: string) {
    return this.roles.get(id);
  }

  @Post()
  @TenantAccess('iam.role:create')
  @RecentAuth()
  @ApiOperation({ summary: 'Crée un rôle personnalisé' })
  @ApiCreatedResponse({ schema: openApiSchema(roleSchema) })
  create(@Body({ schema: createRoleSchema }) body: z.infer<typeof createRoleSchema>) {
    return this.roles.create(body);
  }

  @Patch(':id')
  @TenantAccess('iam.role:update')
  @RecentAuth()
  @ApiOperation({ summary: 'Modifie un rôle personnalisé (libellés, matrice de permissions)' })
  @ApiOkResponse({ schema: openApiSchema(roleSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateRoleSchema }) body: z.infer<typeof updateRoleSchema>,
  ) {
    return this.roles.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @TenantAccess('iam.role:delete')
  @RecentAuth()
  @ApiOperation({ summary: 'Supprime un rôle personnalisé jamais attribué' })
  @ApiNoContentResponse()
  async remove(@Param('id', uuid) id: string) {
    await this.roles.remove(id);
  }
}

/** Politique de sécurité : /api/v1/iam/security-policy */
@ApiTags('iam · security')
@Controller({ path: 'iam/security-policy' })
export class SecurityPolicyController {
  constructor(private readonly policy: SecurityPolicyService) {}

  @Get()
  @TenantAccess('iam.security-policy:read')
  @ApiOkResponse({ schema: openApiSchema(securityPolicySchema) })
  get() {
    return this.policy.get();
  }

  @Put()
  @TenantAccess('iam.security-policy:configure')
  @RecentAuth()
  @ApiOperation({ summary: 'Modifie la politique (mots de passe, verrouillage, MFA, sessions)' })
  @ApiOkResponse({ schema: openApiSchema(securityPolicySchema) })
  update(
    @Body({ schema: updateSecurityPolicySchema }) body: z.infer<typeof updateSecurityPolicySchema>,
  ) {
    return this.policy.update(body);
  }
}

/** Journal d'audit du tenant : /api/v1/audit/logs */
@ApiTags('audit')
@Controller({ path: 'audit/logs' })
export class TenantAuditController {
  constructor(private readonly audit: TenantAuditService) {}

  @Get()
  @TenantAccess('audit.log:read')
  @ApiOperation({ summary: "Journal d'audit (filtres : action, résultat, période)" })
  @ApiOkResponse({ schema: openApiSchema(pageOf(tenantAuditEntrySchema)) })
  list(@Query({ schema: tenantAuditQuerySchema }) query: z.infer<typeof tenantAuditQuerySchema>) {
    return this.audit.list(query);
  }

  @Post('verify')
  @HttpCode(200)
  @TenantAccess('audit.log:read')
  @ApiOperation({
    summary: "Vérifie l'intégrité du journal (sceaux chaînés, empreintes de chaque ligne)",
  })
  @ApiOkResponse({ schema: openApiSchema(auditIntegritySchema) })
  verify() {
    return this.audit.verifyIntegrity();
  }
}
