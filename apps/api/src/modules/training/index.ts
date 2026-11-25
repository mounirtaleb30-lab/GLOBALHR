import { randomUUID } from 'node:crypto';
import {
  attestationSettingsSchema,
  assessSkillSchema,
  cancelTrainingSessionSchema,
  courseInputSchema,
  courseSchema,
  employeeSkillSchema,
  evaluationAnswersSchema,
  evaluationTaskSchema,
  myTrainingSchema,
  pageOf,
  questionnaireInputSchema,
  questionnaireSchema,
  skillCategoryInputSchema,
  skillCategorySchema,
  skillInputSchema,
  skillSchema,
  trainingAttendanceSchema,
  trainingDomainInputSchema,
  trainingDomainSchema,
  trainingEnrollSchema,
  trainingPlanInputSchema,
  trainingPlanSchema,
  trainingProviderInputSchema,
  trainingProviderSchema,
  trainingReasonInputSchema,
  trainingReasonSchema,
  trainingRequestInputSchema,
  trainingRequestQuerySchema,
  trainingRequestSchema,
  trainingSessionDetailSchema,
  trainingSessionInputSchema,
  trainingSessionSchema,
  updateCourseSchema,
  updateQuestionnaireSchema,
  updateSkillCategorySchema,
  updateSkillSchema,
  updateTrainingDomainSchema,
  updateTrainingPlanSchema,
  updateTrainingProviderSchema,
  updateTrainingReasonSchema,
  updateTrainingSessionSchema,
  DEFAULT_ATTESTATION,
  TRAINING_SESSION_STATUSES,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { RequestContext } from '../../core/context/request-context.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { sendPdf } from '../../core/pdf/send-pdf.js';
import { EmployeeModule } from '../employee/index.js';
import { WorkflowModule } from '../workflow/index.js';
import { renderAttestationPdf } from './attestation-pdf.js';
import { SkillsService } from './skills.service.js';
import { TrainingCatalogService } from './training-catalog.service.js';
import { TrainingPlansService } from './training-plans.service.js';
import { TrainingRequestsService } from './training-requests.service.js';
import { TrainingSessionsService } from './training-sessions.service.js';

const uuid = { schema: z.uuid() };
const CATALOG = 'training.catalog:manage' as const;
const SESSIONS = 'training.session:manage' as const;
const PLANS = 'training.plan:manage' as const;
const SKILLS = 'skill.referential:manage' as const;
const ok = (schema: z.ZodType) => ({ schema: openApiSchema(schema) });
const session = ok(trainingSessionDetailSchema);

/** Référentiels et catalogue : /api/v1/training */
@ApiTags('training')
@Controller({ path: 'training' })
@RequiresModule('training')
export class TrainingCatalogController {
  constructor(private readonly catalog: TrainingCatalogService) {}

  @Get('domains')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(trainingDomainSchema)))
  domains() {
    return this.catalog.domains();
  }

  @Post('domains')
  @TenantAccess(CATALOG)
  @ApiCreatedResponse(ok(trainingDomainSchema))
  createDomain(
    @Body({ schema: trainingDomainInputSchema }) body: z.output<typeof trainingDomainInputSchema>,
  ) {
    return this.catalog.createDomain(body);
  }

  @Patch('domains/:id')
  @TenantAccess(CATALOG)
  @ApiOkResponse(ok(trainingDomainSchema))
  updateDomain(
    @Param('id', uuid) id: string,
    @Body({ schema: updateTrainingDomainSchema }) body: z.output<typeof updateTrainingDomainSchema>,
  ) {
    return this.catalog.updateDomain(id, body);
  }

  @Delete('domains/:id')
  @HttpCode(204)
  @TenantAccess(CATALOG)
  deleteDomain(@Param('id', uuid) id: string) {
    return this.catalog.deleteDomain(id);
  }

  @Get('providers')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(trainingProviderSchema)))
  providers() {
    return this.catalog.providers();
  }

  @Post('providers')
  @TenantAccess(CATALOG)
  @ApiCreatedResponse(ok(trainingProviderSchema))
  createProvider(
    @Body({ schema: trainingProviderInputSchema })
    body: z.output<typeof trainingProviderInputSchema>,
  ) {
    return this.catalog.createProvider(body);
  }

  @Patch('providers/:id')
  @TenantAccess(CATALOG)
  @ApiOkResponse(ok(trainingProviderSchema))
  updateProvider(
    @Param('id', uuid) id: string,
    @Body({ schema: updateTrainingProviderSchema })
    body: z.output<typeof updateTrainingProviderSchema>,
  ) {
    return this.catalog.updateProvider(id, body);
  }

  @Delete('providers/:id')
  @HttpCode(204)
  @TenantAccess(CATALOG)
  deleteProvider(@Param('id', uuid) id: string) {
    return this.catalog.deleteProvider(id);
  }

  @Get('reasons')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(trainingReasonSchema)))
  reasons() {
    return this.catalog.reasons();
  }

  @Post('reasons')
  @TenantAccess(CATALOG)
  @ApiCreatedResponse(ok(trainingReasonSchema))
  createReason(
    @Body({ schema: trainingReasonInputSchema }) body: z.output<typeof trainingReasonInputSchema>,
  ) {
    return this.catalog.createReason(body);
  }

  @Post('reasons/standard')
  @HttpCode(200)
  @TenantAccess(CATALOG)
  @ApiOperation({ summary: 'Ajoute les motifs standard (ceux qui existent restent inchangés)' })
  @ApiOkResponse(ok(z.array(trainingReasonSchema)))
  installReasons() {
    return this.catalog.installStandardReasons();
  }

  @Patch('reasons/:id')
  @TenantAccess(CATALOG)
  @ApiOkResponse(ok(trainingReasonSchema))
  updateReason(
    @Param('id', uuid) id: string,
    @Body({ schema: updateTrainingReasonSchema }) body: z.output<typeof updateTrainingReasonSchema>,
  ) {
    return this.catalog.updateReason(id, body);
  }

  @Get('questionnaires')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(questionnaireSchema)))
  questionnaires() {
    return this.catalog.questionnaires();
  }

  @Post('questionnaires')
  @TenantAccess(CATALOG)
  @ApiCreatedResponse(ok(questionnaireSchema))
  createQuestionnaire(
    @Body({ schema: questionnaireInputSchema }) body: z.output<typeof questionnaireInputSchema>,
  ) {
    return this.catalog.createQuestionnaire(body);
  }

  @Patch('questionnaires/:id')
  @TenantAccess(CATALOG)
  @ApiOperation({ summary: 'Questions figées dès la première évaluation (dupliquer pour changer)' })
  @ApiOkResponse(ok(questionnaireSchema))
  updateQuestionnaire(
    @Param('id', uuid) id: string,
    @Body({ schema: updateQuestionnaireSchema }) body: z.output<typeof updateQuestionnaireSchema>,
  ) {
    return this.catalog.updateQuestionnaire(id, body);
  }

  @Get('courses')
  @TenantAccess()
  @ApiOperation({
    summary: 'Catalogue (formations actives ; toutes avec ?all=true pour le gestionnaire)',
  })
  @ApiOkResponse(ok(z.array(courseSchema)))
  courses(
    @Query({ schema: z.object({ all: z.enum(['true', 'false']).optional() }) }) q: { all?: string },
  ) {
    return this.catalog.courses(q.all === 'true');
  }

  @Get('courses/:id')
  @TenantAccess()
  @ApiOkResponse(ok(courseSchema))
  course(@Param('id', uuid) id: string) {
    return this.catalog.course(id);
  }

  @Post('courses')
  @TenantAccess(CATALOG)
  @ApiCreatedResponse(ok(courseSchema))
  createCourse(@Body({ schema: courseInputSchema }) body: z.output<typeof courseInputSchema>) {
    return this.catalog.createCourse(body);
  }

  @Patch('courses/:id')
  @TenantAccess(CATALOG)
  @ApiOkResponse(ok(courseSchema))
  updateCourse(
    @Param('id', uuid) id: string,
    @Body({ schema: updateCourseSchema }) body: z.output<typeof updateCourseSchema>,
  ) {
    return this.catalog.updateCourse(id, body);
  }

  @Get('settings/attestation')
  @TenantAccess(CATALOG)
  @ApiOkResponse(ok(attestationSettingsSchema))
  attestation() {
    return this.catalog.attestationSettings();
  }

  @Put('settings/attestation')
  @TenantAccess(CATALOG)
  @ApiOkResponse(ok(attestationSettingsSchema))
  saveAttestation(
    @Body({ schema: attestationSettingsSchema }) body: z.output<typeof attestationSettingsSchema>,
  ) {
    return this.catalog.saveAttestationSettings(body);
  }

  @Post('settings/attestation/preview')
  @HttpCode(200)
  @TenantAccess(CATALOG)
  @ApiOperation({ summary: 'Aperçu de l’attestation sur des données d’exemple' })
  @ApiProduces('application/pdf')
  async previewAttestation(
    @Body({ schema: attestationSettingsSchema }) body: z.output<typeof attestationSettingsSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const pdf = await renderAttestationPdf({
      settings: body ?? DEFAULT_ATTESTATION,
      companyName: 'Atlas Maroc',
      identifiers: [{ label: "N° d'immatriculation", value: '123456' }],
      employeeName: 'Sara Alami',
      courseTitle: 'Management d’équipe',
      providerName: 'Institut Exemple',
      startDate: '2026-12-01',
      endDate: '2026-12-03',
      hours: 21,
      issuedAt: new Date('2026-12-04T00:00:00Z'),
      watermark: 'EXEMPLE',
    });
    return sendPdf(res, pdf, 'apercu-attestation.pdf');
  }
}

