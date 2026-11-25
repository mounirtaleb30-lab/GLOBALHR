import {
  closePayrollPeriodSchema,
  createPayrollPeriodSchema,
  payrollPeriodEmployeeSchema,
  payrollPeriodSchema,
  payrollResultDetailSchema,
  payrollResultSchema,
  payrollOvertimeImportSchema,
  payrollOvertimeSchema,
  payrollRunSchema,
  setPayrollVariablesSchema,
} from '@ghr/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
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
import { PayrollOvertimeService } from './payroll-overtime.service.js';
import { PayrollPeriodsService } from './payroll-periods.service.js';
import { sendPdf } from './payslips.controller.js';

const uuid = { schema: z.uuid() };

/**
 * Paie réelle (ADR-063) : périodes, variables du mois, calculs par lots, résultats et clôture.
 * Lecture : préparateur (`payroll.period:manage`) ou valideur (`payroll.period:close`), dans
 * le périmètre de la société ; montants C3 : lecture restreinte du dossier en plus.
 */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll/periods' })
export class PayrollPeriodsController {
  constructor(
    private readonly periods: PayrollPeriodsService,
    private readonly overtime: PayrollOvertimeService,
  ) {}

  @Get()
  @TenantAccess()
  @ApiOkResponse({ schema: openApiSchema(z.array(payrollPeriodSchema)) })
  list() {
    return this.periods.list();
  }

  @Post()
  @TenantAccess('payroll.period:manage')
  @ApiOperation({ summary: 'Ouvre la période de paie d’une société pour un mois' })
  @ApiCreatedResponse({ schema: openApiSchema(payrollPeriodSchema) })
  create(
    @Body({ schema: createPayrollPeriodSchema }) body: z.infer<typeof createPayrollPeriodSchema>,
  ) {
    return this.periods.create(body);
  }

  @Get(':id')
  @TenantAccess()
  @ApiOkResponse({ schema: openApiSchema(payrollPeriodSchema) })
  detail(@Param('id', uuid) id: string) {
    return this.periods.detail(id);
  }

  @Get(':id/employees')
  @TenantAccess()
  @ApiOperation({
    summary: 'Contrats de la période, variables saisies (C3 lisibles), état du calcul',
  })
  @ApiOkResponse({ schema: openApiSchema(z.array(payrollPeriodEmployeeSchema)) })
  employees(@Param('id', uuid) id: string) {
    return this.periods.employees(id);
  }

  @Put(':id/variables')
  @TenantAccess('payroll.period:manage')
  @ApiOperation({ summary: 'Variables du mois d’un contrat (chiffrées) ; null efface' })
  @ApiOkResponse({ schema: openApiSchema(z.record(z.string(), z.string())) })
  setVariables(
    @Param('id', uuid) id: string,
    @Body({ schema: setPayrollVariablesSchema }) body: z.infer<typeof setPayrollVariablesSchema>,
  ) {
    return this.periods.setVariables(id, body);
  }

  @Post(':id/runs')
  @TenantAccess('payroll.period:manage')
  @ApiOperation({ summary: 'Lance le calcul de la période (par lots, en arrière-plan)' })
  @ApiCreatedResponse({ schema: openApiSchema(payrollRunSchema) })
  launch(@Param('id', uuid) id: string) {
    return this.periods.launch(id);
  }

  @Get(':id/runs')
  @TenantAccess()
  @ApiOkResponse({ schema: openApiSchema(z.array(payrollRunSchema)) })
  runs(@Param('id', uuid) id: string) {
    return this.periods.runs(id);
  }

  @Get(':id/results')
  @TenantAccess()
  @RecentAuth()
  @ApiOperation({ summary: 'Résultats du dernier calcul (montants C3 : journalisé)' })
  @ApiOkResponse({ schema: openApiSchema(z.array(payrollResultSchema)) })
  results(@Param('id', uuid) id: string) {
    return this.periods.results(id);
  }

  @Get(':id/results/:resultId')
  @TenantAccess()
  @RecentAuth()
  @ApiOperation({ summary: 'Bulletin calculé, expliqué ligne à ligne, origine des entrées' })
  @ApiOkResponse({ schema: openApiSchema(payrollResultDetailSchema) })
  result(@Param('id', uuid) id: string, @Param('resultId', uuid) resultId: string) {
    return this.periods.result(id, resultId);
  }

  @Get(':id/results/:resultId/payslip')
  @TenantAccess()
  @RecentAuth()
  @ApiOperation({
    summary: 'Bulletin PDF (PROVISOIRE avant la clôture) — lecture C3 journalisée',
  })
  @ApiProduces('application/pdf')
  async payslip(
    @Param('id', uuid) id: string,
    @Param('resultId', uuid) resultId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { pdf, filename } = await this.periods.payslipPdf(id, resultId);
    return sendPdf(res, pdf, filename);
  }

  @Post(':id/close')
  @HttpCode(200)
  @TenantAccess('payroll.period:close')
  @RecentAuth()
  @ApiOperation({
    summary:
      'Clôture : dernier calcul complet et à jour, règles validées, autre personne que le préparateur',
  })
  @ApiOkResponse({ schema: openApiSchema(payrollPeriodSchema) })
  close(
    @Param('id', uuid) id: string,
    @Body({ schema: closePayrollPeriodSchema }) body: z.infer<typeof closePayrollPeriodSchema>,
  ) {
    return this.periods.close(id, body.runId);
  }

  @Get(':id/overtime')
  @TenantAccess('payroll.period:manage')
  @ApiOperation({
    summary: 'Heures supplémentaires validées en paiement rattachées au mois (ADR-074)',
  })
  @ApiOkResponse({ schema: openApiSchema(payrollOvertimeSchema) })
  overtimeSummary(@Param('id', uuid) id: string) {
    return this.overtime.summary(id);
  }

  @Post(':id/overtime')
  @HttpCode(200)
  @TenantAccess('payroll.period:manage')
  @ApiOperation({
    summary: 'Envoyer les heures supplémentaires validées dans les variables de la période',
  })
  @ApiOkResponse({ schema: openApiSchema(payrollOvertimeImportSchema) })
  transferOvertime(@Param('id', uuid) id: string) {
    return this.overtime.transfer(id);
  }
}
