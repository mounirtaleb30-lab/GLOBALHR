import { Module } from '@nestjs/common';
import { TenantAdminsService } from './admins/tenant-admins.service.js';
import { InsightsController } from './audit/insights.controller.js';
import { PlatformInsightsService } from './audit/platform-insights.service.js';
import { PlatformAuthController } from './auth/platform-auth.controller.js';
import { PlatformAuthService } from './auth/platform-auth.service.js';
import { ClientsController } from './clients/clients.controller.js';
import { ClientsService } from './clients/clients.service.js';
import { LicensesService } from './licenses/licenses.service.js';
import { PlatformAuditService } from './shared/platform-audit.service.js';
import { PlatformSettingsService } from './shared/platform-settings.service.js';
import { LicensesController, TenantsController } from './tenants/tenants.controller.js';
import { TenantsService } from './tenants/tenants.service.js';
import {
  PlatformBrandingController,
  PlatformBrandingService,
} from './tenants/tenant-branding.controller.js';
import {
  PlatformMailServerController,
  PlatformMailServerService,
} from './tenants/tenant-mail-server.controller.js';

/**
 * Espace SuperAdmin (niveau 1 — docs/04 §1) : /api/v1/platform/*
 * Accès base exclusivement via le rôle ghr_platform (PlatformPrismaService).
 */
@Module({
  controllers: [
    PlatformAuthController,
    ClientsController,
    TenantsController,
    LicensesController,
    InsightsController,
    PlatformBrandingController,
    PlatformMailServerController,
  ],
  providers: [
    PlatformAuditService,
    PlatformSettingsService,
    PlatformAuthService,
    ClientsService,
    TenantsService,
    TenantAdminsService,
    LicensesService,
    PlatformInsightsService,
    PlatformBrandingService,
    PlatformMailServerService,
  ],
  exports: [PlatformAuditService],
})
export class PlatformModule {}
