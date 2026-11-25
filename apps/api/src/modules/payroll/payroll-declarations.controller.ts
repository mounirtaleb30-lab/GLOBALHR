import {
  declarationCalendarSchema,
  declarationSettingsSchema,
  declarationsQuerySchema,
  fileDeclarationSchema,
  payDeclarationSchema,
  payrollDeclarationSchema,
  preestablishedUploadSchema,
  prepareDeclarationSchema,
  updateDeclarationSettingsSchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { PayrollDeclarationsService } from './payroll-declarations.service.js';

const uuid = { schema: z.uuid() };
const ok = (schema: z.ZodType) => ({ schema: openApiSchema(schema) });
type Out<T extends z.ZodType> = z.output<T>;
const MANAGE = 'payroll.declaration:manage' as const;

/** Déclarations sociales et fiscales (ADR-076) : /api/v1/payroll/declarations */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll/declarations' })
export class PayrollDeclarationsController {
  constructor(private readonly declarations: PayrollDeclarationsService) {}

  @Get('settings')
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(declarationSettingsSchema))
  settings() {
    return this.declarations.settings();
  }

  @Put('settings')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Échéances, relances, modèles de fichiers, préétabli CNSS, rubriques' })
  @ApiOkResponse(ok(declarationSettingsSchema))
  updateSettings(
    @Body({ schema: updateDeclarationSettingsSchema })
    body: Out<typeof updateDeclarationSettingsSchema>,
  ) {
    return this.declarations.updateSettings(body);
  }

  @Get('calendar')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Échéancier : déclarations attendues de l’année et leur état' })
  @ApiOkResponse(ok(declarationCalendarSchema))
  calendar(@Query({ schema: declarationsQuerySchema }) q: Out<typeof declarationsQuerySchema>) {
    return this.declarations.calendar(q);
  }

  @Get()
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(z.array(payrollDeclarationSchema)))
  list(@Query({ schema: declarationsQuerySchema }) q: Out<typeof declarationsQuerySchema>) {
    return this.declarations.list(q);
  }

  @Post()
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary: 'Préparer (ou recalculer) une déclaration : montants, contrôles, fichier',
  })
  @ApiOkResponse(ok(payrollDeclarationSchema))
  prepare(@Body({ schema: prepareDeclarationSchema }) body: Out<typeof prepareDeclarationSchema>) {
    return this.declarations.prepare(body);
  }

  @Get(':id')
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(payrollDeclarationSchema))
  get(@Param('id', uuid) id: string) {
    return this.declarations.get(id);
  }

  @Post(':id/preestablished')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Fichier préétabli de la CNSS : rapprochement avec les salariés payés' })
  @ApiOkResponse(ok(payrollDeclarationSchema))
  preestablished(
    @Param('id', uuid) id: string,
    @Body({ schema: preestablishedUploadSchema }) body: Out<typeof preestablishedUploadSchema>,
  ) {
    return this.declarations.uploadPreestablished(id, body.content);
  }

  @Post(':id/file')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Déclaration déposée : référence et date du dépôt' })
  @ApiOkResponse(ok(payrollDeclarationSchema))
  file(
    @Param('id', uuid) id: string,
    @Body({ schema: fileDeclarationSchema }) body: Out<typeof fileDeclarationSchema>,
  ) {
    return this.declarations.file(id, body);
  }

  @Post(':id/pay')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Paiement enregistré : référence, date, montant' })
  @ApiOkResponse(ok(payrollDeclarationSchema))
  pay(
    @Param('id', uuid) id: string,
    @Body({ schema: payDeclarationSchema }) body: Out<typeof payDeclarationSchema>,
  ) {
    return this.declarations.pay(id, body);
  }

  @Post(':id/amend')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Rectificative d’une déclaration déposée dont les données ont changé' })
  @ApiOkResponse(ok(payrollDeclarationSchema))
  amend(@Param('id', uuid) id: string) {
    return this.declarations.amend(id);
  }

  @Get(':id/download')
  @TenantAccess(MANAGE)
  @ApiProduces('application/xml', 'text/csv', 'text/plain')
  @ApiOperation({
    summary: 'Fichier de la déclaration, régénéré à l’identique (téléchargement journalisé)',
  })
  async download(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    const file = await this.declarations.download(id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.fileName.replace(/[^\w.-]/g, '_')}"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(file.content, { length: file.content.length });
  }
}
