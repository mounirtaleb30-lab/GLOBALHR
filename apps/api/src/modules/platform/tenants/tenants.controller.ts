import {
  createLicenseSchema,
  invitationIssuedSchema,
  inviteAdminSchema,
  licenseSchema,
  pageOfItems,
  provisionResultSchema,
  provisionTenantSchema,
  setModuleSchema,
  suspendTenantSchema,
  tenantAdminSchema,
  tenantListQuerySchema,
  tenantModuleSchema,
  tenantSchema,
  updateLicenseSchema,
  updateTenantSchema,
} from '@ghr/contracts';
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PlatformAccess, RecentAuth } from '../../../core/auth/access.decorators.js';
import { openApiSchema } from '../../../core/openapi/zod-openapi.js';
import { TenantAdminsService } from '../admins/tenant-admins.service.js';
import { LicensesService } from '../licenses/licenses.service.js';
import { TenantsService } from './tenants.service.js';

const uuid = { schema: z.uuid() };
const moduleCode = { schema: z.string().regex(/^[a-z][a-z-]*$/) };

@ApiTags('platform · tenants')
@Controller({ path: 'platform/tenants' })
export class TenantsController {
  constructor(
    private readonly tenants: TenantsService,
    private readonly admins: TenantAdminsService,
    private readonly licenses: LicensesService,
  ) {}

  @Get()
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(pageOfItems(tenantSchema)) })
  list(@Query({ schema: tenantListQuerySchema }) query: z.infer<typeof tenantListQuerySchema>) {
    return this.tenants.list(query);
  }

  @Post()
  @PlatformAccess('SUPERADMIN')
  @ApiOperation({
    summary: 'Provisionne un tenant (transaction unique) et invite son administrateur',
  })
  @ApiOkResponse({ schema: openApiSchema(provisionResultSchema) })
  provision(@Body({ schema: provisionTenantSchema }) body: z.infer<typeof provisionTenantSchema>) {
    return this.tenants.provision(body);
  }

  @Get(':id')
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(tenantSchema) })
  get(@Param('id', uuid) id: string) {
    return this.tenants.get(id);
  }

  @Patch(':id')
  @PlatformAccess('SUPERADMIN')
  @ApiOkResponse({ schema: openApiSchema(tenantSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateTenantSchema }) body: z.infer<typeof updateTenantSchema>,
  ) {
    return this.tenants.update(id, body);
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @PlatformAccess('SUPERADMIN')
  @RecentAuth()
  @ApiOkResponse({ schema: openApiSchema(tenantSchema) })
  suspend(
    @Param('id', uuid) id: string,
    @Body({ schema: suspendTenantSchema }) body: z.infer<typeof suspendTenantSchema>,
  ) {
    return this.tenants.transition(id, 'suspend', body.reason);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @PlatformAccess('SUPERADMIN')
  @ApiOkResponse({ schema: openApiSchema(tenantSchema) })
  reactivate(@Param('id', uuid) id: string) {
    return this.tenants.transition(id, 'reactivate');
  }

  @Post(':id/archive')
  @HttpCode(200)
  @PlatformAccess('SUPERADMIN')
  @RecentAuth()
  @ApiOkResponse({ schema: openApiSchema(tenantSchema) })
  archive(@Param('id', uuid) id: string) {
    return this.tenants.transition(id, 'archive');
  }

  // ---- Modules ---------------------------------------------------------------
  @Get(':id/modules')
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(z.array(tenantModuleSchema)) })
  modules(@Param('id', uuid) id: string) {
    return this.tenants.modules(id);
  }

  @Put(':id/modules/:code')
  @PlatformAccess('SUPERADMIN')
  @ApiOkResponse({ schema: openApiSchema(z.array(tenantModuleSchema)) })
  setModule(
    @Param('id', uuid) id: string,
    @Param('code', moduleCode) code: string,
    @Body({ schema: setModuleSchema }) body: z.infer<typeof setModuleSchema>,
  ) {
    return this.tenants.setModule(id, code, body.enabled);
  }

  // ---- Licences --------------------------------------------------------------
  @Get(':id/licenses')
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(z.array(licenseSchema)) })
  licensesOf(@Param('id', uuid) id: string) {
    return this.licenses.list(id);
  }

  @Post(':id/licenses')
  @PlatformAccess('SUPERADMIN')
  @ApiOkResponse({ schema: openApiSchema(licenseSchema) })
  addLicense(
    @Param('id', uuid) id: string,
    @Body({ schema: createLicenseSchema }) body: z.infer<typeof createLicenseSchema>,
  ) {
    return this.licenses.create(id, body);
  }

  // ---- Administrateurs clients ----------------------------------------------
  @Get(':id/admins')
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(z.array(tenantAdminSchema)) })
  adminsOf(@Param('id', uuid) id: string) {
    return this.admins.list(id);
  }

  @Post(':id/admins')
  @PlatformAccess('SUPERADMIN')
  @ApiOperation({ summary: 'Invite un administrateur client (lien renvoyé une seule fois)' })
  @ApiOkResponse({ schema: openApiSchema(invitationIssuedSchema) })
  invite(
    @Param('id', uuid) id: string,
    @Body({ schema: inviteAdminSchema }) body: z.infer<typeof inviteAdminSchema>,
  ) {
    return this.admins.invite(id, body);
  }

  @Post(':id/admins/:userId/invitation')
  @PlatformAccess('SUPERADMIN')
  @ApiOperation({ summary: 'Émet un nouveau lien d’invitation (révoque le précédent)' })
  @ApiOkResponse({ schema: openApiSchema(invitationIssuedSchema) })
  reinvite(@Param('id', uuid) id: string, @Param('userId', uuid) userId: string) {
    return this.admins.reissue(id, userId);
  }

  @Post(':id/admins/:userId/revoke')
  @HttpCode(204)
  @PlatformAccess('SUPERADMIN')
  @ApiOperation({ summary: 'Révoque l’invitation (et désactive un administrateur jamais activé)' })
  async revoke(
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
  ): Promise<void> {
    await this.admins.revoke(id, userId);
  }
}

@ApiTags('platform · licenses')
@Controller({ path: 'platform/licenses' })
export class LicensesController {
  constructor(private readonly licenses: LicensesService) {}

  @Patch(':id')
  @PlatformAccess('SUPERADMIN')
  @ApiOkResponse({ schema: openApiSchema(licenseSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateLicenseSchema }) body: z.infer<typeof updateLicenseSchema>,
  ) {
    return this.licenses.update(id, body);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @PlatformAccess('SUPERADMIN')
  @RecentAuth()
  @ApiOkResponse({ schema: openApiSchema(licenseSchema) })
  revoke(@Param('id', uuid) id: string) {
    return this.licenses.revoke(id);
  }
}