/** Sessions, inscriptions, présences, clôture, attestations : /api/v1/training/sessions */
@ApiTags('training')
@Controller({ path: 'training' })
@RequiresModule('training')
export class TrainingSessionsController {
  constructor(private readonly sessions: TrainingSessionsService) {}

  @Get('sessions')
  @TenantAccess(SESSIONS)
  @ApiOkResponse(ok(z.array(trainingSessionSchema)))
  list(
    @Query({
      schema: z.object({
        companyId: z.uuid().optional(),
        status: z.enum(TRAINING_SESSION_STATUSES).optional(),
        year: z.coerce.number().int().min(2000).max(2100).optional(),
      }),
    })
    q: {
      companyId?: string;
      status?: (typeof TRAINING_SESSION_STATUSES)[number];
      year?: number;
    },
  ) {
    return this.sessions.list(q);
  }

  @Post('sessions')
  @TenantAccess(SESSIONS)
  @ApiCreatedResponse(session)
  create(
    @Body({ schema: trainingSessionInputSchema }) body: z.output<typeof trainingSessionInputSchema>,
  ) {
    return this.sessions.create(body);
  }

  @Get('sessions/:id')
  @TenantAccess(SESSIONS)
  @ApiOkResponse(session)
  get(@Param('id', uuid) id: string) {
    return this.sessions.get(id);
  }

