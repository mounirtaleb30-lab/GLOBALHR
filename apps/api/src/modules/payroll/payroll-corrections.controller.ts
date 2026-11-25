import {
  CORRECTION_STATUSES,
  REOPENING_STATUSES,
  decideCorrectionSchema,
  decideReopeningSchema,
  decideRetroSchema,
  detectRetrosResultSchema,
  payrollCorrectionSchema,
  payrollReopeningSchema,
  payrollRetroSchema,
  payrollSettingsSchema,
  requestCorrectionSchema,
  requestReopeningSchema,
  updatePayrollSettingsSchema,
} from '@ghr/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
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
import { PayrollCorrectionsService } from './payroll-corrections.service.js';
import { PayslipsService } from './payslips.service.js';
import { sendPdf } from './payslips.controller.js';

const uuid = { schema: z.uuid() };
const ok = (schema: z.ZodType) => ({ schema: openApiSchema(schema) });
type Out<T extends z.ZodType> = z.output<T>;
const MANAGE = 'payroll.period:manage' as const;
const CLOSE = 'payroll.period:close' as const;
const correctionsQuery = z.object({
  status: z.enum(CORRECTION_STATUSES).optional(),
  periodId: z.uuid().optional(),
});
const reopeningsQuery = z.object({
  status: z.enum(REOPENING_STATUSES).optional(),
  periodId: z.uuid().optional(),
});

/**
 * Rappels et corrections de paie (ADR-075). Rappels : préparateur de la période. Corrections et
 * réouvertures : demandées par le préparateur, décidées par un valideur (autre personne,
 * authentification récente).
 */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll' })
export class PayrollCorrectionsController {
  constructor(
    private readonly corrections: PayrollCorrectionsService,
    private readonly payslips: PayslipsService,
  ) {}

  @Get('settings')
  @TenantAccess('payroll.rules:read')
  @ApiOkResponse(ok(payrollSettingsSchema))
  settings() {
    return this.corrections.settings();
  }

  @Put('settings')
  @TenantAccess('payroll.rules:manage')
  @ApiOperation({ summary: 'Profondeur des rappels (mois clôturés recalculés au plus)' })
  @ApiOkResponse(ok(payrollSettingsSchema))
  updateSettings(
    @Body({ schema: updatePayrollSettingsSchema }) body: Out<typeof updatePayrollSettingsSchema>,
  ) {
    return this.corrections.updateSettings(body);
  }

  @Post('periods/:id/retros/detect')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary: 'Détecte les rappels : mois clôturés dont les données ont changé, écart recalculé',
  })
  @ApiOkResponse(ok(detectRetrosResultSchema))
  detect(@Param('id', uuid) id: string) {
    return this.corrections.detect(id);
  }

  @Get('periods/:id/retros')
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(z.array(payrollRetroSchema)))
  retros(@Param('id', uuid) id: string) {
    return this.corrections.retros(id);
  }

  @Post('retros/:id/decide')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Inclure un rappel dans le calcul de la période, ou l’écarter (motif)' })
  @ApiOkResponse(ok(z.array(payrollRetroSchema)))
  decideRetro(
    @Param('id', uuid) id: string,
    @Body({ schema: decideRetroSchema }) body: Out<typeof decideRetroSchema>,
  ) {
    return this.corrections.decideRetro(id, body);
  }

  @Post('periods/:id/corrections')
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary: 'Demande de bulletin rectificatif ou d’annulation d’un bulletin d’un mois clôturé',
  })
  @ApiCreatedResponse(ok(payrollCorrectionSchema))
  requestCorrection(
    @Param('id', uuid) id: string,
    @Body({ schema: requestCorrectionSchema }) body: Out<typeof requestCorrectionSchema>,
  ) {
    return this.corrections.requestCorrection(id, body);
  }

  @Get('corrections')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(payrollCorrectionSchema)))
  correctionsList(@Query({ schema: correctionsQuery }) q: Out<typeof correctionsQuery>) {
    return this.corrections.corrections(q);
  }

  @Post('corrections/:id/decide')
  @HttpCode(200)
  @TenantAccess(CLOSE)
  @RecentAuth()
  @ApiOperation({ summary: 'Décision (autre personne que le demandeur) : cumuls corrigés' })
  @ApiOkResponse(ok(payrollCorrectionSchema))
  decideCorrection(
    @Param('id', uuid) id: string,
    @Body({ schema: decideCorrectionSchema }) body: Out<typeof decideCorrectionSchema>,
  ) {
    return this.corrections.decideCorrection(id, body);
  }

  @Get('corrections/:id/payslip')
  @TenantAccess()
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Bulletin rectificatif (PDF ; « PROVISOIRE » avant la décision)' })
  async correctedPayslip(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    const { pdf, filename } = await this.payslips.correctedPdf(id, false);
    return sendPdf(res, pdf, filename);
  }

  @Post('periods/:id/reopenings')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Demande de réouverture d’une période clôturée (motif)' })
  @ApiCreatedResponse(ok(payrollReopeningSchema))
  requestReopening(
    @Param('id', uuid) id: string,
    @Body({ schema: requestReopeningSchema }) body: Out<typeof requestReopeningSchema>,
  ) {
    return this.corrections.requestReopening(id, body.reason);
  }

  @Get('reopenings')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(payrollReopeningSchema)))
  reopenings(@Query({ schema: reopeningsQuery }) q: Out<typeof reopeningsQuery>) {
    return this.corrections.reopenings(q);
  }

  @Post('reopenings/:id/decide')
  @HttpCode(200)
  @TenantAccess(CLOSE)
  @RecentAuth()
  @ApiOperation({
    summary: 'Décision (autre personne que le demandeur) : cumuls retirés, période rouverte',
  })
  @ApiOkResponse(ok(payrollReopeningSchema))
  decideReopening(
    @Param('id', uuid) id: string,
    @Body({ schema: decideReopeningSchema }) body: Out<typeof decideReopeningSchema>,
  ) {
    return this.corrections.decideReopening(id, body);
  }
}
