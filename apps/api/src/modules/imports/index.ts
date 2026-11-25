import {
  FILE_NAME_HEADER,
  IMPORT_MAX_FILE_MB,
  createImportQuerySchema,
  importColumnSchema,
  importColumnsQuerySchema,
  importJobSchema,
  importRowSchema,
  importRowsQuerySchema,
  pageOf,
  pageQuerySchema,
} from '@ghr/contracts';
import {
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { TenantAccess } from '../../core/auth/access.decorators.js';
import { FileRejectedError, sanitizeFileName } from '../../core/files/file-inspection.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { DomainError } from '../../core/errors/domain-error.js';
import { ErrorCode } from '@ghr/contracts';
import { EmployeeModule } from '../employee/index.js';
import { LeaveModule } from '../leave/index.js';
import { OrganizationModule } from '../organization/index.js';
import { PayrollModule } from '../payroll/index.js';
import { TrainingModule } from '../training/index.js';
import { ImportRunner } from './import-runner.js';
import { ImportsService } from './imports.service.js';

const uuid = { schema: z.uuid() };
const job = { schema: openApiSchema(importJobSchema) };

/**
 * Imports de masse CSV / Excel (T5-05, ADR-056 ; ADR-079). Le droit dépend du TYPE d'import
 * (`employee.import:manage` ou `training.import:manage`) : contrôlé par le service.
 */
@ApiTags('imports')
@Controller({ path: 'imports' })
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Post()
  @TenantAccess()
  @ApiOperation({
    summary:
      'Dépose un fichier CSV ou XLSX (corps binaire, nom dans X-File-Name) ; la simulation démarre aussitôt',
  })
  @ApiConsumes('application/octet-stream')
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ApiCreatedResponse(job)
  create(
    @Query({ schema: createImportQuerySchema }) query: z.infer<typeof createImportQuerySchema>,
    @Req() req: Request,
  ) {
    if (!Buffer.isBuffer(req.body)) {
      throw new FileRejectedError('Send the file content as application/octet-stream.');
    }
    if (req.body.length > IMPORT_MAX_FILE_MB * 1024 * 1024) {
      throw new DomainError(ErrorCode.PAYLOAD_TOO_LARGE, 413, 'The import file is too large.');
    }
    const name = req.headers[FILE_NAME_HEADER];
    return this.imports.create(
      query.kind,
      req.body,
      sanitizeFileName(Array.isArray(name) ? name[0] : name, 'import.csv'),
    );
  }

  @Get('columns')
  @TenantAccess()
  @ApiOperation({
    summary: 'Colonnes du modèle d’un type d’import (avec les colonnes propres au client)',
  })
  @ApiOkResponse({ schema: openApiSchema(z.array(importColumnSchema)) })
  columns(
    @Query({ schema: importColumnsQuerySchema }) query: z.infer<typeof importColumnsQuerySchema>,
  ) {
    return this.imports.columns(query.kind);
  }

  @Get()
  @TenantAccess()
  @ApiOkResponse({ schema: openApiSchema(pageOf(importJobSchema)) })
  list(@Query({ schema: pageQuerySchema }) query: z.infer<typeof pageQuerySchema>) {
    return this.imports.list(query);
  }

  @Get(':id')
  @TenantAccess()
  @ApiOkResponse(job)
  get(@Param('id', uuid) id: string) {
    return this.imports.get(id);
  }

  @Get(':id/rows')
  @TenantAccess()
  @ApiOperation({ summary: 'Lignes et anomalies (libellé d’identification, sans les valeurs)' })
  @ApiOkResponse({ schema: openApiSchema(pageOf(importRowSchema)) })
  rows(
    @Param('id', uuid) id: string,
    @Query({ schema: importRowsQuerySchema }) query: z.infer<typeof importRowsQuerySchema>,
  ) {
    return this.imports.rows(id, query);
  }

  @Get(':id/report')
  @TenantAccess()
  @ApiOperation({ summary: 'Rapport d’anomalies (CSV)' })
  @ApiProduces('text/csv')
  async report(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    const report = await this.imports.report(id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="report.csv"; filename*=UTF-8''${encodeURIComponent(report.fileName)}`,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(report.content);
  }

  @Post(':id/run')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Exécute les lignes valides de l’import simulé' })
  @ApiOkResponse(job)
  run(@Param('id', uuid) id: string) {
    return this.imports.run(id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Relance les lignes en échec (après correction des références)' })
  @ApiOkResponse(job)
  retry(@Param('id', uuid) id: string) {
    return this.imports.retry(id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(job)
  cancel(@Param('id', uuid) id: string) {
    return this.imports.cancel(id);
  }
}

@Module({
  imports: [EmployeeModule, OrganizationModule, LeaveModule, PayrollModule, TrainingModule],
  controllers: [ImportsController],
  providers: [ImportsService, ImportRunner],
})
export class ImportsModule {}