  @Patch('sessions/:id')
  @TenantAccess(SESSIONS)
  @ApiOkResponse(session)
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateTrainingSessionSchema })
    body: z.output<typeof updateTrainingSessionSchema>,
  ) {
    return this.sessions.update(id, body);
  }

  @Post('sessions/:id/confirm')
  @HttpCode(200)
  @TenantAccess(SESSIONS)
  @ApiOkResponse(session)
  confirm(@Param('id', uuid) id: string) {
    return this.sessions.confirm(id);
  }

  @Post('sessions/:id/cancel')
  @HttpCode(200)
  @TenantAccess(SESSIONS)
  @ApiOkResponse(session)
  cancel(
    @Param('id', uuid) id: string,
    @Body({ schema: cancelTrainingSessionSchema })
    body: z.output<typeof cancelTrainingSessionSchema>,
  ) {
    return this.sessions.cancel(id, body.reason);
  }

  @Post('sessions/:id/complete')
  @HttpCode(200)
  @TenantAccess(SESSIONS)
  @ApiOperation({
    summary:
      'Clôture : compétences acquises, évaluation à chaud ouverte, à froid programmée, attestations',
  })
  @ApiOkResponse(session)
  complete(@Param('id', uuid) id: string) {
    return this.sessions.complete(id);
  }

  @Post('sessions/:id/participants')
  @TenantAccess(SESSIONS)
  @ApiCreatedResponse(session)
  enroll(
    @Param('id', uuid) id: string,
    @Body({ schema: trainingEnrollSchema }) body: z.output<typeof trainingEnrollSchema>,
  ) {
    return this.sessions.enroll(id, body);
  }

  @Delete('sessions/:id/participants/:participantId')
  @TenantAccess(SESSIONS)
  @ApiOkResponse(session)
  unenroll(@Param('id', uuid) id: string, @Param('participantId', uuid) participantId: string) {
    return this.sessions.unenroll(id, participantId);
  }

  @Put('sessions/:id/participants/:participantId/attendance')
  @TenantAccess(SESSIONS)
  @ApiOkResponse(session)
  attendance(
    @Param('id', uuid) id: string,
    @Param('participantId', uuid) participantId: string,
    @Body({ schema: trainingAttendanceSchema }) body: z.output<typeof trainingAttendanceSchema>,
  ) {
    return this.sessions.attendance(id, participantId, body);
  }

  @Get('participants/:participantId/attestation')
  @TenantAccess(SESSIONS)
  @ApiProduces('application/pdf')
  async attestation(
    @Param('participantId', uuid) participantId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { pdf, fileName } = await this.sessions.attestationFor(participantId);
    return sendPdf(res, pdf, fileName);
  }
}

