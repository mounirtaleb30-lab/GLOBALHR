import {
  changeAssignmentSchema,
  changePersonalInfoSchema,
  createIdentityDocumentSchema,
  employeeDetailSchema,
  employeeListQuerySchema,
  employeeNumberSettingsSchema,
  employeeSummarySchema,
  hireEmployeeSchema,
  pageOf,
  unitMembersSchema,
  updateEmployeeSchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RecentAuth, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { BuilderModule } from '../builder/index.js';
import { WorkflowModule } from '../workflow/index.js';
import { EmployeesService } from './employees.service.js';
import { DocumentTypesController, EmployeeDocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { EmployeeLifecycleController, EmployeeSettingsController } from './lifecycle.controller.js';
import { LifecycleService } from './lifecycle.service.js';
import { MovementsService } from './movements.service.js';

const uuid = { schema: z.uuid() };
const membersQuery = z.object({ date: z.iso.date().optional() });

/** Dossier collaborateur (T5-03 / T5-04, ADR-053) : /api/v1/employees */
@ApiTags('employees')
@Controller({ path: 'employees' })
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  @TenantAccess('employee.record:read')
  @ApiOperation({ summary: 'Collaborateurs du périmètre (recherche, filtres, pagination)' })
  @ApiOkResponse({ schema: openApiSchema(pageOf(employeeSummarySchema)) })
  list(@Query({ schema: employeeListQuerySchema }) query: z.infer<typeof employeeListQuerySchema>) {
    return this.employees.list(query);
  }

  @Get(':id')
  @TenantAccess('employee.record:read')
  @ApiOperation({ summary: 'Dossier (champs C2 / C3 présents selon les droits sur CE dossier)' })
  @ApiOkResponse({ schema: openApiSchema(employeeDetailSchema) })
  detail(@Param('id', uuid) id: string) {
    return this.employees.detail(id);
  }

  @Post()
  @TenantAccess('employee.record:manage')
  @ApiOperation({ summary: 'Embauche : personne, emploi (matricule), première affectation' })
  @ApiCreatedResponse({ schema: openApiSchema(employeeDetailSchema) })
  hire(@Body({ schema: hireEmployeeSchema }) body: z.infer<typeof hireEmployeeSchema>) {
    return this.employees.hire(body);
  }

  @Patch(':id')
  @TenantAccess('employee.record:manage')
  @ApiOperation({ summary: 'Compte utilisateur lié, champs personnalisés' })
  @ApiOkResponse({ schema: openApiSchema(employeeDetailSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateEmployeeSchema }) body: z.infer<typeof updateEmployeeSchema>,
  ) {
    return this.employees.update(id, body);
  }

  @Post(':id/personal-changes')
  @HttpCode(200)
  @TenantAccess('employee.record:manage')
  @ApiOperation({ summary: 'Changement daté de l’identité' })
  @ApiOkResponse({ schema: openApiSchema(employeeDetailSchema) })
  changePersonal(
    @Param('id', uuid) id: string,
    @Body({ schema: changePersonalInfoSchema }) body: z.infer<typeof changePersonalInfoSchema>,
  ) {
    return this.employees.changePersonal(id, body as never);
  }

  @Post('employments/:employmentId/assignment-changes')
  @HttpCode(200)
  @TenantAccess('employee.record:manage')
  @ApiOperation({
    summary: 'Changement daté d’affectation (jusqu’au prochain changement planifié)',
  })
  @ApiOkResponse({ schema: openApiSchema(employeeDetailSchema) })
  changeAssignment(
    @Param('employmentId', uuid) employmentId: string,
    @Body({ schema: changeAssignmentSchema }) body: z.infer<typeof changeAssignmentSchema>,
  ) {
    return this.employees.changeAssignment(employmentId, body);
  }

  @Post(':id/identity-documents')
  @TenantAccess('employee.record:manage')
  @ApiOperation({ summary: 'Ajoute une pièce d’identité (numéro chiffré, C3)' })
  @ApiCreatedResponse({ schema: openApiSchema(employeeDetailSchema) })
  addDocument(
    @Param('id', uuid) id: string,
    @Body({ schema: createIdentityDocumentSchema })
    body: z.infer<typeof createIdentityDocumentSchema>,
  ) {
    return this.employees.addIdentityDocument(id, body);
  }

  @Delete(':id/identity-documents/:documentId')
  @TenantAccess('employee.record:manage')
  @ApiOkResponse({ schema: openApiSchema(employeeDetailSchema) })
  removeDocument(@Param('id', uuid) id: string, @Param('documentId', uuid) documentId: string) {
    return this.employees.removeIdentityDocument(id, documentId);
  }

  @Post(':id/identity-documents/:documentId/reveal')
  @HttpCode(200)
  @TenantAccess('employee.record:read_restricted')
  @RecentAuth()
  @ApiOperation({
    summary: 'Affiche le numéro complet (C3) : ré-authentification, lecture journalisée',
  })
  @ApiOkResponse({ schema: openApiSchema(z.object({ number: z.string() })) })
  reveal(@Param('id', uuid) id: string, @Param('documentId', uuid) documentId: string) {
    return this.employees.revealIdentityDocument(id, documentId);
  }
}

@ApiTags('employees')
@Controller({ path: 'organization' })
export class EmployeeOrganizationController {
  constructor(private readonly employees: EmployeesService) {}

  @Get('units/:id/members')
  @TenantAccess('employee.record:read')
  @ApiOperation({
    summary: 'Collaborateurs affectés à l’unité à une date (organigramme des personnes)',
  })
  @ApiOkResponse({ schema: openApiSchema(unitMembersSchema) })
  members(
    @Param('id', uuid) id: string,
    @Query({ schema: membersQuery }) query: z.infer<typeof membersQuery>,
  ) {
    return this.employees.unitMembers(id, query.date ?? new Date().toISOString().slice(0, 10));
  }

  @Get('companies/:id/employee-numbering')
  @TenantAccess('organization.company:read')
  @ApiOkResponse({ schema: openApiSchema(employeeNumberSettingsSchema) })
  numbering(@Param('id', uuid) id: string) {
    return this.employees.numberSettings(id);
  }

  @Put('companies/:id/employee-numbering')
  @TenantAccess('organization.company:manage')
  @ApiOperation({ summary: 'Matricules de la société : préfixe, longueur, prochain numéro' })
  @ApiOkResponse({ schema: openApiSchema(employeeNumberSettingsSchema) })
  updateNumbering(
    @Param('id', uuid) id: string,
    @Body({ schema: employeeNumberSettingsSchema })
    body: z.infer<typeof employeeNumberSettingsSchema>,
  ) {
    return this.employees.updateNumberSettings(id, body);
  }
}

@Module({
  imports: [BuilderModule, WorkflowModule],
  // Cycle de vie AVANT les dossiers : GET /employees/deadlines avant GET /employees/:id
  controllers: [
    EmployeeLifecycleController,
    EmployeeSettingsController,
    DocumentTypesController,
    EmployeeDocumentsController,
    EmployeesController,
    EmployeeOrganizationController,
  ],
  providers: [EmployeesService, LifecycleService, MovementsService, DocumentsService],
  // API publique du module (imports de masse, ADR-056)
  exports: [EmployeesService, LifecycleService, DocumentsService],
})
export class EmployeeModule {}

export { DocumentsService, EmployeesService, LifecycleService };
/** Périmètres (ScopeCompiler) et règles, réutilisés par les modules qui portent sur un dossier */
export { accessHolders, accessibleAmong, employeeWhere, utcToday } from './employee-scope.js';
export { violation } from './contract-rules.js';
