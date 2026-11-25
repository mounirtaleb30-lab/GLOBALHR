import {
  analyticsDrilldownSchema,
  analyticsDrilldownSchemaResult,
  analyticsExportSchema,
  analyticsLayoutSchema,
  analyticsLocaleSchema,
  analyticsModuleQuerySchema,
  analyticsModuleResultSchema,
  analyticsOptionsSchema,
  analyticsQuerySchema,
  analyticsResultSchema,
  analyticsTargetInputSchema,
  analyticsTargetSchema,
  analyticsViewInputSchema,
  analyticsViewSchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { EmployeeModule } from '../employee/index.js';
import { PayrollModule } from '../payroll/index.js';
import { AnalyticsFacts } from './analytics-facts.js';
import { AnalyticsRunner } from './analytics-runner.js';
import { AnalyticsService } from './analytics.service.js';

const READ = 'analytics.dashboard:read' as const;
const MANAGE = 'analytics.target:manage' as const;
const uuid = { schema: z.uuid() };
const localeQuery = z.object({ locale: analyticsLocaleSchema });

/**
 * Tableau de bord RH (ADR-077) : /api/v1/analytics. L'accès au tableau de bord ne donne aucun
 * chiffre par lui-même : chaque indicateur exige la permission de son module, sur son périmètre.
 */
@ApiTags('analytics')
@Controller({ path: 'analytics' })
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('options')
  @TenantAccess(READ)
  @ApiOperation({ summary: 'Filtres possibles et indicateurs accessibles (selon les droits)' })
  @ApiOkResponse({ schema: openApiSchema(analyticsOptionsSchema) })
  options(@Query({ schema: localeQuery }) query: z.infer<typeof localeQuery>) {
    return this.analytics.options(query.locale);
  }

  @Post('query')
  @HttpCode(200)
  @TenantAccess(READ)
  @ApiOperation({
    summary:
      'Indicateurs de la période : valeur, comparaison, évolution mensuelle, répartition, objectif',
  })
  @ApiOkResponse({ schema: openApiSchema(analyticsResultSchema) })
  query(@Body({ schema: analyticsQuerySchema }) body: z.input<typeof analyticsQuerySchema>) {
    return this.analytics.query(body);
  }

  @Post('module')
  @HttpCode(200)
  @TenantAccess(READ)
  @ApiOperation({
    summary:
      'Onglet d’un module : tous ses indicateurs, comparatif et analyses (pyramide, motifs…)',
  })
  @ApiOkResponse({ schema: openApiSchema(analyticsModuleResultSchema) })
  module(
    @Body({ schema: analyticsModuleQuerySchema }) body: z.input<typeof analyticsModuleQuerySchema>,
  ) {
    return this.analytics.module(body);
  }

  @Post('drilldown')
  @HttpCode(200)
  @TenantAccess(READ)
  @ApiOperation({
    summary: 'Détail d’un chiffre : collaborateurs ou éléments concernés (journalisé si C2/C3)',
  })
  @ApiOkResponse({ schema: openApiSchema(analyticsDrilldownSchemaResult) })
  drilldown(
    @Body({ schema: analyticsDrilldownSchema }) body: z.input<typeof analyticsDrilldownSchema>,
  ) {
    return this.analytics.drilldown(body);
  }

  @Post('export')
  @HttpCode(200)
  @TenantAccess(READ)
  @ApiProduces(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/pdf',
  )
  @ApiOperation({ summary: 'Export Excel ou PDF du tableau de bord filtré (journalisé)' })
  async export(
    @Body({ schema: analyticsExportSchema }) body: z.input<typeof analyticsExportSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.analytics.exportFile(body);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(file.content, { length: file.content.length });
  }

  // ---- Objectifs et seuils ------------------------------------------------------------------
  @Get('targets')
  @TenantAccess(READ)
  @ApiOperation({ summary: 'Objectifs et seuils d’alerte' })
  @ApiOkResponse({ schema: openApiSchema(z.array(analyticsTargetSchema)) })
  targets() {
    return this.analytics.listTargets();
  }

  @Post('targets')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Fixer un objectif (toutes sociétés ou une société)' })
  @ApiOkResponse({ schema: openApiSchema(analyticsTargetSchema) })
  createTarget(
    @Body({ schema: analyticsTargetInputSchema }) body: z.input<typeof analyticsTargetInputSchema>,
  ) {
    return this.analytics.createTarget(body);
  }

  @Put('targets/:id')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Modifier un objectif (valeur, seuil, alerte)' })
  @ApiOkResponse({ schema: openApiSchema(analyticsTargetSchema) })
  updateTarget(
    @Param('id', uuid) id: string,
    @Body({ schema: analyticsTargetInputSchema }) body: z.input<typeof analyticsTargetInputSchema>,
  ) {
    return this.analytics.updateTarget(id, body);
  }

  @Delete('targets/:id')
  @HttpCode(204)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Supprimer un objectif' })
  async deleteTarget(@Param('id', uuid) id: string) {
    await this.analytics.deleteTarget(id);
  }

  // ---- Vues enregistrées et disposition (personnelles) --------------------------------------
  @Get('views')
  @TenantAccess(READ)
  @ApiOperation({ summary: 'Mes vues enregistrées (filtres, période, comparaison)' })
  @ApiOkResponse({ schema: openApiSchema(z.array(analyticsViewSchema)) })
  views() {
    return this.analytics.listViews();
  }

  @Post('views')
  @TenantAccess(READ)
  @ApiOperation({ summary: 'Enregistrer une vue' })
  @ApiOkResponse({ schema: openApiSchema(analyticsViewSchema) })
  createView(
    @Body({ schema: analyticsViewInputSchema }) body: z.input<typeof analyticsViewInputSchema>,
  ) {
    return this.analytics.saveView(null, body);
  }

  @Put('views/:id')
  @TenantAccess(READ)
  @ApiOperation({ summary: 'Mettre à jour une vue' })
  @ApiOkResponse({ schema: openApiSchema(analyticsViewSchema) })
  updateView(
    @Param('id', uuid) id: string,
    @Body({ schema: analyticsViewInputSchema }) body: z.input<typeof analyticsViewInputSchema>,
  ) {
    return this.analytics.saveView(id, body);
  }

  @Delete('views/:id')
  @HttpCode(204)
  @TenantAccess(READ)
  @ApiOperation({ summary: 'Supprimer une vue' })
  async deleteView(@Param('id', uuid) id: string) {
    await this.analytics.deleteView(id);
  }

  @Get('layout')
  @TenantAccess(READ)
  @ApiOperation({ summary: 'Ma disposition (ordre et indicateurs masqués)' })
  @ApiOkResponse({ schema: openApiSchema(analyticsLayoutSchema) })
  layout() {
    return this.analytics.layout();
  }

  @Put('layout')
  @TenantAccess(READ)
  @ApiOperation({ summary: 'Enregistrer ma disposition' })
  @ApiOkResponse({ schema: openApiSchema(analyticsLayoutSchema) })
  saveLayout(@Body({ schema: analyticsLayoutSchema }) body: z.input<typeof analyticsLayoutSchema>) {
    return this.analytics.saveLayout(body);
  }
}

@Module({
  imports: [EmployeeModule, PayrollModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService, AnalyticsFacts, AnalyticsRunner],
})
export class AnalyticsModule {}

export { AnalyticsRunner, AnalyticsService };