/** Demandes et plans : /api/v1/training/requests, /api/v1/training/plans */
@ApiTags('training')
@Controller({ path: 'training' })
@RequiresModule('training')
export class TrainingRequestsController {
  constructor(
    private readonly requests: TrainingRequestsService,
    private readonly plans: TrainingPlansService,
  ) {}

  @Get('requests')
  @TenantAccess()
  @ApiOperation({ summary: 'Mes demandes et celles de mon périmètre' })
  @ApiOkResponse(ok(pageOf(trainingRequestSchema)))
  list(
    @Query({ schema: trainingRequestQuerySchema }) q: z.output<typeof trainingRequestQuerySchema>,
  ) {
    return this.requests.list(q);
  }

  @Post('requests')
  @TenantAccess()
  @ApiOperation({
    summary: 'Demande motivée (circuit de validation) ; saisie directe par les RH pour autrui',
  })
  @ApiCreatedResponse(ok(trainingRequestSchema))
  create(
    @Body({ schema: trainingRequestInputSchema }) body: z.output<typeof trainingRequestInputSchema>,
  ) {
    return this.requests.create(body);
  }

  @Get('requests/:id')
  @TenantAccess()
  @ApiOkResponse(ok(trainingRequestSchema))
  get(@Param('id', uuid) id: string) {
    return this.requests.get(id);
  }

