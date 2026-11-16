import {
  addRespondentsSchema,
  assignProposerSchema,
  calibrateAssessmentSchema,
  feedbackAnswersSchema,
  feedbackRequestInputSchema,
  feedbackRequestSchema,
  feedbackResultsSchema,
  feedbackTaskSchema,
  feedbackTemplateInputSchema,
  feedbackTemplateSchema,
  mobilityManagerCommentSchema,
  mobilityWishInputSchema,
  mobilityWishSchema,
  poolDetailSchema,
  poolInputSchema,
  poolMemberInputSchema,
  poolSchema,
  positionDetailSchema,
  positionInputSchema,
  positionSchema,
  proposeAssessmentSchema,
  successorInputSchema,
  talentAssessmentSchema,
  talentProfileSchema,
  talentSessionInputSchema,
  talentSessionSchema,
  talentSettingsSchema,
  updateFeedbackTemplateSchema,
  updateMobilityWishSchema,
  updatePoolSchema,
  updatePositionSchema,
  updateSuccessorSchema,
  updateTalentSessionSchema,
  updateTalentSettingsSchema,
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
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { ForbiddenError } from '../../core/errors/domain-error.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { EmployeeModule } from '../employee/index.js';
import { WorkflowModule } from '../workflow/index.js';
import { FeedbackService } from './feedback.service.js';
import { MobilityService } from './mobility.service.js';
import { SuccessionService } from './succession.service.js';
import { TalentProfileService } from './talent-profile.service.js';
import { TalentReviewsService } from './talent-reviews.service.js';
import { TalentSettingsService } from './talent-settings.service.js';

const uuid = { schema: z.uuid() };
const REVIEW = 'talent.review:manage' as const;
const SUCCESSION = 'talent.succession:manage' as const;
const ok = (schema: z.ZodType) => ({ schema: openApiSchema(schema) });
type Out<T extends z.ZodType> = z.output<T>;

/** Paramètres, revues des talents et positionnements : /api/v1/talent */
@ApiTags('talent')
@Controller({ path: 'talent' })
@RequiresModule('talent')
export class TalentReviewsController {
  constructor(
    private readonly settings: TalentSettingsService,
    private readonly reviews: TalentReviewsService,
  ) {}

  @Get('settings')
  @TenantAccess(REVIEW)
  @ApiOkResponse(ok(talentSettingsSchema))
  getSettings() {
    return this.settings.settings();
  }

  @Put('settings')
  @TenantAccess(REVIEW)
  @ApiOperation({
    summary: 'Critères de potentiel (figés dans chaque revue au lancement), seuil d’anonymat',
  })
  @ApiOkResponse(ok(talentSettingsSchema))
  updateSettings(
    @Body({ schema: updateTalentSettingsSchema }) body: Out<typeof updateTalentSettingsSchema>,
  ) {
    return this.settings.update(body);
  }

  @Get('feedback-templates')
  @TenantAccess()
  @ApiOperation({
    summary: 'Questionnaires 360° (pilotes des revues et gestionnaires de feedbacks)',
  })
  @ApiOkResponse(ok(z.array(feedbackTemplateSchema)))
  templates(
    @Query({ schema: z.object({ active: z.stringbool().optional() }) }) q: { active?: boolean },
  ) {
    const caps = currentTenantActor().capabilities;
    if (!caps.has(REVIEW) && !caps.has('talent.feedback:manage')) throw new ForbiddenError();
    return this.settings.templates(q.active ?? false);
  }

  @Post('feedback-templates')
  @TenantAccess(REVIEW)
  @ApiCreatedResponse(ok(feedbackTemplateSchema))
  createTemplate(
    @Body({ schema: feedbackTemplateInputSchema }) body: Out<typeof feedbackTemplateInputSchema>,
  ) {
    return this.settings.createTemplate(body);
  }

  @Patch('feedback-templates/:id')
  @TenantAccess(REVIEW)
  @ApiOperation({ summary: 'Les demandes en cours gardent leur copie du questionnaire' })
  @ApiOkResponse(ok(feedbackTemplateSchema))
  updateTemplate(
    @Param('id', uuid) id: string,
    @Body({ schema: updateFeedbackTemplateSchema }) body: Out<typeof updateFeedbackTemplateSchema>,
  ) {
    return this.settings.updateTemplate(id, body);
  }

  @Get('sessions')
  @TenantAccess()
  @ApiOperation({ summary: 'Pilote : toutes ; sinon celles où je siège au comité ou propose' })
  @ApiOkResponse(ok(z.array(talentSessionSchema)))
  sessions() {
    return this.reviews.list();
  }

  @Post('sessions')
  @TenantAccess(REVIEW)
  @ApiCreatedResponse(ok(talentSessionSchema))
  createSession(
    @Body({ schema: talentSessionInputSchema }) body: Out<typeof talentSessionInputSchema>,
  ) {
    return this.reviews.create(body);
  }

  @Get('sessions/:id')
  @TenantAccess()
  @ApiOkResponse(ok(talentSessionSchema))
  session(@Param('id', uuid) id: string) {
    return this.reviews.get(id);
  }

  @Patch('sessions/:id')
  @TenantAccess(REVIEW)
  @ApiOperation({
    summary: 'Population figée au lancement ; comité et échéance jusqu’à la clôture',
  })
  @ApiOkResponse(ok(talentSessionSchema))
  updateSession(
    @Param('id', uuid) id: string,
    @Body({ schema: updateTalentSessionSchema }) body: Out<typeof updateTalentSessionSchema>,
  ) {
    return this.reviews.update(id, body);
  }

  @Post('sessions/:id/launch')
  @HttpCode(200)
  @TenantAccess(REVIEW)
  @ApiOperation({
    summary: 'Un positionnement par personne, proposeur = manager N+1, chacun prévenu',
  })
  @ApiOkResponse(ok(talentSessionSchema))
  launch(@Param('id', uuid) id: string) {
    return this.reviews.launch(id);
  }

  @Post('sessions/:id/calibration')
  @HttpCode(200)
  @TenantAccess(REVIEW)
  @ApiOperation({ summary: 'Fin des propositions, début du calibrage par le comité' })
  @ApiOkResponse(ok(talentSessionSchema))
  calibration(@Param('id', uuid) id: string) {
    return this.reviews.startCalibration(id);
  }

  @Post('sessions/:id/close')
  @HttpCode(200)
  @TenantAccess(REVIEW)
  @ApiOperation({ summary: 'Clôture : propositions non calibrées retenues, puis tout est figé' })
  @ApiOkResponse(ok(talentSessionSchema))
  close(@Param('id', uuid) id: string) {
    return this.reviews.close(id);
  }

  @Get('sessions/:id/assessments')
  @TenantAccess()
  @ApiOperation({ summary: 'Pilote et comité : tous ; proposeur : les personnes qu’il positionne' })
  @ApiOkResponse(ok(z.array(talentAssessmentSchema)))
  assessments(@Param('id', uuid) id: string) {
    return this.reviews.assessments(id);
  }

  @Post('assessments/:id/propose')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(talentAssessmentSchema))
  propose(
    @Param('id', uuid) id: string,
    @Body({ schema: proposeAssessmentSchema }) body: Out<typeof proposeAssessmentSchema>,
  ) {
    return this.reviews.propose(id, body);
  }

  @Post('assessments/:id/calibrate')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Pilote ou membre du comité ; jamais sur soi' })
  @ApiOkResponse(ok(talentAssessmentSchema))
  calibrate(
    @Param('id', uuid) id: string,
    @Body({ schema: calibrateAssessmentSchema }) body: Out<typeof calibrateAssessmentSchema>,
  ) {
    return this.reviews.calibrate(id, body);
  }

  @Patch('assessments/:id/proposer')
  @TenantAccess(REVIEW)
  @ApiOkResponse(ok(talentAssessmentSchema))
  proposer(
    @Param('id', uuid) id: string,
    @Body({ schema: assignProposerSchema }) body: Out<typeof assignProposerSchema>,
  ) {
    return this.reviews.assignProposer(id, body.proposerUserId);
  }
}

