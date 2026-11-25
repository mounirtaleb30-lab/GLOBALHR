import {
  reportCatalogSchema,
  reportExportSchema,
  reportInputSchema,
  reportPreviewSchema,
  reportResultSchema,
  reportScheduleInputSchema,
  reportSchema,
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
import { ReportDatasets } from './report-datasets.js';
import { ReportsRunner } from './reports-runner.js';
import { ReportsService } from './reports.service.js';

const DESIGN = 'report.definition:manage' as const;
const uuid = { schema: z.uuid() };

/**
 * Rapports personnalisés (ADR-078) : /api/v1/reports. Consultation : rapports possédés ou
 * partagés (contrôle dans le service) ; données toujours calculées avec les droits de
 * l'utilisateur qui ouvre le rapport.
 */
@ApiTags('reports')
@Controller({ path: 'reports' })
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('catalog')
  @TenantAccess()
  @ApiOperation({ summary: 'Sources et champs accessibles, rôles de partage' })
  @ApiOkResponse({ schema: openApiSchema(reportCatalogSchema) })
  catalog() {
    return this.reports.catalog();
  }

  @Get()
  @TenantAccess()
  @ApiOperation({ summary: 'Mes rapports et ceux partagés avec mes rôles' })
  @ApiOkResponse({ schema: openApiSchema(z.array(reportSchema)) })
  list() {
    return this.reports.list();
  }

  @Post('preview')
  @HttpCode(200)
  @TenantAccess(DESIGN)
  @ApiOperation({ summary: 'Aperçu d’une définition non enregistrée' })
  @ApiOkResponse({ schema: openApiSchema(reportResultSchema) })
  preview(@Body({ schema: reportPreviewSchema }) body: z.infer<typeof reportPreviewSchema>) {
    return this.reports.preview(body.definition);
  }

  @Post()
  @TenantAccess(DESIGN)
  @ApiOperation({ summary: 'Créer un rapport (éventuellement depuis un modèle)' })
  @ApiOkResponse({ schema: openApiSchema(reportSchema) })
  create(@Body({ schema: reportInputSchema }) body: z.input<typeof reportInputSchema>) {
    return this.reports.save(null, body);
  }

  @Get(':id')
  @TenantAccess()
  @ApiOperation({ summary: 'Un rapport (définition, partage, programmation)' })
  @ApiOkResponse({ schema: openApiSchema(reportSchema) })
  get(@Param('id', uuid) id: string) {
    return this.reports.get(id);
  }

  @Put(':id')
  @TenantAccess(DESIGN)
  @ApiOperation({ summary: 'Modifier son rapport' })
  @ApiOkResponse({ schema: openApiSchema(reportSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: reportInputSchema }) body: z.input<typeof reportInputSchema>,
  ) {
    return this.reports.save(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @TenantAccess(DESIGN)
  @ApiOperation({ summary: 'Supprimer son rapport' })
  async remove(@Param('id', uuid) id: string) {
    await this.reports.remove(id);
  }

  @Post(':id/run')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Calculer le rapport avec mes droits' })
  @ApiOkResponse({ schema: openApiSchema(reportResultSchema) })
  run(@Param('id', uuid) id: string) {
    return this.reports.run(id);
  }

  @Post(':id/export')
  @HttpCode(200)
  @TenantAccess()
  @ApiProduces('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOperation({ summary: 'Export Excel du rapport, calculé avec mes droits (journalisé)' })
  async export(
    @Param('id', uuid) id: string,
    @Body({ schema: reportExportSchema }) body: z.input<typeof reportExportSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.reports.exportFile(id, body);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="rapport.xlsx"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(file.content, { length: file.content.length });
  }

  @Put(':id/schedule')
  @TenantAccess(DESIGN)
  @ApiOperation({ summary: 'Programmer l’envoi (notification avec lien)' })
  @ApiOkResponse({ schema: openApiSchema(reportSchema) })
  schedule(
    @Param('id', uuid) id: string,
    @Body({ schema: reportScheduleInputSchema }) body: z.input<typeof reportScheduleInputSchema>,
  ) {
    return this.reports.schedule(id, body);
  }

  @Delete(':id/schedule')
  @HttpCode(204)
  @TenantAccess(DESIGN)
  @ApiOperation({ summary: 'Arrêter l’envoi programmé' })
  async unschedule(@Param('id', uuid) id: string) {
    await this.reports.unschedule(id);
  }
}

@Module({
  imports: [EmployeeModule, PayrollModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportDatasets, ReportsRunner],
})
export class ReportsModule {}

export { ReportsRunner, ReportsService };
