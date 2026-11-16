import {
  bankAccountNumberSchema,
  bankAccountSchema,
  createBankAccountSchema,
  createPayrollExportTemplateSchema,
  decideBankAccountSchema,
  installPayrollExportSchema,
  payrollExportCheckSchema,
  payrollExportLibraryItemSchema,
  payrollExportLogSchema,
  payrollExportTemplateSchema,
  previewPayrollExportSchema,
  rejectBankAccountSchema,
  runPayrollExportSchema,
  updatePayrollExportTemplateSchema,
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
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { RecentAuth, RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { BankAccountsService } from './bank-accounts.service.js';
import { PayrollExportsService } from './payroll-exports.service.js';

const uuid = { schema: z.uuid() };

const previewResultSchema = z.object({
  fileName: z.string(),
  rowCount: z.int(),
  content: z.string(),
  anomalies: payrollExportCheckSchema.shape.anomalies,
  warnings: payrollExportCheckSchema.shape.warnings,
});

/**
 * Coordonnées bancaires d'un contrat (ADR-065) — C3 : lecture restreinte et authentification
 * récente ; un changement est une demande validée par une autre personne.
 */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll/employments/:employmentId/bank-accounts' })
export class BankAccountsController {
  constructor(private readonly banks: BankAccountsService) {}

  @Get()
  @TenantAccess('employee.record:read_restricted')
  @RecentAuth()
  @ApiOperation({ summary: 'Coordonnées bancaires du contrat (masquées) et demandes' })
  @ApiOkResponse({ schema: openApiSchema(z.array(bankAccountSchema)) })
  list(@Param('employmentId', uuid) employmentId: string) {
    return this.banks.list(employmentId);
  }

  @Post()
  @TenantAccess('payroll.bank:manage')
  @RecentAuth()
  @ApiOperation({
    summary: 'Demande de changement (utilisée après validation par une autre personne)',
  })
  @ApiCreatedResponse({ schema: openApiSchema(bankAccountSchema) })
  request(
    @Param('employmentId', uuid) employmentId: string,
    @Body({ schema: createBankAccountSchema }) body: z.output<typeof createBankAccountSchema>,
  ) {
    return this.banks.request(employmentId, body);
  }

  @Get(':id/number')
  @TenantAccess('employee.record:read_restricted')
  @RecentAuth()
  @ApiOperation({ summary: 'Numéro complet (contrôle contre le RIB fourni) — lecture journalisée' })
  @ApiOkResponse({ schema: openApiSchema(bankAccountNumberSchema) })
  number(@Param('employmentId', uuid) employmentId: string, @Param('id', uuid) id: string) {
    return this.banks.reveal(employmentId, id);
  }

  @Post(':id/validate')
  @HttpCode(200)
  @TenantAccess('payroll.bank:validate')
  @RecentAuth()
  @ApiOperation({ summary: 'Valide la demande : le compte devient celui des virements' })
  @ApiOkResponse({ schema: openApiSchema(bankAccountSchema) })
  validate(
    @Param('employmentId', uuid) employmentId: string,
    @Param('id', uuid) id: string,
    @Body({ schema: decideBankAccountSchema }) body: z.infer<typeof decideBankAccountSchema>,
  ) {
    return this.banks.validate(employmentId, id, body.comment);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @TenantAccess('payroll.bank:validate')
  @RecentAuth()
  @ApiOkResponse({ schema: openApiSchema(bankAccountSchema) })
  reject(
    @Param('employmentId', uuid) employmentId: string,
    @Param('id', uuid) id: string,
    @Body({ schema: rejectBankAccountSchema }) body: z.infer<typeof rejectBankAccountSchema>,
  ) {
    return this.banks.reject(employmentId, id, body.comment);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @TenantAccess('payroll.bank:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Retire sa propre demande, avant décision' })
  @ApiOkResponse({ schema: openApiSchema(bankAccountSchema) })
  cancel(@Param('employmentId', uuid) employmentId: string, @Param('id', uuid) id: string) {
    return this.banks.cancel(employmentId, id);
  }
}

/** Modèles d'export de paie (par pays ou société) et bibliothèque de modèles pré-remplis */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll/export-templates' })
export class PayrollExportTemplatesController {
  constructor(private readonly exports: PayrollExportsService) {}

  @Get()
  @TenantAccess()
  @ApiOperation({ summary: 'Modèles des pays de son périmètre' })
  @ApiOkResponse({ schema: openApiSchema(z.array(payrollExportTemplateSchema)) })
  list() {
    return this.exports.list();
  }

  @Get('library')
  @TenantAccess()
  @ApiOperation({ summary: 'Modèles pré-remplis (à vérifier avant usage)' })
  @ApiOkResponse({ schema: openApiSchema(z.array(payrollExportLibraryItemSchema)) })
  library() {
    return this.exports.library();
  }

  @Post()
  @TenantAccess('payroll.export:manage')
  @ApiCreatedResponse({ schema: openApiSchema(payrollExportTemplateSchema) })
  create(
    @Body({ schema: createPayrollExportTemplateSchema })
    body: z.output<typeof createPayrollExportTemplateSchema>,
  ) {
    return this.exports.create(body);
  }

  @Post('install')
  @TenantAccess('payroll.export:manage')
  @ApiOperation({ summary: 'Installe un modèle de la bibliothèque (copie modifiable)' })
  @ApiCreatedResponse({ schema: openApiSchema(payrollExportTemplateSchema) })
  install(
    @Body({ schema: installPayrollExportSchema }) body: z.output<typeof installPayrollExportSchema>,
  ) {
    return this.exports.install(body);
  }

  @Post('preview')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Aperçu sur données fictives : contenu du fichier et anomalies' })
  @ApiOkResponse({ schema: openApiSchema(previewResultSchema) })
  preview(
    @Body({ schema: previewPayrollExportSchema }) body: z.output<typeof previewPayrollExportSchema>,
  ) {
    return this.exports.preview(body);
  }

  @Put(':id')
  @TenantAccess('payroll.export:manage')
  @ApiOkResponse({ schema: openApiSchema(payrollExportTemplateSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updatePayrollExportTemplateSchema })
    body: z.output<typeof updatePayrollExportTemplateSchema>,
  ) {
    return this.exports.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @TenantAccess('payroll.export:manage')
  async remove(@Param('id', uuid) id: string) {
    await this.exports.remove(id);
  }
}

/** Fichiers de paie d'une période CLÔTURÉE : contrôle, production, journal */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll/periods/:id/exports' })
export class PayrollPeriodExportsController {
  constructor(private readonly exports: PayrollExportsService) {}

  @Get()
  @TenantAccess()
  @ApiOperation({ summary: 'Fichiers produits (empreinte SHA-256, auteur, nombre de lignes)' })
  @ApiOkResponse({ schema: openApiSchema(z.array(payrollExportLogSchema)) })
  history(@Param('id', uuid) id: string) {
    return this.exports.history(id);
  }

  @Post('check')
  @HttpCode(200)
  @TenantAccess('payroll.export:run')
  @RecentAuth()
  @ApiOperation({ summary: 'Contrôle avant production : anomalies bloquantes et avertissements' })
  @ApiOkResponse({ schema: openApiSchema(payrollExportCheckSchema) })
  check(
    @Param('id', uuid) id: string,
    @Body({ schema: runPayrollExportSchema }) body: z.infer<typeof runPayrollExportSchema>,
  ) {
    return this.exports.check(id, body);
  }

  @Post()
  @HttpCode(200)
  @TenantAccess('payroll.export:run')
  @RecentAuth()
  @ApiOperation({
    summary: 'Produit le fichier (refusé tant qu’une anomalie subsiste) — journalisé',
  })
  @ApiProduces('text/csv', 'text/plain', 'application/xml')
  async generate(
    @Param('id', uuid) id: string,
    @Body({ schema: runPayrollExportSchema }) body: z.infer<typeof runPayrollExportSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.exports.generate(id, body);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Export-Sha256', file.sha256);
    return new StreamableFile(file.content, { length: file.content.length });
  }
}
