import {
  createPayProfileSchema,
  createPayrollRuleSetSchema,
  createPayrollDraftSchema,
  installPayrollPackSchema,
  payProfileSchema,
  payrollCumulativeSchema,
  payrollPackSchema,
  payrollRuleSetSchema,
  payrollRulesFileSchema,
  payrollSimulationResultSchema,
  payrollSimulationSchema,
  payrollVersionDetailSchema,
  publishPayrollVersionSchema,
  updatePayrollDraftSchema,
  validatePayrollVersionSchema,
} from '@ghr/contracts';
import { Body, Controller, Delete, Get, HttpCode, Module, Param, Post, Put } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RecentAuth, RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { EmployeeModule } from '../employee/index.js';
import { BankAccountsService } from './bank-accounts.service.js';
import { FixedElementsController, PayItemsController } from './pay-items.controller.js';
import { FixedAmountsService } from './fixed-amounts.service.js';
import {
  BankAccountsController,
  PayrollExportTemplatesController,
  PayrollPeriodExportsController,
} from './payroll-exports.controller.js';
import { PayrollExportsService } from './payroll-exports.service.js';
import { MyPayslipsController, PayslipTemplatesController } from './payslips.controller.js';
import { PayslipTemplatesService } from './payslip-templates.service.js';
import { PayslipsService } from './payslips.service.js';
import { PayItemsService } from './pay-items.service.js';
import { PayProfilesService } from './pay-profiles.service.js';
import { PayrollCalculator } from './payroll-calculator.js';
import { PayrollPeriodsController } from './payroll-periods.controller.js';
import { PayrollCorrectionsController } from './payroll-corrections.controller.js';
import { PayrollCorrectionsService } from './payroll-corrections.service.js';
import { PayrollDeclarationsController } from './payroll-declarations.controller.js';
import { PayrollDeclarationsService } from './payroll-declarations.service.js';
import { PayrollFiguresService } from './payroll-figures.service.js';
import { PayrollOvertimeService } from './payroll-overtime.service.js';
import { PayrollPeriodsService } from './payroll-periods.service.js';
import { PayrollRunner } from './payroll-runner.js';
import { PayrollRulesService } from './payroll-rules.service.js';
import { PayrollSimulationService } from './payroll-simulation.service.js';

const uuid = { schema: z.uuid() };

/** Règles de paie : packs pays, versions, publication, validation par l'expert (ADR-062) */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll' })
export class PayrollRulesController {
  constructor(private readonly rules: PayrollRulesService) {}

  @Get('packs')
  @TenantAccess('payroll.rules:read')
  @ApiOperation({ summary: 'Packs pays disponibles (pré-remplis, à valider)' })
  @ApiOkResponse({ schema: openApiSchema(z.array(payrollPackSchema)) })
  packs() {
    return this.rules.packs();
  }

  @Post('packs/install')
  @TenantAccess('payroll.rules:manage')
  @ApiOperation({ summary: 'Installe un pack pays : jeu de règles + premier brouillon' })
  @ApiCreatedResponse({ schema: openApiSchema(payrollVersionDetailSchema) })
  install(
    @Body({ schema: installPayrollPackSchema }) body: z.infer<typeof installPayrollPackSchema>,
  ) {
    return this.rules.installPack(body);
  }

  @Post('rule-sets')
  @TenantAccess('payroll.rules:manage')
  @ApiOperation({
    summary:
      'Crée le jeu de règles d’un pays sans pack : socle vide, copie d’une version ou fichier',
  })
  @ApiCreatedResponse({ schema: openApiSchema(payrollVersionDetailSchema) })
  createRuleSet(
    @Body({ schema: createPayrollRuleSetSchema }) body: z.infer<typeof createPayrollRuleSetSchema>,
  ) {
    return this.rules.createRuleSet(body);
  }

  @Get('versions/:id/export')
  @TenantAccess('payroll.rules:read')
  @ApiOperation({ summary: 'Fichier d’échange d’une version (réutilisation, revue)' })
  @ApiOkResponse({ schema: openApiSchema(payrollRulesFileSchema) })
  exportVersion(@Param('id', uuid) id: string) {
    return this.rules.exportVersion(id);
  }

  @Get('rule-sets')
  @TenantAccess('payroll.rules:read')
  @ApiOkResponse({ schema: openApiSchema(z.array(payrollRuleSetSchema)) })
  ruleSets() {
    return this.rules.ruleSets();
  }

  @Post('rule-sets/:id/drafts')
  @TenantAccess('payroll.rules:manage')
  @ApiOperation({ summary: 'Nouveau brouillon, copie d’une version (défaut : dernière publiée)' })
  @ApiCreatedResponse({ schema: openApiSchema(payrollVersionDetailSchema) })
  createDraft(
    @Param('id', uuid) id: string,
    @Body({ schema: createPayrollDraftSchema }) body: z.infer<typeof createPayrollDraftSchema>,
  ) {
    return this.rules.createDraft(id, body);
  }

  @Get('versions/:id')
  @TenantAccess('payroll.rules:read')
  @ApiOperation({ summary: 'Contenu d’une version et ses anomalies (vide : publiable)' })
  @ApiOkResponse({ schema: openApiSchema(payrollVersionDetailSchema) })
  version(@Param('id', uuid) id: string) {
    return this.rules.version(id);
  }

  @Put('versions/:id')
  @TenantAccess('payroll.rules:manage')
  @ApiOperation({ summary: 'Modifie un brouillon (verrouillage optimiste)' })
  @ApiOkResponse({ schema: openApiSchema(payrollVersionDetailSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updatePayrollDraftSchema }) body: z.infer<typeof updatePayrollDraftSchema>,
  ) {
    return this.rules.updateDraft(id, body);
  }