  @Post('requests/:id/withdraw')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(trainingRequestSchema))
  withdraw(@Param('id', uuid) id: string) {
    return this.requests.withdraw(id);
  }

  @Post('requests/:id/cancel')
  @HttpCode(200)
  @TenantAccess('training.request:manage')
  @ApiOkResponse(ok(trainingRequestSchema))
  cancel(@Param('id', uuid) id: string) {
    return this.requests.cancel(id);
  }

  @Get('plans')
  @TenantAccess(PLANS)
  @ApiOkResponse(ok(z.array(trainingPlanSchema)))
  listPlans(
    @Query({ schema: z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() }) })
    q: {
      year?: number;
    },
  ) {
    return this.plans.list(q.year);
  }

  @Post('plans')
  @TenantAccess(PLANS)
  @ApiCreatedResponse(ok(trainingPlanSchema))
  createPlan(
    @Body({ schema: trainingPlanInputSchema }) body: z.output<typeof trainingPlanInputSchema>,
  ) {
    return this.plans.create(body);
  }

  @Get('plans/:id')
  @TenantAccess(PLANS)
  @ApiOkResponse(ok(trainingPlanSchema))
  getPlan(@Param('id', uuid) id: string) {
    return this.plans.get(id);
  }

  @Patch('plans/:id')
  @TenantAccess(PLANS)
  @ApiOkResponse(ok(trainingPlanSchema))
  updatePlan(
    @Param('id', uuid) id: string,
    @Body({ schema: updateTrainingPlanSchema }) body: z.output<typeof updateTrainingPlanSchema>,
  ) {
    return this.plans.update(id, body);
  }
}

/** Mes formations, attestations et évaluations : /api/v1/account */
@ApiTags('training')
@Controller({ path: 'account' })
@RequiresModule('training')
export class AccountTrainingController {
  constructor(private readonly sessions: TrainingSessionsService) {}

  @Get('trainings')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(myTrainingSchema)))
  mine() {
    return this.sessions.myTrainings();
  }

  @Get('trainings/:participantId/attestation')
  @TenantAccess()
  @ApiProduces('application/pdf')
  async attestation(
    @Param('participantId', uuid) participantId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { pdf, fileName } = await this.sessions.myAttestation(participantId);
    return sendPdf(res, pdf, fileName);
  }

  @Get('training-evaluations')
  @TenantAccess()
  @ApiOperation({ summary: 'Évaluations de formation dont je suis le répondant' })
  @ApiOkResponse(ok(z.array(evaluationTaskSchema)))
  evaluations() {
    return this.sessions.myEvaluations();
  }

  @Post('training-evaluations/:id')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(z.array(evaluationTaskSchema)))
  submit(
    @Param('id', uuid) id: string,
    @Body({ schema: evaluationAnswersSchema }) body: z.output<typeof evaluationAnswersSchema>,
  ) {
    return this.sessions.submitEvaluation(id, body);
  }
}

/** Référentiel de compétences et compétences des collaborateurs (module « skill ») */
@ApiTags('skills')
@Controller()
@RequiresModule('skill')
export class SkillsController {
  constructor(private readonly skills: SkillsService) {}

