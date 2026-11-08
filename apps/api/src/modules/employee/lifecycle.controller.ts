import {
  OFFBOARDING_TASKS,
  amendContractSchema,
  contractTypeSchema,
  createContractSchema,
  createContractTypeSchema,
  createMovementSchema,
  createTerminationReasonSchema,
  createTerminationSchema,
  deadlineSchema,
  deadlinesQuerySchema,
  employeeDetailSchema,
  renewContractSchema,
  terminationReasonSchema,
  updateContractTypeSchema,
  updateTerminationReasonSchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { LifecycleService } from './lifecycle.service.js';
import { MovementsService } from './movements.service.js';

const uuid = { schema: z.uuid() };
const detail = { schema: openApiSchema(employeeDetailSchema) };
const taskBody = z.strictObject({ done: z.boolean() });

/**
 * Cycle de vie de l'emploi (ADR-054). Déclaré AVANT le contrôleur des dossiers : la route
 * `GET /employees/deadlines` doit passer avant `GET /employees/:id`.
 */
@ApiTags('employees')
@Controller({ path: 'employees' })
export class EmployeeLifecycleController {
  constructor(
    private readonly lifecycle: LifecycleService,
    private readonly movements: MovementsService,
  ) {}

  @Get('deadlines')
  @TenantAccess('employee.record:read')
  @ApiOperation({ summary: 'Échéances à venir : fins de contrat à durée déterminée, fins d’essai' })
  @ApiOkResponse({ schema: openApiSchema(z.array(deadlineSchema)) })
  deadlines(@Query({ schema: deadlinesQuerySchema }) query: z.infer<typeof deadlinesQuerySchema>) {
    return this.lifecycle.deadlines(query.days);
  }

  // ---- Contrats ---------------------------------------------------------------
  @Post('employments/:employmentId/contracts')
  @TenantAccess('employee.record:manage')
  @ApiCreatedResponse(detail)
  createContract(
    @Param('employmentId', uuid) employmentId: string,
    @Body({ schema: createContractSchema }) body: z.infer<typeof createContractSchema>,
  ) {
    return this.lifecycle.createContract(employmentId, body);
  }

  @Post('contracts/:id/amendments')
  @TenantAccess('employee.record:manage')
  @ApiOperation({ summary: 'Avenant : prolongation, période d’essai, autre (tracé, ajout seul)' })
  @ApiCreatedResponse(detail)
  amend(
    @Param('id', uuid) id: string,
    @Body({ schema: amendContractSchema }) body: z.infer<typeof amendContractSchema>,
  ) {
    return this.lifecycle.amendContract(id, body);
  }

  @Post('contracts/:id/renewal')
  @TenantAccess('employee.record:manage')
  @ApiOperation({ summary: 'Renouvellement : nouveau contrat commençant à la fin du précédent' })
  @ApiCreatedResponse(detail)
  renew(
    @Param('id', uuid) id: string,
    @Body({ schema: renewContractSchema }) body: z.infer<typeof renewContractSchema>,
  ) {
    return this.lifecycle.renewContract(id, body);
  }

  @Post('contracts/:id/cancel')
  @HttpCode(200)
  @TenantAccess('employee.record:manage')
  @ApiOkResponse(detail)
  cancelContract(@Param('id', uuid) id: string) {
    return this.lifecycle.cancelContract(id);
  }

  // ---- Départs ----------------------------------------------------------------
  @Post('employments/:employmentId/termination')
  @TenantAccess('employee.record:manage')
  @ApiOperation({
    summary:
      'Départ : fin datée de l’emploi, des affectations et des contrats ; accès retirés à la date',
  })
  @ApiCreatedResponse(detail)
  terminate(
    @Param('employmentId', uuid) employmentId: string,
    @Body({ schema: createTerminationSchema }) body: z.infer<typeof createTerminationSchema>,
  ) {
    return this.lifecycle.terminate(employmentId, body);
  }

  @Post('terminations/:id/cancel')
  @HttpCode(200)
  @TenantAccess('employee.record:manage')
  @ApiOkResponse(detail)
  cancelTermination(@Param('id', uuid) id: string) {
    return this.lifecycle.cancelTermination(id);
  }

  @Put('terminations/:id/tasks/:code')
  @TenantAccess('employee.record:manage')
  @ApiOkResponse(detail)
  setTask(
    @Param('id', uuid) id: string,
    @Param('code', { schema: z.enum(OFFBOARDING_TASKS) }) code: (typeof OFFBOARDING_TASKS)[number],
    @Body({ schema: taskBody }) body: z.infer<typeof taskBody>,
  ) {
    return this.lifecycle.setTask(id, code, body.done);
  }

  // ---- Mouvements -------------------------------------------------------------
  @Post('employments/:employmentId/movements')
  @TenantAccess('employee.movement:request')
  @ApiOperation({ summary: 'Demande de mouvement daté (soumise au workflow s’il est actif)' })
  @ApiCreatedResponse(detail)
  requestMovement(
    @Param('employmentId', uuid) employmentId: string,
    @Body({ schema: createMovementSchema }) body: z.infer<typeof createMovementSchema>,
  ) {
    return this.movements.create(employmentId, body);
  }

  @Delete('movements/:id')
  @TenantAccess('employee.movement:request')
  @ApiOperation({ summary: 'Retire une demande en attente de validation' })
  @ApiOkResponse(detail)
  cancelMovement(@Param('id', uuid) id: string) {
    return this.movements.cancel(id);
  }
}

/** Référentiels du dossier : types de contrat, motifs de départ */
@ApiTags('employees')
@Controller({ path: 'employee-settings' })
export class EmployeeSettingsController {
  constructor(private readonly lifecycle: LifecycleService) {}

  @Get('contract-types')
  @TenantAccess('employee.record:read')
  @ApiOkResponse({ schema: openApiSchema(z.array(contractTypeSchema)) })
  contractTypes() {
    return this.lifecycle.contractTypes();
  }

  @Post('contract-types')
  @TenantAccess('employee.settings:manage')
  @ApiCreatedResponse({ schema: openApiSchema(contractTypeSchema) })
  createContractType(
    @Body({ schema: createContractTypeSchema }) body: z.infer<typeof createContractTypeSchema>,
  ) {
    return this.lifecycle.createContractType(body);
  }

  @Patch('contract-types/:id')
  @TenantAccess('employee.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(contractTypeSchema) })
  updateContractType(
    @Param('id', uuid) id: string,
    @Body({ schema: updateContractTypeSchema }) body: z.infer<typeof updateContractTypeSchema>,
  ) {
    return this.lifecycle.updateContractType(id, body);
  }

  @Get('termination-reasons')
  @TenantAccess('employee.record:read')
  @ApiOkResponse({ schema: openApiSchema(z.array(terminationReasonSchema)) })
  terminationReasons() {
    return this.lifecycle.terminationReasons();
  }

  @Post('termination-reasons')
  @TenantAccess('employee.settings:manage')
  @ApiCreatedResponse({ schema: openApiSchema(terminationReasonSchema) })
  createTerminationReason(
    @Body({ schema: createTerminationReasonSchema })
    body: z.infer<typeof createTerminationReasonSchema>,
  ) {
    return this.lifecycle.createTerminationReason(body);
  }

  @Patch('termination-reasons/:id')
  @TenantAccess('employee.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(terminationReasonSchema) })
  updateTerminationReason(
    @Param('id', uuid) id: string,
    @Body({ schema: updateTerminationReasonSchema })
    body: z.infer<typeof updateTerminationReasonSchema>,
  ) {
    return this.lifecycle.updateTerminationReason(id, body);
  }
}
