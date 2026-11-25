import {
  decideOvertimeRequestSchema,
  decideOvertimeWeekSchema,
  myOvertimeSchema,
  overtimeDashboardSchema,
  overtimeRequestInputSchema,
  overtimeRequestSchema,
  overtimeRequestsQuerySchema,
  overtimeSettingsSchema,
  overtimeWeekSchema,
  overtimeWeeksQuerySchema,
  overtimeYearQuerySchema,
  updateOvertimeSettingsSchema,
} from '@ghr/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { OvertimeService } from './overtime.service.js';

const uuid = { schema: z.uuid() };
const ok = (schema: z.ZodType) => ({ schema: openApiSchema(schema) });
type Out<T extends z.ZodType> = z.output<T>;
const SETTINGS = 'time.settings:manage' as const;
const READ = 'time.overtime:read' as const;
const MANAGE = 'time.overtime:manage' as const;
const thisYear = () => new Date().getUTCFullYear();

/** Heures supplémentaires (ADR-074) : /api/v1/time/overtime, /api/v1/time/me/overtime */
@ApiTags('time')
@Controller({ path: 'time' })
@RequiresModule('time')
export class OvertimeController {
  constructor(private readonly overtime: OvertimeService) {}

  @Get('overtime/settings')
  @TenantAccess(SETTINGS)
  @ApiOkResponse(ok(overtimeSettingsSchema))
  settings() {
    return this.overtime.settings();
  }

  @Put('overtime/settings')
  @TenantAccess(SETTINGS)
  @ApiOperation({
    summary: 'Seuil, plage de nuit, taux et variables de paie, compensation, contingent, contrôles',
  })
  @ApiOkResponse(ok(overtimeSettingsSchema))
  updateSettings(
    @Body({ schema: updateOvertimeSettingsSchema }) body: Out<typeof updateOvertimeSettingsSchema>,
  ) {
    return this.overtime.updateSettings(body);
  }

  @Get('overtime/weeks')
  @TenantAccess(READ)
  @ApiOperation({ summary: 'Semaines d’heures supplémentaires des personnes de mon périmètre' })
  @ApiOkResponse(ok(z.array(overtimeWeekSchema)))
  weeks(@Query({ schema: overtimeWeeksQuerySchema }) q: Out<typeof overtimeWeeksQuerySchema>) {
    return this.overtime.weeks(q);
  }

  @Post('overtime/weeks/:id/decide')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary: 'Valider (ajustement possible, paiement ou repos) ou refuser une semaine terminée',
  })
  @ApiOkResponse(ok(overtimeWeekSchema))
  decideWeek(
    @Param('id', uuid) id: string,
    @Body({ schema: decideOvertimeWeekSchema }) body: Out<typeof decideOvertimeWeekSchema>,
  ) {
    return this.overtime.decideWeek(id, body);
  }

  @Post('overtime/weeks/:id/reopen')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Rouvrir une décision (ni envoyée en paie, ni créditée en repos)' })
  @ApiOkResponse(ok(overtimeWeekSchema))
  reopenWeek(@Param('id', uuid) id: string) {
    return this.overtime.reopenWeek(id);
  }

  @Get('overtime/dashboard')
  @TenantAccess(READ)
  @ApiOperation({ summary: 'Compteurs annuels par personne, par mois, contingent et alertes' })
  @ApiOkResponse(ok(overtimeDashboardSchema))
  dashboard(@Query({ schema: overtimeYearQuerySchema }) q: Out<typeof overtimeYearQuerySchema>) {
    return this.overtime.dashboard(q.year ?? thisYear());
  }

  @Get('overtime/requests')
  @TenantAccess(READ)
  @ApiOkResponse(ok(z.array(overtimeRequestSchema)))
  requests(
    @Query({ schema: overtimeRequestsQuerySchema }) q: Out<typeof overtimeRequestsQuerySchema>,
  ) {
    return this.overtime.requests(q.status);
  }

  @Post('overtime/requests')
  @TenantAccess()
  @ApiOperation({
    summary:
      'Demande préalable pour soi (à valider) ou autorisation d’un manager pour son équipe (validée)',
  })
  @ApiCreatedResponse(ok(overtimeRequestSchema))
  createRequest(
    @Body({ schema: overtimeRequestInputSchema }) body: Out<typeof overtimeRequestInputSchema>,
  ) {
    return this.overtime.createRequest(body);
  }

  @Post('overtime/requests/:id/decide')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(overtimeRequestSchema))
  decideRequest(
    @Param('id', uuid) id: string,
    @Body({ schema: decideOvertimeRequestSchema }) body: Out<typeof decideOvertimeRequestSchema>,
  ) {
    return this.overtime.decideRequest(id, body);
  }

  @Post('overtime/requests/:id/cancel')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(overtimeRequestSchema))
  cancelRequest(@Param('id', uuid) id: string) {
    return this.overtime.cancelRequest(id);
  }

  @Get('me/overtime')
  @TenantAccess()
  @ApiOperation({ summary: 'Mes heures supplémentaires, mes demandes et mon compteur de l’année' })
  @ApiOkResponse(ok(myOvertimeSchema))
  mine(@Query({ schema: overtimeYearQuerySchema }) q: Out<typeof overtimeYearQuerySchema>) {
    return this.overtime.mine(q.year ?? thisYear());
  }
}
