import {
  ErrorCode,
  attendanceDaySchema,
  attendanceQuerySchema,
  badgeInputSchema,
  badgeSchema,
  cancelPunchSchema,
  computeDaysSchema,
  connectorInputSchema,
  connectorRunSchema,
  connectorSchema,
  decideTimesheetSchema,
  ingestKeySchema,
  ingestResultSchema,
  manualPunchSchema,
  myTodaySchema,
  plannedDayInputSchema,
  planningDaySchema,
  planningSchema,
  punchSchema,
  resolveDaySchema,
  saveTimesheetSchema,
  scheduleAssignmentInputSchema,
  scheduleAssignmentSchema,
  scheduleInputSchema,
  scheduleSchema,
  shiftTypeInputSchema,
  shiftTypeSchema,
  timeSettingsSchema,
  timesheetSchema,
  updateConnectorSchema,
  updateScheduleSchema,
  updateShiftTypeSchema,
  updateTimeSettingsSchema,
  webPunchSchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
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
import { Public, RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { DomainError, ForbiddenError } from '../../core/errors/domain-error.js';
import { FileRejectedError, sanitizeFileName } from '../../core/files/file-inspection.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { EmployeeModule } from '../employee/index.js';
import { WorkflowModule } from '../workflow/index.js';
import { AttendanceService } from './attendance.service.js';
import { ConnectorsService } from './connectors.service.js';
import { OvertimeController } from './overtime.controller.js';
import { OvertimeService } from './overtime.service.js';
import { TimePlanningService } from './time-planning.service.js';
import { TimeRunner } from './time-runner.js';
import { TimesheetsService } from './timesheets.service.js';

const uuid = { schema: z.uuid() };
const isoDate = { schema: z.iso.date() };
const SETTINGS = 'time.settings:manage' as const;
const PLAN = 'time.planning:manage' as const;
const MANAGE = 'time.attendance:manage' as const;
const CONNECTORS = 'time.connector:manage' as const;
const ok = (schema: z.ZodType) => ({ schema: openApiSchema(schema) });
type Out<T extends z.ZodType> = z.output<T>;
const range = z.object({ from: z.iso.date(), to: z.iso.date() });

/** Paramètres, horaires, postes types et planning : /api/v1/time */
@ApiTags('time')
@Controller({ path: 'time' })
@RequiresModule('time')
export class TimePlanningController {
  constructor(
    private readonly planning: TimePlanningService,
    private readonly attendance: AttendanceService,
  ) {}

  private readable() {
    const caps = currentTenantActor().capabilities;
    if (!caps.has(SETTINGS) && !caps.has(PLAN)) throw new ForbiddenError();
  }

  @Get('settings')
  @TenantAccess(SETTINGS)
  @ApiOkResponse(ok(timeSettingsSchema))
  settings() {
    return this.planning.settings();
  }

  @Put('settings')
  @TenantAccess(SETTINGS)
  @ApiOperation({ summary: 'Pointage dans l’application, réseaux autorisés, horaire par défaut' })
  @ApiOkResponse(ok(timeSettingsSchema))
  updateSettings(
    @Body({ schema: updateTimeSettingsSchema }) body: Out<typeof updateTimeSettingsSchema>,
  ) {
    return this.planning.updateSettings(body);
  }

  @Get('schedules')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(scheduleSchema)))
  schedules() {
    this.readable();
    return this.planning.schedules();
  }

  @Post('schedules')
  @TenantAccess(SETTINGS)
  @ApiCreatedResponse(ok(scheduleSchema))
  createSchedule(@Body({ schema: scheduleInputSchema }) body: Out<typeof scheduleInputSchema>) {
    return this.planning.createSchedule(body);
  }

  @Patch('schedules/:id')
  @TenantAccess(SETTINGS)
  @ApiOkResponse(ok(scheduleSchema))
  updateSchedule(
    @Param('id', uuid) id: string,
    @Body({ schema: updateScheduleSchema }) body: Out<typeof updateScheduleSchema>,
  ) {
    return this.planning.updateSchedule(id, body);
  }

  @Get('shift-types')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(shiftTypeSchema)))
  shiftTypes() {
    this.readable();
    return this.planning.shiftTypes();
  }

  @Post('shift-types')
  @TenantAccess(SETTINGS)
  @ApiCreatedResponse(ok(shiftTypeSchema))
  createShiftType(@Body({ schema: shiftTypeInputSchema }) body: Out<typeof shiftTypeInputSchema>) {
    return this.planning.createShiftType(body);
  }

  @Patch('shift-types/:id')
  @TenantAccess(SETTINGS)
  @ApiOkResponse(ok(shiftTypeSchema))
  updateShiftType(
    @Param('id', uuid) id: string,
    @Body({ schema: updateShiftTypeSchema }) body: Out<typeof updateShiftTypeSchema>,
  ) {
    return this.planning.updateShiftType(id, body);
  }

  @Get('assignments')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(scheduleAssignmentSchema)))
  assignments(
    @Query({ schema: z.object({ employmentId: z.uuid() }) }) q: { employmentId: string },
  ) {
    return this.planning.assignments(q.employmentId);
  }

  @Post('assignments')
  @TenantAccess(PLAN)
  @ApiOperation({ summary: 'Attribue un horaire à date (clôt l’attribution précédente)' })
  @ApiCreatedResponse(ok(z.array(scheduleAssignmentSchema)))
  assign(
    @Body({ schema: scheduleAssignmentInputSchema })
    body: Out<typeof scheduleAssignmentInputSchema>,
  ) {
    return this.planning.assign(body);
  }

  @Get('planning')
  @TenantAccess()
  @ApiOperation({ summary: 'Planning d’équipe (31 jours au plus) des personnes de mon périmètre' })
  @ApiOkResponse(ok(planningSchema))
  team(
    @Query({ schema: range.extend({ companyId: z.uuid().optional() }) })
    q: {
      from: string;
      to: string;
      companyId?: string;
    },
  ) {
    return this.planning.planning(q);
  }

  @Get('me/planning')
  @TenantAccess()
  @ApiOkResponse(ok(planningSchema))
  myPlanning(@Query({ schema: range }) q: { from: string; to: string }) {
    return this.planning.myPlanning(q);
  }

  @Put('planning/:employmentId/days')
  @TenantAccess(PLAN)
  @ApiOperation({
    summary: 'Ajuste un jour (poste type, plage horaire ou repos) ; jamais son propre planning',
  })
  @ApiOkResponse(ok(planningDaySchema))
  setDay(
    @Param('employmentId', uuid) employmentId: string,
    @Body({ schema: plannedDayInputSchema }) body: Out<typeof plannedDayInputSchema>,
  ) {
    return this.planning.setDay(employmentId, body, (tx, e, date) =>
      this.attendance.recompute(tx, e, [date]),
    );
  }

  @Delete('planning/:employmentId/days/:date')
  @TenantAccess(PLAN)
  @ApiOperation({ summary: 'Retour à l’horaire attribué pour ce jour' })
  @ApiOkResponse(ok(planningDaySchema))
  resetDay(
    @Param('employmentId', uuid) employmentId: string,
    @Param('date', isoDate) date: string,
  ) {
    return this.planning.resetDay(employmentId, date, (tx, e, d) =>
      this.attendance.recompute(tx, e, [d]),
    );
  }
}

