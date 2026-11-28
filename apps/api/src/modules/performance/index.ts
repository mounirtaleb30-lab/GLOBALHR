import {
  REVIEW_STATUSES,
  assignEvaluatorSchema,
  campaignInputSchema,
  campaignPreviewSchema,
  campaignSchema,
  developmentActionInputSchema,
  hrDecisionSchema,
  objectiveInputSchema,
  planReviewInterviewSchema,
  returnObjectivesSchema,
  reviewDetailSchema,
  reviewInterviewReportSchema,
  reviewSummarySchema,
  reviewTemplateInputSchema,
  reviewTemplateSchema,
  saveAnswersSchema,
  signReviewSchema,
  updateCampaignSchema,
  updateDevelopmentActionSchema,
  updateObjectiveSchema,
  updateReviewTemplateSchema,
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
import { RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { EmployeeModule } from '../employee/index.js';
import { TrainingModule } from '../training/index.js';
import { WorkflowModule } from '../workflow/index.js';
import { PerformanceCampaignsService } from './performance-campaigns.service.js';
import { PerformanceRunner } from './performance-runner.js';
import { ReviewsService } from './reviews.service.js';

const uuid = { schema: z.uuid() };
const CAMPAIGNS = 'performance.campaign:manage' as const;
const ok = (schema: z.ZodType) => ({ schema: openApiSchema(schema) });
const review = ok(reviewDetailSchema);

/** Grilles et campagnes : /api/v1/performance */
@ApiTags('performance')
@Controller({ path: 'performance' })
@RequiresModule('performance')
export class PerformanceCampaignsController {
  constructor(private readonly campaigns: PerformanceCampaignsService) {}

  @Get('templates')
  @TenantAccess(CAMPAIGNS)
  @ApiOkResponse(ok(z.array(reviewTemplateSchema)))
  templates() {
    return this.campaigns.templates();
  }

  @Post('templates')
  @TenantAccess(CAMPAIGNS)
  @ApiCreatedResponse(ok(reviewTemplateSchema))
  createTemplate(
    @Body({ schema: reviewTemplateInputSchema }) body: z.output<typeof reviewTemplateInputSchema>,
  ) {
    return this.campaigns.createTemplate(body);
  }

  @Patch('templates/:id')
  @TenantAccess(CAMPAIGNS)
  @ApiOperation({
    summary: 'Sections figées dès la première utilisation (créer une nouvelle grille)',
  })
  @ApiOkResponse(ok(reviewTemplateSchema))
  updateTemplate(
    @Param('id', uuid) id: string,
    @Body({ schema: updateReviewTemplateSchema }) body: z.output<typeof updateReviewTemplateSchema>,
  ) {
    return this.campaigns.updateTemplate(id, body);
  }

  @Get('campaigns')
  @TenantAccess(CAMPAIGNS)
  @ApiOkResponse(ok(z.array(campaignSchema)))
  list() {
    return this.campaigns.campaigns();
  }

  @Post('campaigns')
  @TenantAccess(CAMPAIGNS)
  @ApiCreatedResponse(ok(campaignSchema))
  create(@Body({ schema: campaignInputSchema }) body: z.output<typeof campaignInputSchema>) {
    return this.campaigns.createCampaign(body);
  }

  @Get('campaigns/:id')
  @TenantAccess(CAMPAIGNS)
  @ApiOkResponse(ok(campaignSchema))
  get(@Param('id', uuid) id: string) {
    return this.campaigns.campaign(id);
  }

  @Patch('campaigns/:id')
  @TenantAccess(CAMPAIGNS)
  @ApiOkResponse(ok(campaignSchema))
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateCampaignSchema }) body: z.output<typeof updateCampaignSchema>,
  ) {
    return this.campaigns.updateCampaign(id, body);
  }

  @Get('campaigns/:id/preview')
  @TenantAccess(CAMPAIGNS)
  @ApiOperation({ summary: 'Personnes concernées, grille de chacun, évaluateurs manquants' })
  @ApiOkResponse(ok(campaignPreviewSchema))
  preview(@Param('id', uuid) id: string) {
    return this.campaigns.preview(id);
  }

  @Post('campaigns/:id/launch')
  @HttpCode(200)
  @TenantAccess(CAMPAIGNS)
  @ApiOperation({ summary: 'Crée un entretien par personne concernée et prévient chacun' })
  @ApiOkResponse(ok(campaignSchema))
  launch(@Param('id', uuid) id: string) {
    return this.campaigns.launch(id);
  }

  @Post('campaigns/:id/close')
  @HttpCode(200)
  @TenantAccess(CAMPAIGNS)
  @ApiOperation({ summary: 'Clôture : les entretiens non terminés sont annulés' })
  @ApiOkResponse(ok(campaignSchema))
  close(@Param('id', uuid) id: string) {
    return this.campaigns.close(id);
  }

  @Get('campaigns/:id/reviews')
  @TenantAccess(CAMPAIGNS)
  @ApiOkResponse(ok(z.array(reviewSummarySchema)))
  reviews(@Param('id', uuid) id: string) {
    return this.campaigns.reviews(id);
  }
}