  @Get('skills/categories')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(skillCategorySchema)))
  categories() {
    return this.skills.categories();
  }

  @Post('skills/categories')
  @TenantAccess(SKILLS)
  @ApiCreatedResponse(ok(skillCategorySchema))
  createCategory(
    @Body({ schema: skillCategoryInputSchema }) body: z.output<typeof skillCategoryInputSchema>,
  ) {
    return this.skills.createCategory(body);
  }

  @Patch('skills/categories/:id')
  @TenantAccess(SKILLS)
  @ApiOkResponse(ok(skillCategorySchema))
  updateCategory(
    @Param('id', uuid) id: string,
    @Body({ schema: updateSkillCategorySchema }) body: z.output<typeof updateSkillCategorySchema>,
  ) {
    return this.skills.updateCategory(id, body);
  }

  @Delete('skills/categories/:id')
  @HttpCode(204)
  @TenantAccess(SKILLS)
  deleteCategory(@Param('id', uuid) id: string) {
    return this.skills.deleteCategory(id);
  }

  @Get('skills')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(skillSchema)))
  list() {
    return this.skills.skills();
  }

  @Post('skills')
  @TenantAccess(SKILLS)
  @ApiCreatedResponse(ok(skillSchema))
  create(@Body({ schema: skillInputSchema }) body: z.output<typeof skillInputSchema>) {
    return this.skills.createSkill(body);
  }

  @Patch('skills/:id')
  @TenantAccess(SKILLS)
  @ApiOkResponse(ok(skillSchema))
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateSkillSchema }) body: z.output<typeof updateSkillSchema>,
  ) {
    return this.skills.updateSkill(id, body);
  }

  @Get('employees/:id/skills')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(employeeSkillSchema)))
  employeeSkills(@Param('id', uuid) id: string) {
    return this.skills.employeeSkills(id);
  }

  @Post('employees/:id/skills')
  @HttpCode(200)
  @TenantAccess('skill.employee:assess')
  @ApiOperation({ summary: 'Auto-déclaration (soi-même) ou évaluation (manager, RH)' })
  @ApiOkResponse(ok(z.array(employeeSkillSchema)))
  assess(
    @Param('id', uuid) id: string,
    @Body({ schema: assessSkillSchema }) body: z.output<typeof assessSkillSchema>,
  ) {
    return this.skills.assess(id, body);
  }

  @Delete('employees/:id/skills/:skillId')
  @TenantAccess('skill.employee:assess')
  @ApiOkResponse(ok(z.array(employeeSkillSchema)))
  remove(
    @Param('id', uuid) id: string,
    @Param('skillId', uuid) skillId: string,
    @Query({ schema: z.object({ source: z.enum(['SELF', 'ASSESSED']) }) })
    q: { source: 'SELF' | 'ASSESSED' },
  ) {
    return this.skills.remove(id, skillId, q.source);
  }
}

/**
 * Évaluations à froid arrivées à échéance : répondants prévenus (une fois), toutes les heures
 * (même réglage que les relances des validations).
 */
@Injectable()
export class TrainingEvaluationsScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private stopping = false;
  private running: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly db: TenantDatabase,
    private readonly sessions: TrainingSessionsService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(TrainingEvaluationsScheduler.name);
  }

  onApplicationBootstrap(): void {
    if (!this.config.NOTIFICATIONS_REMINDERS_ENABLED) return;
    const tick = () => {
      if (this.stopping) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Evaluation sweep failed'))
        .finally(() => {
          if (!this.stopping)
            this.timer = setTimeout(tick, this.config.NOTIFICATIONS_REMINDER_INTERVAL_MS);
        });
    };
    this.timer = setTimeout(tick, 45_000);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  /** Clients ayant le module « training » activé */
  async sweep(): Promise<number> {
    const tenants = await this.prisma.client.tenantModule.findMany({
      where: { moduleCode: 'training', enabled: true, tenant: { status: 'ACTIVE' } },
      select: { tenantId: true },
    });
    let total = 0;
    for (const { tenantId } of tenants) {
      if (this.stopping) break;
      total += await RequestContext.run(
        { requestId: `training-evaluations-${randomUUID()}`, tenantId },
        () => this.db.run((tx) => this.sessions.notifyDueEvaluations(tx)),
      );
    }
    return total;
  }
}

/**
 * Formation et compétences (T5-12, ADR-067). Modules sous licence : « training » (catalogue,
 * sessions, demandes, plans, évaluations) et « skill » (référentiel, compétences).
 */
@Module({
  imports: [WorkflowModule, EmployeeModule],
  controllers: [
    TrainingCatalogController,
    TrainingSessionsController,
    TrainingRequestsController,
    AccountTrainingController,
    SkillsController,
  ],
  providers: [
    TrainingCatalogService,
    SkillsService,
    TrainingSessionsService,
    TrainingRequestsService,
    TrainingPlansService,
    TrainingEvaluationsScheduler,
  ],
  exports: [
    TrainingSessionsService,
    TrainingEvaluationsScheduler,
    TrainingRequestsService,
    TrainingCatalogService,
    SkillsService,
  ],
})
export class TrainingModule {}

export { TrainingRequestsService } from './training-requests.service.js';
export { TrainingCatalogService } from './training-catalog.service.js';
export { SkillsService } from './skills.service.js';
export { TrainingSessionsService } from './training-sessions.service.js';