/** Postes nominatifs, successions et viviers : /api/v1/talent */
@ApiTags('talent')
@Controller({ path: 'talent' })
@RequiresModule('talent')
export class SuccessionController {
  constructor(private readonly succession: SuccessionService) {}

  @Get('positions')
  @TenantAccess(SUCCESSION)
  @ApiOperation({ summary: 'Postes (risque calculé : vacance, départ du titulaire, vivier)' })
  @ApiOkResponse(ok(z.array(positionSchema)))
  positions(
    @Query({
      schema: z.object({ companyId: z.uuid().optional(), keyOnly: z.stringbool().optional() }),
    })
    q: {
      companyId?: string;
      keyOnly?: boolean;
    },
  ) {
    return this.succession.positions(q);
  }

  @Post('positions')
  @TenantAccess(SUCCESSION)
  @ApiCreatedResponse(ok(positionDetailSchema))
  createPosition(@Body({ schema: positionInputSchema }) body: Out<typeof positionInputSchema>) {
    return this.succession.createPosition(body);
  }

  @Get('positions/:id')
  @TenantAccess(SUCCESSION)
  @ApiOkResponse(ok(positionDetailSchema))
  position(@Param('id', uuid) id: string) {
    return this.succession.position(id);
  }

  @Patch('positions/:id')
  @TenantAccess(SUCCESSION)
  @ApiOkResponse(ok(positionDetailSchema))
  updatePosition(
    @Param('id', uuid) id: string,
    @Body({ schema: updatePositionSchema }) body: Out<typeof updatePositionSchema>,
  ) {
    return this.succession.updatePosition(id, body);
  }

