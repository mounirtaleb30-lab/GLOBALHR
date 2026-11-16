import {
  createPayslipTemplateSchema,
  myPayslipSchema,
  payslipTemplateSchema,
  previewPayslipSchema,
  updatePayslipTemplateSchema,
} from '@ghr/contracts';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { PayslipTemplatesService } from './payslip-templates.service.js';
import { PayslipsService } from './payslips.service.js';
import { sendPdf } from '../../core/pdf/send-pdf.js';

const uuid = { schema: z.uuid() };

/** Bulletin PDF : jamais mis en cache, type fixe, aucun contenu actif, en pièce jointe */
export { sendPdf };

/** Modèles de bulletin par pays ou par société (ADR-064) */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll/payslip-templates' })
export class PayslipTemplatesController {
  constructor(private readonly templates: PayslipTemplatesService) {}

  @Get()
  @TenantAccess('payroll.rules:read')
  @ApiOkResponse({ schema: openApiSchema(z.array(payslipTemplateSchema)) })
  list() {
    return this.templates.list();
  }

  @Post()
  @TenantAccess('payroll.rules:manage')
  @ApiOperation({ summary: 'Modèle de bulletin d’un pays, ou propre à une société' })
  @ApiCreatedResponse({ schema: openApiSchema(payslipTemplateSchema) })
  create(
    @Body({ schema: createPayslipTemplateSchema })
    body: z.infer<typeof createPayslipTemplateSchema>,
  ) {
    return this.templates.create(body);
  }

  @Put(':id')
  @TenantAccess('payroll.rules:manage')
  @ApiOkResponse({ schema: openApiSchema(payslipTemplateSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updatePayslipTemplateSchema })
    body: z.infer<typeof updatePayslipTemplateSchema>,
  ) {
    return this.templates.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @TenantAccess('payroll.rules:manage')
  async remove(@Param('id', uuid) id: string) {
    await this.templates.remove(id);
  }

  @Post('preview')
  @HttpCode(200)
  @TenantAccess('payroll.rules:read')
  @ApiOperation({ summary: 'Aperçu PDF d’un modèle avec des données fictives' })
  @ApiProduces('application/pdf')
  async preview(
    @Body({ schema: previewPayslipSchema }) body: z.infer<typeof previewPayslipSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendPdf(res, await this.templates.preview(body), 'apercu-bulletin.pdf');
  }
}

/** Espace du collaborateur : ses bulletins des périodes clôturées */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'account/payslips' })
export class MyPayslipsController {
  constructor(private readonly payslips: PayslipsService) {}

  @Get()
  @TenantAccess('payroll.payslip:read')
  @ApiOkResponse({ schema: openApiSchema(z.array(myPayslipSchema)) })
  mine() {
    return this.payslips.mine();
  }

  @Get(':resultId/pdf')
  @TenantAccess('payroll.payslip:read')
  @ApiOperation({ summary: 'Mon bulletin PDF (période clôturée) — téléchargement journalisé' })
  @ApiProduces('application/pdf')
  async pdf(@Param('resultId', uuid) resultId: string, @Res({ passthrough: true }) res: Response) {
    const { pdf, filename } = await this.payslips.minePdf(resultId);
    return sendPdf(res, pdf, filename);
  }
}