/** Entretiens : /api/v1/performance/reviews */
@ApiTags('performance')
@Controller({ path: 'performance/reviews' })
@RequiresModule('performance')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  @TenantAccess()
  @ApiOperation({
    summary: 'Mes entretiens (mine), ceux que je conduis (team), ceux de mon périmètre (all)',
  })
  @ApiOkResponse(ok(z.array(reviewSummarySchema)))
  list(
    @Query({
      schema: z.object({
        scope: z.enum(['mine', 'team', 'all']).default('mine'),
        campaignId: z.uuid().optional(),
        status: z.enum(REVIEW_STATUSES).optional(),
      }),
    })
    q: {
      scope: 'mine' | 'team' | 'all';
      campaignId?: string;
      status?: (typeof REVIEW_STATUSES)[number];
    },
  ) {
    return this.reviews.list(q);
  }

  @Get(':id')
  @TenantAccess()
  @ApiOkResponse(review)
  get(@Param('id', uuid) id: string) {
    return this.reviews.get(id);
  }

  @Put(':id/self')
  @TenantAccess()
  @ApiOperation({ summary: 'Brouillon de l’auto-évaluation' })
  @ApiOkResponse(review)
  saveSelf(
    @Param('id', uuid) id: string,
    @Body({ schema: saveAnswersSchema }) body: z.output<typeof saveAnswersSchema>,
  ) {
    return this.reviews.saveAnswers(id, 'SELF', body.answers);
  }

  @Post(':id/self/submit')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(review)
  submitSelf(@Param('id', uuid) id: string) {
    return this.reviews.submitSelf(id);
  }

  @Put(':id/manager')
  @TenantAccess()
  @ApiOperation({ summary: 'Brouillon de l’évaluation (évaluateur)' })
  @ApiOkResponse(review)
  saveManager(
    @Param('id', uuid) id: string,
    @Body({ schema: saveAnswersSchema }) body: z.output<typeof saveAnswersSchema>,
  ) {
    return this.reviews.saveAnswers(id, 'MANAGER', body.answers);
  }

  @Post(':id/manager/submit')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(review)
  submitManager(@Param('id', uuid) id: string) {
    return this.reviews.submitManager(id);
  }

  @Post(':id/hr')
  @HttpCode(200)
  @TenantAccess('performance.review:manage')
  @ApiOkResponse(review)
  hr(
    @Param('id', uuid) id: string,
    @Body({ schema: hrDecisionSchema }) body: z.output<typeof hrDecisionSchema>,
  ) {
    return this.reviews.hrDecision(id, body);
  }

  @Post(':id/sign')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(review)
  sign(
    @Param('id', uuid) id: string,
    @Body({ schema: signReviewSchema }) body: z.output<typeof signReviewSchema>,
  ) {
    return this.reviews.sign(id, body.comment);
  }

  // ---- Processus ADR-086 : objectifs, entretien -------------------------------------
  @Post(':id/objectives/submit')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Étape 1 : le collaborateur soumet ses objectifs à son manager' })
  @ApiOkResponse(review)
  submitObjectives(@Param('id', uuid) id: string) {
    return this.reviews.submitObjectives(id);
  }

  @Post(':id/objectives/validate')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Étape 2 : objectifs validés (total 100 %)' })
  @ApiOkResponse(review)
  validateObjectives(@Param('id', uuid) id: string) {
    return this.reviews.validateObjectives(id);
  }

  @Post(':id/objectives/return')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Étape 2 : objectifs renvoyés au collaborateur, avec un commentaire' })
  @ApiOkResponse(review)
  returnObjectives(
    @Param('id', uuid) id: string,
    @Body({ schema: returnObjectivesSchema }) body: z.output<typeof returnObjectivesSchema>,
  ) {
    return this.reviews.returnObjectives(id, body);
  }

  @Post(':id/interview/plan')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Planifie l’entretien d’évaluation (le collaborateur est prévenu)' })
  @ApiOkResponse(review)
  planInterview(
    @Param('id', uuid) id: string,
    @Body({ schema: planReviewInterviewSchema }) body: z.output<typeof planReviewInterviewSchema>,
  ) {
    return this.reviews.planInterview(id, body);
  }

  @Put(':id/interview')
  @TenantAccess()
  @ApiOperation({ summary: 'Compte rendu de l’entretien (brouillon de l’évaluateur)' })
  @ApiOkResponse(review)
  saveInterview(
    @Param('id', uuid) id: string,
    @Body({ schema: reviewInterviewReportSchema })
    body: z.output<typeof reviewInterviewReportSchema>,
  ) {
    return this.reviews.saveInterviewReport(id, body);
  }

  @Patch(':id/evaluator')
  @TenantAccess('performance.review:manage')
  @ApiOkResponse(review)
  evaluator(
    @Param('id', uuid) id: string,
    @Body({ schema: assignEvaluatorSchema }) body: z.output<typeof assignEvaluatorSchema>,
  ) {
    return this.reviews.assignEvaluator(id, body.evaluatorUserId);
  }

  @Post(':id/objectives')
  @TenantAccess()
  @ApiCreatedResponse(review)
  addObjective(
    @Param('id', uuid) id: string,
    @Body({ schema: objectiveInputSchema }) body: z.output<typeof objectiveInputSchema>,
  ) {
    return this.reviews.addObjective(id, body);
  }

  @Patch(':id/objectives/:objectiveId')
  @TenantAccess()
  @ApiOkResponse(review)
  updateObjective(
    @Param('id', uuid) id: string,
    @Param('objectiveId', uuid) objectiveId: string,
    @Body({ schema: updateObjectiveSchema }) body: z.output<typeof updateObjectiveSchema>,
  ) {
    return this.reviews.updateObjective(id, objectiveId, body);
  }

  @Delete(':id/objectives/:objectiveId')
  @TenantAccess()
  @ApiOkResponse(review)
  removeObjective(@Param('id', uuid) id: string, @Param('objectiveId', uuid) objectiveId: string) {
    return this.reviews.removeObjective(id, objectiveId);
  }

  @Post(':id/actions')
  @TenantAccess()
  @ApiCreatedResponse(review)
  addAction(
    @Param('id', uuid) id: string,
    @Body({ schema: developmentActionInputSchema })
    body: z.output<typeof developmentActionInputSchema>,
  ) {
    return this.reviews.addAction(id, body);
  }

  @Patch(':id/actions/:actionId')
  @TenantAccess()
  @ApiOperation({ summary: 'Pendant l’entretien : modification ; une fois terminé : avancement' })
  @ApiOkResponse(review)
  updateAction(
    @Param('id', uuid) id: string,
    @Param('actionId', uuid) actionId: string,
    @Body({ schema: updateDevelopmentActionSchema })
    body: z.output<typeof updateDevelopmentActionSchema>,
  ) {
    return this.reviews.updateAction(id, actionId, body);
  }

  @Delete(':id/actions/:actionId')
  @TenantAccess()
  @ApiOkResponse(review)
  removeAction(@Param('id', uuid) id: string, @Param('actionId', uuid) actionId: string) {
    return this.reviews.removeAction(id, actionId);
  }
}

/** Entretiens et performance (T5-13, ADR-068) — module sous licence « performance » */
@Module({
  imports: [WorkflowModule, EmployeeModule, TrainingModule],
  controllers: [PerformanceCampaignsController, ReviewsController],
  providers: [PerformanceCampaignsService, ReviewsService, PerformanceRunner],
})
export class PerformanceModule {}

export { PerformanceRunner } from './performance-runner.js';