/** Pointages, présences, anomalies, feuilles de temps : /api/v1/time */
@ApiTags('time')
@Controller({ path: 'time' })
@RequiresModule('time')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly timesheets: TimesheetsService,
  ) {}

  @Get('me/today')
  @TenantAccess()
  @ApiOkResponse(ok(myTodaySchema))
  today() {
    return this.attendance.today();
  }

  @Post('me/punch')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Pointer dans l’application (si autorisé, depuis un réseau autorisé)' })
  @ApiOkResponse(ok(myTodaySchema))
  punch(@Body({ schema: webPunchSchema }) body: Out<typeof webPunchSchema>) {
    return this.attendance.webPunch(body.direction);
  }

  @Get('me/attendance')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(attendanceDaySchema)))
  myAttendance(@Query({ schema: range }) q: { from: string; to: string }) {
    return this.attendance.myAttendance(q);
  }

  @Get('attendance')
  @TenantAccess('time.attendance:read')
  @ApiOperation({ summary: 'Journées calculées des personnes de mon périmètre (62 jours au plus)' })
  @ApiOkResponse(ok(z.array(attendanceDaySchema)))
  list(@Query({ schema: attendanceQuerySchema }) q: Out<typeof attendanceQuerySchema>) {
    return this.attendance.attendance(q);
  }

  @Post('punches')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Saisie motivée d’un pointage par le manager (oubli de badge…)' })
  @ApiCreatedResponse(ok(punchSchema))
  addPunch(@Body({ schema: manualPunchSchema }) body: Out<typeof manualPunchSchema>) {
    return this.attendance.addPunch(body);
  }

  @Post('punches/:id/cancel')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Annulation motivée (le pointage reste tracé)' })
  @ApiOkResponse(ok(punchSchema))
  cancelPunch(
    @Param('id', uuid) id: string,
    @Body({ schema: cancelPunchSchema }) body: Out<typeof cancelPunchSchema>,
  ) {
    return this.attendance.cancelPunch(id, body.reason);
  }

  @Post('days/compute')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Recalcule les journées passées de mon périmètre (62 jours au plus)' })
  @ApiOkResponse(ok(z.object({ employments: z.number(), days: z.number() })))
  compute(@Body({ schema: computeDaysSchema }) body: Out<typeof computeDaysSchema>) {
    return this.attendance.compute(body.from, body.to);
  }

  @Post('days/:employmentId/:date/resolve')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(attendanceDaySchema))
  resolve(
    @Param('employmentId', uuid) employmentId: string,
    @Param('date', isoDate) date: string,
    @Body({ schema: resolveDaySchema }) body: Out<typeof resolveDaySchema>,
  ) {
    return this.attendance.resolve(employmentId, date, body);
  }

  @Get('me/timesheets/:weekStart')
  @TenantAccess()
  @ApiOkResponse(ok(timesheetSchema))
  myWeek(@Param('weekStart', isoDate) weekStart: string) {
    return this.timesheets.myWeek(weekStart);
  }

  @Put('me/timesheets/:weekStart')
  @TenantAccess()
  @ApiOkResponse(ok(timesheetSchema))
  saveWeek(
    @Param('weekStart', isoDate) weekStart: string,
    @Body({ schema: saveTimesheetSchema }) body: Out<typeof saveTimesheetSchema>,
  ) {
    return this.timesheets.save(weekStart, body);
  }

  @Post('me/timesheets/:weekStart/submit')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Envoi pour validation (le manager est prévenu)' })
  @ApiOkResponse(ok(timesheetSchema))
  submitWeek(@Param('weekStart', isoDate) weekStart: string) {
    return this.timesheets.submit(weekStart);
  }

  @Get('timesheets/pending')
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(z.array(timesheetSchema)))
  pending() {
    return this.timesheets.pending();
  }

  @Post('timesheets/:id/decide')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(timesheetSchema))
  decide(
    @Param('id', uuid) id: string,
    @Body({ schema: decideTimesheetSchema }) body: Out<typeof decideTimesheetSchema>,
  ) {
    return this.timesheets.decide(id, body);
  }
}

