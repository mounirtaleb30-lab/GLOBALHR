import { createDelegationSchema, delegationSchema } from '@ghr/contracts';
import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { DelegationsService } from './delegations.service.js';

const uuid = { schema: z.uuid() };
const candidatesQuery = z.object({ q: z.string().trim().min(2).max(100) });

/** Délégations de l'utilisateur connecté (données et reçues) */
@ApiTags('delegations')
@Controller({ path: 'account/delegations' })
export class AccountDelegationsController {
  constructor(private readonly delegations: DelegationsService) {}

  @Get()
  @TenantAccess()
  @ApiOkResponse({ schema: openApiSchema(z.array(delegationSchema)) })
  list() {
    return this.delegations.list(false);
  }

  @Get('candidates')
  @TenantAccess()
  @ApiOperation({ summary: 'Recherche d’un délégataire (comptes actifs, nom seulement)' })
  @ApiOkResponse({
    schema: openApiSchema(z.array(z.object({ id: z.uuid(), displayName: z.string() }))),
  })
  candidates(@Query({ schema: candidatesQuery }) query: z.infer<typeof candidatesQuery>) {
    return this.delegations.candidates(query.q);
  }

  @Post()
  @TenantAccess()
  @ApiOperation({
    summary: 'Confie ses tâches de validation à un autre utilisateur pour une période',
  })
  @ApiCreatedResponse({ schema: openApiSchema(delegationSchema) })
  create(@Body({ schema: createDelegationSchema }) body: z.infer<typeof createDelegationSchema>) {
    return this.delegations.create(body);
  }

  @Delete(':id')
  @TenantAccess()
  @ApiOkResponse({ schema: openApiSchema(delegationSchema) })
  revoke(@Param('id', uuid) id: string) {
    return this.delegations.revoke(id);
  }
}

/** Toutes les délégations du tenant (absences gérées par l'administration) */
@ApiTags('delegations')
@Controller({ path: 'iam/delegations' })
export class DelegationsAdminController {
  constructor(private readonly delegations: DelegationsService) {}

  @Get()
  @TenantAccess('iam.delegation:manage')
  @ApiOkResponse({ schema: openApiSchema(z.array(delegationSchema)) })
  list() {
    return this.delegations.list(true);
  }

  @Post()
  @TenantAccess('iam.delegation:manage')
  @ApiOperation({ summary: 'Crée une délégation pour un autre utilisateur (jamais à son profit)' })
  @ApiCreatedResponse({ schema: openApiSchema(delegationSchema) })
  create(@Body({ schema: createDelegationSchema }) body: z.infer<typeof createDelegationSchema>) {
    return this.delegations.create(body);
  }
}
