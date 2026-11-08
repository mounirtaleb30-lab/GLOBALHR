import {
  type CountryRef,
  changeOrgUnitSchema,
  closeOrgUnitSchema,
  companyDetailSchema,
  companySummarySchema,
  costCenterSchema,
  countryRefSchema,
  createCompanySchema,
  createCostCenterSchema,
  createEstablishmentSchema,
  createJobSchema,
  createOrgUnitSchema,
  jobSchema,
  updateJobSchema,
  createUnitTypeSchema,
  establishmentSchema,
  orgTreeQuerySchema,
  orgTreeSchema,
  orgUnitDetailSchema,
  pageOf,
  pageQuerySchema,
  unitTypeSchema,
  updateCompanySchema,
  updateCostCenterSchema,
  updateEstablishmentSchema,
  updateUnitTypeSchema,
} from '@ghr/contracts';
import { Body, Controller, Get, HttpCode, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { TenantAccess } from '../../core/auth/access.decorators.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { CompaniesService } from './companies.service.js';
import { OrgReferencesService } from './org-references.service.js';
import { StructureService } from './structure.service.js';

const uuid = { schema: z.uuid() };

@ApiTags('organization')
@Controller({ path: 'organization/companies' })
export class CompaniesController {
  constructor(
    private readonly companies: CompaniesService,
    private readonly references: OrgReferencesService,
  ) {}

  @Get()
  @TenantAccess('organization.company:read')
  @ApiOperation({ summary: 'Sociétés visibles selon le périmètre de l’utilisateur (ABAC)' })
  @ApiOkResponse({ schema: openApiSchema(pageOf(companySummarySchema)) })
  list(@Query({ schema: pageQuerySchema }) query: z.infer<typeof pageQuerySchema>) {
    return this.companies.list(query);
  }

  @Get(':id')
  @TenantAccess('organization.company:read')
  @ApiOkResponse({ schema: openApiSchema(companyDetailSchema) })
  get(@Param('id', uuid) id: string) {
    return this.companies.get(id);
  }

  @Post()
  @TenantAccess('organization.company:manage')
  @ApiCreatedResponse({ schema: openApiSchema(companyDetailSchema) })
  create(@Body({ schema: createCompanySchema }) body: z.infer<typeof createCompanySchema>) {
    return this.companies.create(body);
  }

  @Patch(':id')
  @TenantAccess('organization.company:manage')
  @ApiOperation({ summary: 'Modifie ou ferme une société (rien ne doit lui rester rattaché)' })
  @ApiOkResponse({ schema: openApiSchema(companyDetailSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateCompanySchema }) body: z.infer<typeof updateCompanySchema>,
  ) {
    return this.companies.update(id, body);
  }

  @Get(':id/establishments')
  @TenantAccess('organization.structure:read')
  @ApiOkResponse({ schema: openApiSchema(z.array(establishmentSchema)) })
  establishments(@Param('id', uuid) id: string) {
    return this.references.establishments(id);
  }

  @Get(':id/cost-centers')
  @TenantAccess('organization.structure:read')
  @ApiOkResponse({ schema: openApiSchema(z.array(costCenterSchema)) })
  costCenters(@Param('id', uuid) id: string) {
    return this.references.costCenters(id);
  }
}

@ApiTags('organization')
@Controller({ path: 'organization' })
export class OrgReferencesController {
  constructor(private readonly references: OrgReferencesService) {}

  @Post('establishments')
  @TenantAccess('organization.company:manage')
  @ApiCreatedResponse({ schema: openApiSchema(establishmentSchema) })
  createEstablishment(
    @Body({ schema: createEstablishmentSchema }) body: z.infer<typeof createEstablishmentSchema>,
  ) {
    return this.references.createEstablishment(body);
  }

  @Patch('establishments/:id')
  @TenantAccess('organization.company:manage')
  @ApiOkResponse({ schema: openApiSchema(establishmentSchema) })
  updateEstablishment(
    @Param('id', uuid) id: string,
    @Body({ schema: updateEstablishmentSchema }) body: z.infer<typeof updateEstablishmentSchema>,
  ) {
    return this.references.updateEstablishment(id, body);
  }

  @Post('cost-centers')
  @TenantAccess('organization.company:manage')
  @ApiCreatedResponse({ schema: openApiSchema(costCenterSchema) })
  createCostCenter(
    @Body({ schema: createCostCenterSchema }) body: z.infer<typeof createCostCenterSchema>,
  ) {
    return this.references.createCostCenter(body);
  }

  @Patch('cost-centers/:id')
  @TenantAccess('organization.company:manage')
  @ApiOkResponse({ schema: openApiSchema(costCenterSchema) })
  updateCostCenter(
    @Param('id', uuid) id: string,
    @Body({ schema: updateCostCenterSchema }) body: z.infer<typeof updateCostCenterSchema>,
  ) {
    return this.references.updateCostCenter(id, body);
  }

  @Get('jobs')
  @TenantAccess('organization.structure:read')
  @ApiOperation({ summary: 'Intitulés de poste (catalogue)' })
  @ApiOkResponse({ schema: openApiSchema(z.array(jobSchema)) })
  jobs() {
    return this.references.jobs();
  }

  @Post('jobs')
  @TenantAccess('organization.structure:manage')
  @ApiCreatedResponse({ schema: openApiSchema(jobSchema) })
  createJob(@Body({ schema: createJobSchema }) body: z.infer<typeof createJobSchema>) {
    return this.references.createJob(body);
  }

  @Patch('jobs/:id')
  @TenantAccess('organization.structure:manage')
  @ApiOkResponse({ schema: openApiSchema(jobSchema) })
  updateJob(
    @Param('id', uuid) id: string,
    @Body({ schema: updateJobSchema }) body: z.infer<typeof updateJobSchema>,
  ) {
    return this.references.updateJob(id, body);
  }

  @Get('unit-types')
  @TenantAccess('organization.structure:read')
  @ApiOkResponse({ schema: openApiSchema(z.array(unitTypeSchema)) })
  unitTypes() {
    return this.references.unitTypes();
  }

  @Post('unit-types')
  @TenantAccess('organization.structure:manage')
  @ApiCreatedResponse({ schema: openApiSchema(unitTypeSchema) })
  createUnitType(
    @Body({ schema: createUnitTypeSchema }) body: z.infer<typeof createUnitTypeSchema>,
  ) {
    return this.references.createUnitType(body);
  }

  @Patch('unit-types/:id')
  @TenantAccess('organization.structure:manage')
  @ApiOkResponse({ schema: openApiSchema(unitTypeSchema) })
  updateUnitType(
    @Param('id', uuid) id: string,
    @Body({ schema: updateUnitTypeSchema }) body: z.infer<typeof updateUnitTypeSchema>,
  ) {
    return this.references.updateUnitType(id, body);
  }
}

@ApiTags('organization')
@Controller({ path: 'organization/units' })
export class StructureController {
  constructor(private readonly structure: StructureService) {}

  @Get('tree')
  @TenantAccess('organization.structure:read')
  @ApiOperation({ summary: 'Structure d’une société à une date (par défaut : aujourd’hui)' })
  @ApiOkResponse({ schema: openApiSchema(orgTreeSchema) })
  tree(@Query({ schema: orgTreeQuerySchema }) query: z.infer<typeof orgTreeQuerySchema>) {
    return this.structure.tree(query.companyId, query.date);
  }

  @Get(':id')
  @TenantAccess('organization.structure:read')
  @ApiOperation({ summary: 'Unité et chronologie complète de ses versions' })
  @ApiOkResponse({ schema: openApiSchema(orgUnitDetailSchema) })
  detail(@Param('id', uuid) id: string) {
    return this.structure.detail(id);
  }

  @Post()
  @TenantAccess('organization.structure:manage')
  @ApiCreatedResponse({ schema: openApiSchema(orgUnitDetailSchema) })
  create(@Body({ schema: createOrgUnitSchema }) body: z.infer<typeof createOrgUnitSchema>) {
    return this.structure.create(body);
  }

  @Post(':id/changes')
  @HttpCode(200)
  @TenantAccess('organization.structure:manage')
  @ApiOperation({
    summary:
      'Changement daté (libellé, type, rattachement, centre de coûts) jusqu’au prochain changement planifié',
  })
  @ApiOkResponse({ schema: openApiSchema(orgUnitDetailSchema) })
  change(
    @Param('id', uuid) id: string,
    @Body({ schema: changeOrgUnitSchema }) body: z.infer<typeof changeOrgUnitSchema>,
  ) {
    return this.structure.change(id, body);
  }

  @Post(':id/close')
  @HttpCode(200)
  @TenantAccess('organization.structure:manage')
  @ApiOkResponse({ schema: openApiSchema(orgUnitDetailSchema) })
  close(
    @Param('id', uuid) id: string,
    @Body({ schema: closeOrgUnitSchema }) body: z.infer<typeof closeOrgUnitSchema>,
  ) {
    return this.structure.close(id, body.effectiveDate);
  }
}

/**
 * Référentiels partagés (schéma platform, lecture seule pour ghr_app, non RLS : identiques
 * pour tous les tenants). Liste bornée (ISO 3166) : renvoyée en entier.
 */
@ApiTags('reference')
@Controller({ path: 'reference' })
export class ReferenceController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('countries')
  @TenantAccess()
  @ApiOperation({ summary: 'Pays actifs (libellés FR/EN/AR)' })
  @ApiOkResponse({ schema: openApiSchema(z.array(countryRefSchema)) })
  async countries(): Promise<CountryRef[]> {
    const rows = await this.prisma.client.country.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
      select: { code: true, labels: true },
    });
    return rows.map((c) => ({ code: c.code, labels: c.labels as Record<string, string> }));
  }

  @Get('currencies')
  @TenantAccess()
  @ApiOperation({ summary: 'Devises actives (ISO 4217)' })
  @ApiOkResponse({ schema: openApiSchema(z.array(countryRefSchema)) })
  async currencies(): Promise<CountryRef[]> {
    const rows = await this.prisma.client.currency.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
      select: { code: true, labels: true },
    });
    return rows.map((c) => ({ code: c.code, labels: c.labels as Record<string, string> }));
  }
}

/** Organisation (T5-01 / T5-02, ADR-052) */
@Module({
  controllers: [
    CompaniesController,
    OrgReferencesController,
    StructureController,
    ReferenceController,
  ],
  providers: [CompaniesService, OrgReferencesService, StructureService],
  // API publique du module (imports de masse, ADR-056)
  exports: [OrgReferencesService, StructureService],
})
export class OrganizationModule {}