  @Post('positions/:id/successors')
  @TenantAccess(SUCCESSION)
  @ApiCreatedResponse(ok(positionDetailSchema))
  addSuccessor(
    @Param('id', uuid) id: string,
    @Body({ schema: successorInputSchema }) body: Out<typeof successorInputSchema>,
  ) {
    return this.succession.addSuccessor(id, body);
  }

  @Patch('positions/:id/successors/:successorId')
  @TenantAccess(SUCCESSION)
  @ApiOkResponse(ok(positionDetailSchema))
  updateSuccessor(
    @Param('id', uuid) id: string,
    @Param('successorId', uuid) successorId: string,
    @Body({ schema: updateSuccessorSchema }) body: Out<typeof updateSuccessorSchema>,
  ) {
    return this.succession.updateSuccessor(id, successorId, body);
  }

  @Delete('positions/:id/successors/:successorId')
  @TenantAccess(SUCCESSION)
  @ApiOkResponse(ok(positionDetailSchema))
  removeSuccessor(@Param('id', uuid) id: string, @Param('successorId', uuid) successorId: string) {
    return this.succession.removeSuccessor(id, successorId);
  }

  @Get('pools')
  @TenantAccess(SUCCESSION)
  @ApiOkResponse(ok(z.array(poolSchema)))
  pools() {
    return this.succession.pools();
  }

  @Post('pools')
  @TenantAccess(SUCCESSION)
  @ApiCreatedResponse(ok(poolDetailSchema))
  createPool(@Body({ schema: poolInputSchema }) body: Out<typeof poolInputSchema>) {
    return this.succession.createPool(body);
  }

  @Get('pools/:id')
  @TenantAccess(SUCCESSION)
  @ApiOperation({ summary: 'Membres et suggestions (hauts potentiels de la dernière revue close)' })
  @ApiOkResponse(ok(poolDetailSchema))
  pool(@Param('id', uuid) id: string) {
    return this.succession.pool(id);
  }

  @Patch('pools/:id')
  @TenantAccess(SUCCESSION)
  @ApiOkResponse(ok(poolDetailSchema))
  updatePool(
    @Param('id', uuid) id: string,
    @Body({ schema: updatePoolSchema }) body: Out<typeof updatePoolSchema>,
  ) {
    return this.succession.updatePool(id, body);
  }

  @Post('pools/:id/members')
  @TenantAccess(SUCCESSION)
  @ApiCreatedResponse(ok(poolDetailSchema))
  addMember(
    @Param('id', uuid) id: string,
    @Body({ schema: poolMemberInputSchema }) body: Out<typeof poolMemberInputSchema>,
  ) {
    return this.succession.addMember(id, body);
  }

  @Delete('pools/:id/members/:memberId')
  @TenantAccess(SUCCESSION)
  @ApiOperation({ summary: 'Retrait (historisé)' })
  @ApiOkResponse(ok(poolDetailSchema))
  removeMember(@Param('id', uuid) id: string, @Param('memberId', uuid) memberId: string) {
    return this.succession.removeMember(id, memberId);
  }
}

/** Souhaits de mobilité, feedback 360° et vue 360° : /api/v1/talent */
@ApiTags('talent')
@Controller({ path: 'talent' })
@RequiresModule('talent')
export class TalentPeopleController {
  constructor(
    private readonly mobility: MobilityService,
    private readonly feedback: FeedbackService,
    private readonly profiles: TalentProfileService,
  ) {}