/** Connecteurs de pointeuses et badges : /api/v1/time */
@ApiTags('time')
@Controller({ path: 'time' })
@RequiresModule('time')
export class ConnectorsController {
  constructor(private readonly connectors: ConnectorsService) {}

  @Get('connectors')
  @TenantAccess(CONNECTORS)
  @ApiOkResponse(ok(z.array(connectorSchema)))
  list() {
    return this.connectors.list();
  }

  @Post('connectors')
  @TenantAccess(CONNECTORS)
  @ApiCreatedResponse(ok(connectorSchema))
  create(@Body({ schema: connectorInputSchema }) body: Out<typeof connectorInputSchema>) {
    return this.connectors.create(body);
  }

  @Get('connectors/:id')
  @TenantAccess(CONNECTORS)
  @ApiOkResponse(ok(connectorSchema))
  get(@Param('id', uuid) id: string) {
    return this.connectors.get(id);
  }

  @Patch('connectors/:id')
  @TenantAccess(CONNECTORS)
  @ApiOkResponse(ok(connectorSchema))
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateConnectorSchema }) body: Out<typeof updateConnectorSchema>,
  ) {
    return this.connectors.update(id, body);
  }

  @Post('connectors/:id/key')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @TenantAccess(CONNECTORS)
  @ApiOperation({
    summary: 'Émet la clé d’envoi (affichée une seule fois ; remplace la précédente)',
  })
  @ApiOkResponse(ok(ingestKeySchema))
  issueKey(@Param('id', uuid) id: string) {
    return this.connectors.issueKey(id);
  }

  @Post('connectors/:id/file')
  @HttpCode(200)
  @TenantAccess(CONNECTORS)
  @ApiOperation({
    summary: 'Dépôt d’un fichier CSV / XLSX (simulation par défaut ; simulate=false pour intégrer)',
  })
  @ApiConsumes('application/octet-stream')
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ApiOkResponse(ok(ingestResultSchema))
  file(
    @Param('id', uuid) id: string,
    @Query({ schema: z.object({ simulate: z.stringbool().default(true) }) })
    q: { simulate: boolean },
    @Req() req: Request,
  ) {
    if (!Buffer.isBuffer(req.body))
      throw new FileRejectedError('Send the file content as application/octet-stream.');
    if (req.body.length > 10 * 1024 * 1024)
      throw new DomainError(ErrorCode.PAYLOAD_TOO_LARGE, 413, 'The file is too large.');
    const name = req.headers['x-file-name'];
    return this.connectors.uploadFile(
      id,
      req.body,
      sanitizeFileName(Array.isArray(name) ? name[0] : name, 'pointages.csv'),
      q.simulate,
    );
  }

  @Post('connectors/:id/pull')
  @HttpCode(200)
  @TenantAccess(CONNECTORS)
  @ApiOperation({ summary: 'Interroge l’API maintenant (intègre les pointages)' })
  @ApiOkResponse(ok(ingestResultSchema))
  pull(@Param('id', uuid) id: string) {
    return this.connectors.pull(id, 'PULL', currentTenantActor().userId);
  }

  @Post('connectors/:id/test')
  @HttpCode(200)
  @TenantAccess(CONNECTORS)
  @ApiOperation({ summary: 'Teste la connexion : lecture et contrôle, rien n’est enregistré' })
  @ApiOkResponse(ok(ingestResultSchema))
  test(@Param('id', uuid) id: string) {
    return this.connectors.pull(id, 'TEST', currentTenantActor().userId);
  }

  @Get('connectors/:id/runs')
  @TenantAccess(CONNECTORS)
  @ApiOkResponse(ok(z.array(connectorRunSchema)))
  runs(@Param('id', uuid) id: string) {
    return this.connectors.runs(id);
  }

  @Get('badges')
  @TenantAccess(CONNECTORS)
  @ApiOkResponse(ok(z.array(badgeSchema)))
  badges(
    @Query({ schema: z.object({ employmentId: z.uuid().optional() }) })
    q: {
      employmentId?: string;
    },
  ) {
    return this.connectors.badges(q.employmentId);
  }

  @Post('badges')
  @TenantAccess(CONNECTORS)
  @ApiCreatedResponse(ok(z.array(badgeSchema)))
  addBadge(@Body({ schema: badgeInputSchema }) body: Out<typeof badgeInputSchema>) {
    return this.connectors.addBadge(body);
  }

  @Post('badges/:id/deactivate')
  @HttpCode(200)
  @TenantAccess(CONNECTORS)
  @ApiOkResponse(ok(z.array(badgeSchema)))
  deactivateBadge(@Param('id', uuid) id: string) {
    return this.connectors.deactivateBadge(id);
  }
}

