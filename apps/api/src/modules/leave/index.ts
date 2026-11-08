import {
  accrualRunSchema,
  balanceAdjustmentSchema,
  cancellationRequestSchema,
  createHolidayCalendarSchema,
  createHolidaySchema,
  createLeaveTypeSchema,
  createWorkScheduleSchema,
  establishmentLeaveSettingsDtoSchema,
  establishmentLeaveSettingsSchema,
  holidayCalendarSchema,
  leaveBalanceSchema,
  leaveCalendarQuerySchema,
  leaveCalendarSchema,
  leavePreviewSchema,
  leaveRequestInputSchema,
  leaveRequestSchema,
  leaveRequestsQuerySchema,
  leaveTypeSchema,
  myLeaveSchema,
  pageOf,
  updateHolidayCalendarSchema,
  updateLeaveTypeSchema,
  updateWorkScheduleSchema,
  workScheduleSchema,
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
  Req,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { binaryBody, rawBody, uploadedFileName } from '../../core/files/raw-body.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { EmployeeModule } from '../employee/index.js';
import { WorkflowModule } from '../workflow/index.js';
import { LeaveRequestsService } from './leave-requests.service.js';
import { LeaveSettingsService } from './leave-settings.service.js';

const uuid = { schema: z.uuid() };
const cancelBody = z.strictObject({ comment: z.string().trim().max(500).optional() });
const balancesQuery = z.object({ employeeId: z.uuid() });

/** Référentiels des congés : types, horaires, jours fériés, établissements (ADR-057) */
@ApiTags('leave')
@RequiresModule('leave')
@Controller({ path: 'leave/settings' })
export class LeaveSettingsController {
  constructor(private readonly settings: LeaveSettingsService) {}

  @Get('types')
  @TenantAccess()
  @ApiOkResponse({ schema: openApiSchema(z.array(leaveTypeSchema)) })
  types() {
    return this.settings.leaveTypes();
  }

  @Post('types')
  @TenantAccess('leave.settings:manage')
  @ApiCreatedResponse({ schema: openApiSchema(leaveTypeSchema) })
  createType(@Body({ schema: createLeaveTypeSchema }) body: z.infer<typeof createLeaveTypeSchema>) {
    return this.settings.createLeaveType(body);
  }

  @Patch('types/:id')
  @TenantAccess('leave.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(leaveTypeSchema) })
  updateType(
    @Param('id', uuid) id: string,
    @Body({ schema: updateLeaveTypeSchema }) body: z.infer<typeof updateLeaveTypeSchema>,
  ) {
    return this.settings.updateLeaveType(id, body);
  }

  @Get('schedules')
  @TenantAccess('leave.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(z.array(workScheduleSchema)) })
  schedules() {
    return this.settings.workSchedules();
  }

  @Post('schedules')
  @TenantAccess('leave.settings:manage')
  @ApiCreatedResponse({ schema: openApiSchema(workScheduleSchema) })
  createSchedule(
    @Body({ schema: createWorkScheduleSchema }) body: z.infer<typeof createWorkScheduleSchema>,
  ) {
    return this.settings.createWorkSchedule(body);
  }

  @Patch('schedules/:id')
  @TenantAccess('leave.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(workScheduleSchema) })
  updateSchedule(
    @Param('id', uuid) id: string,
    @Body({ schema: updateWorkScheduleSchema }) body: z.infer<typeof updateWorkScheduleSchema>,
  ) {
    return this.settings.updateWorkSchedule(id, body);
  }

  @Get('calendars')
  @TenantAccess('leave.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(z.array(holidayCalendarSchema)) })
  calendars() {
    return this.settings.calendars();
  }

  @Post('calendars')
  @TenantAccess('leave.settings:manage')
  @ApiCreatedResponse({ schema: openApiSchema(holidayCalendarSchema) })
  createCalendar(
    @Body({ schema: createHolidayCalendarSchema })
    body: z.infer<typeof createHolidayCalendarSchema>,
  ) {
    return this.settings.createCalendar(body);
  }

  @Patch('calendars/:id')
  @TenantAccess('leave.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(holidayCalendarSchema) })
  updateCalendar(
    @Param('id', uuid) id: string,
    @Body({ schema: updateHolidayCalendarSchema })
    body: z.infer<typeof updateHolidayCalendarSchema>,
  ) {
    return this.settings.updateCalendar(id, body);
  }

  @Post('calendars/:id/holidays')
  @TenantAccess('leave.settings:manage')
  @ApiCreatedResponse({ schema: openApiSchema(holidayCalendarSchema) })
  addHoliday(
    @Param('id', uuid) id: string,
    @Body({ schema: createHolidaySchema }) body: z.infer<typeof createHolidaySchema>,
  ) {
    return this.settings.addHoliday(id, body);
  }

  @Delete('calendars/:id/holidays/:holidayId')
  @TenantAccess('leave.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(holidayCalendarSchema) })
  removeHoliday(@Param('id', uuid) id: string, @Param('holidayId', uuid) holidayId: string) {
    return this.settings.removeHoliday(id, holidayId);
  }

  @Get('establishments')
  @TenantAccess('leave.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(z.array(establishmentLeaveSettingsDtoSchema)) })
  establishments() {
    return this.settings.establishments();
  }

  @Put('establishments/:id')
  @TenantAccess('leave.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(establishmentLeaveSettingsDtoSchema) })
  setEstablishment(
    @Param('id', uuid) id: string,
    @Body({ schema: establishmentLeaveSettingsSchema })
    body: z.infer<typeof establishmentLeaveSettingsSchema>,
  ) {
    return this.settings.setEstablishment(id, body);
  }
}

/** Demandes, soldes et calendrier d'équipe (ADR-057) */
@ApiTags('leave')
@RequiresModule('leave')
@Controller({ path: 'leave' })
export class LeaveController {
  constructor(private readonly requests: LeaveRequestsService) {}

  @Get('me')
  @TenantAccess()
  @ApiOperation({ summary: 'Mes congés : dossier lié, emplois et soldes' })
  @ApiOkResponse({ schema: openApiSchema(myLeaveSchema) })
  me() {
    return this.requests.me();
  }

  @Post('requests/preview')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({
    summary: 'Aperçu : durée jour par jour et solde après la demande (calcul serveur)',
  })
  @ApiOkResponse({ schema: openApiSchema(leavePreviewSchema) })
  preview(
    @Body({ schema: leaveRequestInputSchema }) body: z.infer<typeof leaveRequestInputSchema>,
  ) {
    return this.requests.preview(body);
  }

  @Post('requests')
  @TenantAccess()
  @ApiOperation({
    summary:
      'Dépose une demande (circuit « Demande de congé ») ou, pour un gestionnaire, saisit l’absence',
  })
  @ApiCreatedResponse({ schema: openApiSchema(leaveRequestSchema) })
  create(@Body({ schema: leaveRequestInputSchema }) body: z.infer<typeof leaveRequestInputSchema>) {
    return this.requests.create(body);
  }

  @Get('requests')
  @TenantAccess()
  @ApiOkResponse({ schema: openApiSchema(pageOf(leaveRequestSchema)) })
  list(
    @Query({ schema: leaveRequestsQuerySchema }) query: z.infer<typeof leaveRequestsQuerySchema>,
  ) {
    return this.requests.list(query);
  }

  @Get('requests/:id')
  @TenantAccess()
  @ApiOkResponse({ schema: openApiSchema(leaveRequestSchema) })
  get(@Param('id', uuid) id: string) {
    return this.requests.get(id);
  }

  @Post('requests/:id/withdraw')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Retire une demande en attente de validation' })
  @ApiOkResponse({ schema: openApiSchema(leaveRequestSchema) })
  withdraw(@Param('id', uuid) id: string) {
    return this.requests.withdraw(id);
  }

  @Post('requests/:id/cancel')
  @HttpCode(200)
  @TenantAccess('leave.request:manage')
  @ApiOperation({ summary: 'Annule une absence approuvée (le solde est restitué)' })
  @ApiOkResponse({ schema: openApiSchema(leaveRequestSchema) })
  cancel(
    @Param('id', uuid) id: string,
    @Body({ schema: cancelBody }) body: z.infer<typeof cancelBody>,
  ) {
    return this.requests.cancel(id, body.comment);
  }

  @Post('requests/:id/cancellation-request')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({
    summary:
      'Demande l’annulation de son absence validée, pas encore commencée ' +
      '(circuit « Annulation d’une absence validée »)',
  })
  @ApiOkResponse({ schema: openApiSchema(leaveRequestSchema) })
  requestCancellation(
    @Param('id', uuid) id: string,
    @Body({ schema: cancellationRequestSchema }) body: z.infer<typeof cancellationRequestSchema>,
  ) {
    return this.requests.requestCancellation(id, body.reason);
  }

  @Post('requests/:id/document')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({
    summary:
      'Dépose le justificatif d’une absence (document C3 du dossier : type réel contrôlé, ' +
      'antivirus, stockage chiffré). Corps binaire ; nom dans l’en-tête X-File-Name',
  })
  @ApiConsumes('application/octet-stream')
  @ApiBody(binaryBody)
  @ApiOkResponse({ schema: openApiSchema(leaveRequestSchema) })
  attachDocument(@Param('id', uuid) id: string, @Req() req: Request) {
    return this.requests.attachDocument(id, rawBody(req), uploadedFileName(req));
  }

  @Post('accruals/run')
  @HttpCode(200)
  @TenantAccess('leave.settings:manage')
  @ApiOperation({
    summary:
      'Calcule les droits maintenant : acquisitions dues, clôture annuelle, expiration des ' +
      'reports (aussi fait chaque heure par le worker ; idempotent)',
  })
  @ApiOkResponse({ schema: openApiSchema(accrualRunSchema) })
  runAccruals() {
    return this.requests.runAccruals();
  }

  @Get('balances')
  @TenantAccess()
  @ApiOkResponse({ schema: openApiSchema(z.array(leaveBalanceSchema)) })
  balances(@Query({ schema: balancesQuery }) query: z.infer<typeof balancesQuery>) {
    return this.requests.balances(query.employeeId);
  }

  @Post('balances/adjustments')
  @TenantAccess('leave.request:manage')
  @ApiOperation({ summary: 'Écriture manuelle au grand livre : acquisition, report, ajustement' })
  @ApiCreatedResponse({ schema: openApiSchema(z.array(leaveBalanceSchema)) })
  adjust(@Body({ schema: balanceAdjustmentSchema }) body: z.infer<typeof balanceAdjustmentSchema>) {
    return this.requests.adjust(body);
  }

  @Get('calendar')
  @TenantAccess()
  @ApiOperation({ summary: 'Calendrier d’équipe (62 jours au plus)' })
  @ApiOkResponse({ schema: openApiSchema(leaveCalendarSchema) })
  calendar(
    @Query({ schema: leaveCalendarQuerySchema }) query: z.infer<typeof leaveCalendarQuerySchema>,
  ) {
    return this.requests.calendar(query);
  }
}

@Module({
  imports: [WorkflowModule, EmployeeModule],
  controllers: [LeaveSettingsController, LeaveController],
  providers: [LeaveSettingsService, LeaveRequestsService],
  exports: [LeaveRequestsService],
})
export class LeaveModule {}

export { LeaveRequestsService };