  @Delete('versions/:id')
  @HttpCode(204)
  @TenantAccess('payroll.rules:manage')
  async remove(@Param('id', uuid) id: string) {
    await this.rules.deleteDraft(id);
  }

  @Post('versions/:id/publish')
  @HttpCode(200)
  @TenantAccess('payroll.rules:manage')
  @ApiOperation({
    summary: 'Publie un brouillon (contrôle complet) ; remplace la version de même date d’effet',
  })
  @ApiOkResponse({ schema: openApiSchema(payrollVersionDetailSchema) })
  publish(
    @Param('id', uuid) id: string,
    @Body({ schema: publishPayrollVersionSchema })
    body: z.infer<typeof publishPayrollVersionSchema>,
  ) {
    return this.rules.publish(id, body.version);
  }

  @Post('versions/:id/validate')
  @HttpCode(200)
  @TenantAccess('payroll.rules:validate')
  @RecentAuth()
  @ApiOperation({
    summary: 'Validation par l’expert paie (ni publieur ni auteur) : condition d’une paie réelle',
  })
  @ApiOkResponse({ schema: openApiSchema(payrollVersionDetailSchema) })
  validate(
    @Param('id', uuid) id: string,
    @Body({ schema: validatePayrollVersionSchema })
    body: z.infer<typeof validatePayrollVersionSchema>,
  ) {
    return this.rules.validate(id, body);
  }
}

/** Simulation d'un bulletin et éléments de paie du dossier (ADR-062) */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll' })
export class PayrollController {
  constructor(
    private readonly simulation: PayrollSimulationService,
    private readonly profiles: PayProfilesService,
    private readonly periods: PayrollPeriodsService,
  ) {}

  @Post('simulations')
  @HttpCode(200)
  @TenantAccess('payroll.simulation:run')
  @ApiOperation({
    summary: 'Bulletin simulé, expliqué ligne à ligne (rien n’est enregistré)',
  })
  @ApiOkResponse({ schema: openApiSchema(payrollSimulationResultSchema) })
  simulate(
    @Body({ schema: payrollSimulationSchema }) body: z.infer<typeof payrollSimulationSchema>,
  ) {
    return this.simulation.simulate(body);
  }

  @Get('employments/:employmentId/cumulatives')
  @TenantAccess('employee.record:read_restricted')
  @RecentAuth()
  @ApiOperation({ summary: 'Cumuls annuels du contrat (périodes clôturées, C3 : journalisé)' })
  @ApiOkResponse({ schema: openApiSchema(z.array(payrollCumulativeSchema)) })
  cumulatives(@Param('employmentId', uuid) employmentId: string) {
    return this.periods.cumulatives(employmentId);
  }

  @Get('employments/:employmentId/pay-profiles')
  @TenantAccess('employee.record:read_restricted')
  @RecentAuth()
  @ApiOperation({ summary: 'Éléments de paie du contrat (C3) : ré-authentification, journalisé' })
  @ApiOkResponse({ schema: openApiSchema(z.array(payProfileSchema)) })
  profilesOf(@Param('employmentId', uuid) employmentId: string) {
    return this.profiles.list(employmentId);
  }

  @Post('employments/:employmentId/pay-profiles')
  @TenantAccess('payroll.profile:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Nouvelle situation de paie datée (clôt la précédente)' })
  @ApiCreatedResponse({ schema: openApiSchema(payProfileSchema) })
  createProfile(
    @Param('employmentId', uuid) employmentId: string,
    @Body({ schema: createPayProfileSchema }) body: z.infer<typeof createPayProfileSchema>,
  ) {
    return this.profiles.create(employmentId, body);
  }

  @Delete('employments/:employmentId/pay-profiles/:id')
  @HttpCode(204)
  @TenantAccess('payroll.profile:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Supprime la dernière situation (correction) et rouvre la précédente' })
  async removeProfile(
    @Param('employmentId', uuid) employmentId: string,
    @Param('id', uuid) id: string,
  ) {
    await this.profiles.remove(employmentId, id);
  }
}

@Module({
  imports: [EmployeeModule],
  controllers: [
    PayrollRulesController,
    PayrollController,
    PayrollPeriodsController,
    PayrollCorrectionsController,
    PayrollDeclarationsController,
    PayItemsController,
    FixedElementsController,
    PayslipTemplatesController,
    MyPayslipsController,
    BankAccountsController,
    PayrollExportTemplatesController,
    PayrollPeriodExportsController,
  ],
  providers: [
    PayrollRulesService,
    PayrollSimulationService,
    PayProfilesService,
    PayItemsService,
    FixedAmountsService,
    PayslipTemplatesService,
    PayslipsService,
    PayrollCalculator,
    PayrollRunner,
    PayrollPeriodsService,
    PayrollOvertimeService,
    PayrollCorrectionsService,
    PayrollDeclarationsService,
    BankAccountsService,
    PayrollExportsService,
    PayrollFiguresService,
  ],
  exports: [PayrollFiguresService, PayProfilesService, PayItemsService, BankAccountsService],
})
export class PayrollModule {}

export { type PayrollMonthFigure, PayrollFiguresService } from './payroll-figures.service.js';
export { PayProfilesService } from './pay-profiles.service.js';
export { PayItemsService } from './pay-items.service.js';
export { BankAccountsService } from './bank-accounts.service.js';
