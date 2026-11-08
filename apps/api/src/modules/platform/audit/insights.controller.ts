import {
  auditEntrySchema,
  auditQuerySchema,
  dashboardSchema,
  moduleSchema,
  pageOfItems,
  platformSettingSchema,
  referenceDataSchema,
  updateSettingRequestSchema,
} from '@ghr/contracts';
import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PlatformAccess, RecentAuth } from '../../../core/auth/access.decorators.js';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import { openApiSchema } from '../../../core/openapi/zod-openapi.js';
import { PlatformSettingsService } from '../shared/platform-settings.service.js';
import { PlatformInsightsService } from './platform-insights.service.js';

@ApiTags('platform · supervision')
@Controller({ path: 'platform' })
export class InsightsController {
  constructor(
    private readonly insights: PlatformInsightsService,
    private readonly settings: PlatformSettingsService,
    private readonly db: PlatformPrismaService,
  ) {}

  @Get('dashboard')
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(dashboardSchema) })
  dashboard() {
    return this.insights.dashboard();
  }

  @Get('audit-logs')
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(pageOfItems(auditEntrySchema)) })
  audit(@Query({ schema: auditQuerySchema }) query: z.infer<typeof auditQuerySchema>) {
    return this.insights.audit(query);
  }

  @Get('modules')
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(z.array(moduleSchema)) })
  async modules() {
    const rows = await this.db.client.module.findMany({ orderBy: { displayOrder: 'asc' } });
    return rows.map((m) => ({
      code: m.code,
      labels: m.labels,
      dependsOn: m.dependsOn,
      isCore: m.isCore,
    }));
  }

  @Get('reference-data')
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(referenceDataSchema) })
  async referenceData() {
    const [countries, currencies, languages] = await Promise.all([
      this.db.client.country.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } }),
      this.db.client.currency.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } }),
      this.db.client.language.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } }),
    ]);
    return {
      countries: countries.map((c) => ({
        code: c.code,
        labels: c.labels,
        defaultCurrency: c.defaultCurrency,
        defaultTimezone: c.defaultTimezone,
      })),
      currencies: currencies.map((c) => ({ code: c.code, labels: c.labels })),
      languages: languages.map((l) => ({ code: l.code, labels: l.labels, direction: l.direction })),
    };
  }

  @Get('settings')
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(z.array(platformSettingSchema)) })
  listSettings() {
    return this.settings.list();
  }

  @Put('settings/:key')
  @PlatformAccess('SUPERADMIN')
  @RecentAuth()
  @ApiOkResponse({ schema: openApiSchema(platformSettingSchema) })
  updateSetting(
    @Param('key', { schema: z.string().max(100) }) key: string,
    @Body({ schema: updateSettingRequestSchema }) body: z.infer<typeof updateSettingRequestSchema>,
  ) {
    return this.settings.update(key, body.value);
  }
}
