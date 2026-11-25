import {
  type SaveFixedAmountsInput,
  createPayItemSchema,
  fixedAmountsQuerySchema,
  fixedAmountsResultSchema,
  fixedAmountsSchema,
  fixedElementUsageSchema,
  saveFixedAmountsSchema,
  endPayItemSchema,
  payItemSchema,
  payItemsSchema,
} from '@ghr/contracts';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RecentAuth, RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { FixedAmountsService } from './fixed-amounts.service.js';
import { PayItemsService } from './pay-items.service.js';

const uuid = { schema: z.uuid() };
const usageQuery = z.object({ countryCode: z.string().regex(/^[A-Z]{2}$/) });

/**
 * Éléments de paie récurrents propres au collaborateur (prime de transport, de panier…) —
 * C3 : lecture restreinte du dossier et authentification récente ; écritures journalisées.
 */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll/employments/:employmentId/pay-items' })
export class PayItemsController {
  constructor(private readonly items: PayItemsService) {}

  @Get()
  @TenantAccess('employee.record:read_restricted')
  @RecentAuth()
  @ApiOperation({ summary: 'Éléments récurrents du contrat et éléments que les règles permettent' })
  @ApiOkResponse({ schema: openApiSchema(payItemsSchema) })
  list(@Param('employmentId', uuid) employmentId: string) {
    return this.items.list(employmentId);
  }

  @Post()
  @TenantAccess('payroll.profile:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Nouvelle valeur datée d’un élément (clôt la précédente)' })
  @ApiCreatedResponse({ schema: openApiSchema(payItemSchema) })
  create(
    @Param('employmentId', uuid) employmentId: string,
    @Body({ schema: createPayItemSchema }) body: z.infer<typeof createPayItemSchema>,
  ) {
    return this.items.create(employmentId, body);
  }

  @Post(':id/end')
  @HttpCode(200)
  @TenantAccess('payroll.profile:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Arrête l’élément à une date (premier jour sans)' })
  @ApiOkResponse({ schema: openApiSchema(payItemSchema) })
  end(
    @Param('employmentId', uuid) employmentId: string,
    @Param('id', uuid) id: string,
    @Body({ schema: endPayItemSchema }) body: z.infer<typeof endPayItemSchema>,
  ) {
    return this.items.end(employmentId, id, body.validTo);
  }

  @Delete(':id')
  @HttpCode(204)
  @TenantAccess('payroll.profile:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Supprime la dernière valeur (correction) et rouvre la précédente' })
  async remove(@Param('employmentId', uuid) employmentId: string, @Param('id', uuid) id: string) {
    await this.items.remove(employmentId, id);
  }
}

/**
 * Éléments fixes (ADR-079) : saisie en masse des montants d'un élément pour une société
 * (C3 : lecture restreinte, authentification récente) et usage avant suppression du catalogue.
 */
@ApiTags('payroll')
@RequiresModule('payroll')
@Controller({ path: 'payroll/fixed-elements' })
export class FixedElementsController {
  constructor(private readonly amounts: FixedAmountsService) {}

  @Get('usage')
  @TenantAccess('payroll.rules:read')
  @ApiOperation({ summary: 'Contrats ayant une valeur en cours ou à venir, par élément' })
  @ApiOkResponse({ schema: openApiSchema(fixedElementUsageSchema) })
  usage(@Query({ schema: usageQuery }) query: z.infer<typeof usageQuery>) {
    return this.amounts.usage(query.countryCode);
  }

  @Get('amounts')
  @TenantAccess('payroll.profile:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Montants d’un élément pour les collaborateurs d’une société' })
  @ApiOkResponse({ schema: openApiSchema(fixedAmountsSchema) })
  list(@Query({ schema: fixedAmountsQuerySchema }) query: z.infer<typeof fixedAmountsQuerySchema>) {
    return this.amounts.list(query.companyId, query.code, query.date);
  }

  @Post('amounts')
  @HttpCode(200)
  @TenantAccess('payroll.profile:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Enregistre des montants (ou arrêts) à une date, tout ou rien' })
  @ApiOkResponse({ schema: openApiSchema(fixedAmountsResultSchema) })
  save(@Body({ schema: saveFixedAmountsSchema }) body: SaveFixedAmountsInput) {
    return this.amounts.save(body);
  }
}