  @Get('mobility/mine')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(mobilityWishSchema)))
  myWishes() {
    return this.mobility.mine();
  }

  @Get('mobility')
  @TenantAccess('talent.profile:read')
  @ApiOperation({ summary: 'Souhaits actifs des personnes de mon périmètre' })
  @ApiOkResponse(ok(z.array(mobilityWishSchema)))
  wishes() {
    return this.mobility.list();
  }

  @Post('mobility')
  @TenantAccess()
  @ApiOperation({ summary: 'Mon souhait de mobilité (mon manager est prévenu)' })
  @ApiCreatedResponse(ok(mobilityWishSchema))
  createWish(@Body({ schema: mobilityWishInputSchema }) body: Out<typeof mobilityWishInputSchema>) {
    return this.mobility.create(body);
  }

  @Patch('mobility/:id')
  @TenantAccess()
  @ApiOkResponse(ok(mobilityWishSchema))
  updateWish(
    @Param('id', uuid) id: string,
    @Body({ schema: updateMobilityWishSchema }) body: Out<typeof updateMobilityWishSchema>,
  ) {
    return this.mobility.update(id, body);
  }

  @Post('mobility/:id/withdraw')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(mobilityWishSchema))
  withdraw(@Param('id', uuid) id: string) {
    return this.mobility.withdraw(id);
  }

  @Post('mobility/:id/comment')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Avis du manager ou des RH (talent.profile:read sur la personne)' })
  @ApiOkResponse(ok(mobilityWishSchema))
  comment(
    @Param('id', uuid) id: string,
    @Body({ schema: mobilityManagerCommentSchema }) body: Out<typeof mobilityManagerCommentSchema>,
  ) {
    return this.mobility.comment(id, body.comment);
  }

  @Get('feedback')
  @TenantAccess()
  @ApiOperation({ summary: 'Feedbacks de mon périmètre (managed) ou me concernant (mine)' })
  @ApiOkResponse(ok(z.array(feedbackRequestSchema)))
  feedbacks(
    @Query({ schema: z.object({ scope: z.enum(['managed', 'mine']).default('managed') }) })
    q: {
      scope: 'managed' | 'mine';
    },
  ) {
    return this.feedback.list(q.scope);
  }

  @Post('feedback')
  @TenantAccess('talent.feedback:manage')
  @ApiCreatedResponse(ok(feedbackRequestSchema))
  createFeedback(
    @Body({ schema: feedbackRequestInputSchema }) body: Out<typeof feedbackRequestInputSchema>,
  ) {
    return this.feedback.create(body);
  }

  @Get('feedback/:id')
  @TenantAccess()
  @ApiOkResponse(ok(feedbackRequestSchema))
  getFeedback(@Param('id', uuid) id: string) {
    return this.feedback.get(id);
  }

  @Post('feedback/:id/respondents')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(feedbackRequestSchema))
  addRespondents(
    @Param('id', uuid) id: string,
    @Body({ schema: addRespondentsSchema }) body: Out<typeof addRespondentsSchema>,
  ) {
    return this.feedback.addRespondents(id, body);
  }

  @Post('feedback/:id/close')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(feedbackRequestSchema))
  closeFeedback(@Param('id', uuid) id: string) {
    return this.feedback.close(id);
  }

  @Post('feedback/:id/cancel')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(feedbackRequestSchema))
  cancelFeedback(@Param('id', uuid) id: string) {
    return this.feedback.cancel(id);
  }

  @Get('feedback/:id/results')
  @TenantAccess()
  @ApiOperation({ summary: 'Résultats agrégés et anonymisés, une fois le feedback clos' })
  @ApiOkResponse(ok(feedbackResultsSchema))
  results(@Param('id', uuid) id: string) {
    return this.feedback.results(id);
  }

  @Get('feedback-tasks')
  @TenantAccess()
  @ApiOperation({ summary: 'Mes questionnaires 360° à remplir' })
  @ApiOkResponse(ok(z.array(feedbackTaskSchema)))
  tasks() {
    return this.feedback.tasks();
  }

  @Put('feedback-tasks/:id')
  @TenantAccess()
  @ApiOperation({ summary: 'Brouillon de mes réponses' })
  @ApiOkResponse(ok(feedbackTaskSchema))
  saveAnswers(
    @Param('id', uuid) id: string,
    @Body({ schema: feedbackAnswersSchema }) body: Out<typeof feedbackAnswersSchema>,
  ) {
    return this.feedback.answer(id, body.answers, false);
  }

  @Post('feedback-tasks/:id/submit')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(feedbackTaskSchema))
  submit(
    @Param('id', uuid) id: string,
    @Body({ schema: feedbackAnswersSchema }) body: Out<typeof feedbackAnswersSchema>,
  ) {
    return this.feedback.answer(id, body.answers, true);
  }

  @Post('feedback-tasks/:id/decline')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(feedbackTaskSchema))
  decline(@Param('id', uuid) id: string) {
    return this.feedback.decline(id);
  }

  @Get('employees/:employeeId/profile')
  @TenantAccess()
  @ApiOperation({
    summary:
      'Vue 360° (données talents confidentielles réservées à talent.profile:read, jamais à soi)',
  })
  @ApiOkResponse(ok(talentProfileSchema))
  profile(@Param('employeeId', uuid) employeeId: string) {
    return this.profiles.profile(employeeId);
  }
}

/** Carrière et talents (T5-14, ADR-070) — module sous licence « talent » */
@Module({
  imports: [WorkflowModule, EmployeeModule],
  controllers: [TalentReviewsController, SuccessionController, TalentPeopleController],
  providers: [
    TalentSettingsService,
    TalentReviewsService,
    SuccessionService,
    MobilityService,
    FeedbackService,
    TalentProfileService,
  ],
})
export class TalentModule {}