/** Réception des pointages envoyés par un système externe : /api/v1/time/ingest */
@ApiTags('time')
@Controller({ path: 'time/ingest' })
export class TimeIngestController {
  constructor(private readonly connectors: ConnectorsService) {}

  @Post()
  @HttpCode(200)
  @Public()
  @ApiOperation({
    summary:
      'Envoi de pointages (JSON ou CSV) : Authorization: Bearer <clé>, X-GHR-Timestamp, X-GHR-Signature: sha256=HMAC(clé, "<horodatage>.<corps>")',
  })
  @ApiOkResponse(ok(ingestResultSchema))
  ingest(@Req() req: Request & { rawBody?: Buffer }) {
    const header = (name: string) => {
      const v = req.headers[name];
      return Array.isArray(v) ? v[0] : v;
    };
    return this.connectors.ingest({
      authorization: header('authorization'),
      timestamp: header('x-ghr-timestamp'),
      signature: header('x-ghr-signature'),
      contentType: header('content-type'),
      rawBody: req.rawBody,
      body: req.body,
    });
  }
}

/** Temps et présences (T5-18, ADR-071) — module sous licence « time » */
@Module({
  imports: [WorkflowModule, EmployeeModule],
  controllers: [
    TimePlanningController,
    AttendanceController,
    ConnectorsController,
    TimeIngestController,
    OvertimeController,
  ],
  providers: [
    TimePlanningService,
    AttendanceService,
    TimesheetsService,
    ConnectorsService,
    OvertimeService,
    TimeRunner,
  ],
})
export class TimeModule {}

/** Pour la paie (envoi des heures supplémentaires dans les variables, ADR-074) */
export { employmentSelect, toPerson } from './time-common.js';
