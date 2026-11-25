import {
  applicationCardSchema,
  applicationSchema,
  applySchema,
  candidateInputSchema,
  candidateQuerySchema,
  candidateSchema,
  careersPageSchema,
  convertResultSchema,
  convertSchema,
  evaluationInputSchema,
  interviewInputSchema,
  moveApplicationSchema,
  myInterviewSchema,
  offerInputSchema,
  offerResponseSchema,
  openingInputSchema,
  openingSchema,
  publicApplyResultSchema,
  publicApplySchema,
  publicOpeningSchema,
  recruitmentSettingsSchema,
  recruitmentStatsSchema,
  rejectApplicationSchema,
  requisitionInputSchema,
  requisitionSchema,
  updateOpeningSchema,
  updateRecruitmentSettingsSchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Public, RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { binaryBody, rawBody, uploadedFileName } from '../../core/files/raw-body.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { sendPdf } from '../../core/pdf/send-pdf.js';
import { AuthRateLimited } from '../../core/security/rate-limit.decorators.js';
import { EmployeeModule } from '../employee/index.js';
import { IamModule } from '../iam/index.js';
import { WorkflowModule } from '../workflow/index.js';
import { ApplicationsService } from './applications.service.js';
import { CandidatesService } from './candidates.service.js';
import { OffersService } from './offers.service.js';
import { OpeningsService } from './openings.service.js';
import { RecruitmentRunner } from './recruitment-runner.js';
import { RecruitmentSettingsService } from './recruitment-settings.service.js';
import { RequisitionsService } from './requisitions.service.js';

const uuid = { schema: z.uuid() };
const ok = (schema: z.ZodType) => ({ schema: openApiSchema(schema) });
type Out<T extends z.ZodType> = z.output<T>;
const MANAGE = 'recruitment.process:manage' as const;
const slugParam = { schema: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/) };
const statsQuerySchema = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });
const usersQuerySchema = z.object({ q: z.string().trim().max(100).optional() });
const scopeQuerySchema = z.object({ scope: z.enum(['mine', 'all']).default('mine') });

/** Fichier téléchargé : jamais interprété par le navigateur */
function sendFile(res: Response, file: { bytes: Buffer; mimeType: string; fileName: string }) {
  const ascii = file.fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
  );
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  return new StreamableFile(file.bytes, { length: file.bytes.length });
}

/** Recrutement (ATS) : /api/v1/recruitment — module sous licence « recruitment » */
@ApiTags('recruitment')
@Controller({ path: 'recruitment' })
@RequiresModule('recruitment')
export class RecruitmentController {
  constructor(
    private readonly requisitions: RequisitionsService,
    private readonly openings: OpeningsService,
    private readonly candidates: CandidatesService,
    private readonly applications: ApplicationsService,
    private readonly offers: OffersService,
    private readonly settings: RecruitmentSettingsService,
  ) {}

  // ---- Paramètres et indicateurs ----
  @Get('settings')
  @TenantAccess()
  @ApiOkResponse(ok(recruitmentSettingsSchema))
  getSettings() {
    return this.settings.get();
  }

  @Put('settings')
  @TenantAccess('recruitment.settings:manage')
  @ApiOperation({
    summary: 'Pipeline et grille par défaut (offres futures), conservation, page carrière',
  })
  @ApiOkResponse(ok(recruitmentSettingsSchema))
  updateSettings(
    @Body({ schema: updateRecruitmentSettingsSchema })
    body: Out<typeof updateRecruitmentSettingsSchema>,
  ) {
    return this.settings.update(body);
  }

  @Get('stats')
  @TenantAccess()
  @ApiOkResponse(ok(recruitmentStatsSchema))
  stats(@Query({ schema: statsQuerySchema }) query: Out<typeof statsQuerySchema>) {
    return this.settings.stats(query);
  }

  @Get('contract-types')
  @TenantAccess()
  @ApiOperation({ summary: 'Types de contrat actifs (demandes et propositions)' })
  @ApiOkResponse(
    ok(
      z.array(
        z.object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) }),
      ),
    ),
  )
  contractTypes() {
    return this.settings.contractTypes();
  }

  @Get('users')
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary: 'Utilisateurs actifs (intervenants, coopteurs) : nom affiché seulement',
  })
  @ApiOkResponse(ok(z.array(z.object({ id: z.uuid(), displayName: z.string() }))))
  users(@Query({ schema: usersQuerySchema }) query: Out<typeof usersQuerySchema>) {
    return this.settings.users(query.q);
  }

  // ---- Demandes d'ouverture ----
  @Get('requisitions')
  @TenantAccess()
  @ApiOperation({ summary: 'Mes demandes (scope=mine) ou toutes (RH, scope=all)' })
  @ApiOkResponse(ok(z.array(requisitionSchema)))
  listRequisitions(@Query({ schema: scopeQuerySchema }) query: Out<typeof scopeQuerySchema>) {
    return this.requisitions.list(query.scope);
  }

  @Post('requisitions')
  @TenantAccess('recruitment.requisition:create')
  @ApiOperation({ summary: 'Demande d’ouverture de poste, soumise au circuit de validation' })
  @ApiCreatedResponse(ok(requisitionSchema))
  createRequisition(
    @Body({ schema: requisitionInputSchema }) body: Out<typeof requisitionInputSchema>,
  ) {
    return this.requisitions.create(body);
  }

  @Get('requisitions/:id')
  @TenantAccess()
  @ApiOkResponse(ok(requisitionSchema))
  getRequisition(@Param('id', uuid) id: string) {
    return this.requisitions.get(id);
  }

  @Post('requisitions/:id/cancel')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(requisitionSchema))
  cancelRequisition(@Param('id', uuid) id: string) {
    return this.requisitions.cancel(id);
  }

  @Post('requisitions/:id/close')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(requisitionSchema))
  closeRequisition(@Param('id', uuid) id: string) {
    return this.requisitions.close(id);
  }

  // ---- Offres ----
  @Get('openings')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(openingSchema)))
  listOpenings() {
    return this.openings.list();
  }

  @Post('openings')
  @TenantAccess(MANAGE)
  @ApiCreatedResponse(ok(openingSchema))
  createOpening(@Body({ schema: openingInputSchema }) body: Out<typeof openingInputSchema>) {
    return this.openings.create(body);
  }

  @Get('openings/:id')
  @TenantAccess()
  @ApiOkResponse(ok(openingSchema))
  getOpening(@Param('id', uuid) id: string) {
    return this.openings.get(id);
  }

  @Patch('openings/:id')
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(openingSchema))
  updateOpening(
    @Param('id', uuid) id: string,
    @Body({ schema: updateOpeningSchema }) body: Out<typeof updateOpeningSchema>,
  ) {
    return this.openings.update(id, body);
  }

  @Post('openings/:id/publish')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(openingSchema))
  publishOpening(@Param('id', uuid) id: string) {
    return this.openings.setStatus(id, 'PUBLISHED');
  }

  @Post('openings/:id/close')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(openingSchema))
  closeOpening(@Param('id', uuid) id: string) {
    return this.openings.setStatus(id, 'CLOSED');
  }

  @Get('openings/:id/pipeline')
  @TenantAccess()
  @ApiOperation({ summary: 'Candidatures de l’offre (vue Kanban) avec notes et recommandations' })
  @ApiOkResponse(ok(z.array(applicationCardSchema)))
  pipeline(@Param('id', uuid) id: string) {
    return this.openings.pipeline(id);
  }

  // ---- Candidats (CVthèque) ----
  @Get('candidates')
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(z.array(candidateSchema)))
  listCandidates(@Query({ schema: candidateQuerySchema }) query: Out<typeof candidateQuerySchema>) {
    return this.candidates.list(query.q);
  }

  @Post('candidates')
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary: 'Saisie RH (candidat existant repris par son e-mail), candidature optionnelle',
  })
  @ApiCreatedResponse(ok(candidateSchema))
  createCandidate(@Body({ schema: candidateInputSchema }) body: Out<typeof candidateInputSchema>) {
    return this.candidates.create(body);
  }

  @Get('candidates/:id')
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(candidateSchema))
  getCandidate(@Param('id', uuid) id: string) {
    return this.candidates.get(id);
  }

  @Post('candidates/:id/applications')
  @TenantAccess(MANAGE)
  @ApiCreatedResponse(ok(candidateSchema))
  applyCandidate(
    @Param('id', uuid) id: string,
    @Body({ schema: applySchema }) body: Out<typeof applySchema>,
  ) {
    return this.candidates.apply(id, body.openingId);
  }

  @Put('candidates/:id/cv')
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary: 'CV (PDF, JPEG, PNG) : type réel contrôlé, antivirus, stockage chiffré',
  })
  @ApiConsumes('application/octet-stream')
  @ApiBody(binaryBody)
  @ApiOkResponse(ok(candidateSchema))
  uploadCv(@Param('id', uuid) id: string, @Req() req: Request) {
    return this.candidates.uploadCv(id, rawBody(req), uploadedFileName(req));
  }

  @Get('candidates/:id/cv')
  @TenantAccess()
  @ApiOperation({
    summary: 'CV : recruteurs, demandeur de l’offre, intervenants (accès journalisé)',
  })
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse(binaryBody)
  async cv(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    return sendFile(res, await this.candidates.cv(id));
  }

  @Post('candidates/:id/anonymize')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Droit à l’effacement : identité, coordonnées, notes et CV effacés' })
  @ApiOkResponse(ok(candidateSchema))
  anonymize(@Param('id', uuid) id: string) {
    return this.candidates.anonymize(id);
  }

  // ---- Candidatures ----
  @Get('applications/:id')
  @TenantAccess()
  @ApiOkResponse(ok(applicationSchema))
  getApplication(@Param('id', uuid) id: string) {
    return this.applications.get(id);
  }

  @Post('applications/:id/move')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(applicationSchema))
  move(
    @Param('id', uuid) id: string,
    @Body({ schema: moveApplicationSchema }) body: Out<typeof moveApplicationSchema>,
  ) {
    return this.applications.move(id, body);
  }

  @Post('applications/:id/reject')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(applicationSchema))
  reject(
    @Param('id', uuid) id: string,
    @Body({ schema: rejectApplicationSchema }) body: Out<typeof rejectApplicationSchema>,
  ) {
    return this.applications.reject(id, body);
  }

  @Post('applications/:id/interviews')
  @TenantAccess(MANAGE)
  @ApiCreatedResponse(ok(applicationSchema))
  schedule(
    @Param('id', uuid) id: string,
    @Body({ schema: interviewInputSchema }) body: Out<typeof interviewInputSchema>,
  ) {
    return this.applications.scheduleInterview(id, body);
  }

  @Post('applications/:id/interviews/:interviewId/cancel')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(applicationSchema))
  cancelInterview(@Param('id', uuid) id: string, @Param('interviewId', uuid) interviewId: string) {
    return this.applications.cancelInterview(id, interviewId);
  }

  @Get('interviews/mine')
  @TenantAccess()
  @ApiOkResponse(ok(z.array(myInterviewSchema)))
  myInterviews() {
    return this.applications.myInterviews();
  }

  @Post('interviews/:id/evaluation')
  @TenantAccess()
  @ApiOperation({ summary: 'Évaluation définitive d’un intervenant selon la grille de l’offre' })
  @ApiCreatedResponse(ok(applicationSchema))
  evaluate(
    @Param('id', uuid) id: string,
    @Body({ schema: evaluationInputSchema }) body: Out<typeof evaluationInputSchema>,
  ) {
    return this.applications.evaluate(id, body);
  }

  // ---- Propositions et conversion ----
  @Post('applications/:id/offer')
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary: 'Proposition (salaire chiffré) soumise au circuit « Proposition d’embauche »',
  })
  @ApiCreatedResponse(ok(applicationSchema))
  propose(
    @Param('id', uuid) id: string,
    @Body({ schema: offerInputSchema }) body: Out<typeof offerInputSchema>,
  ) {
    return this.offers.create(id, body);
  }

  @Post('applications/:id/offer/cancel')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(applicationSchema))
  cancelOffer(@Param('id', uuid) id: string) {
    return this.offers.cancel(id);
  }

  @Post('applications/:id/offer/response')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(applicationSchema))
  respond(
    @Param('id', uuid) id: string,
    @Body({ schema: offerResponseSchema }) body: Out<typeof offerResponseSchema>,
  ) {
    return this.offers.respond(id, body.accepted);
  }

  @Get('applications/:id/offer/letter')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Promesse d’embauche (PDF) d’une proposition approuvée' })
  @ApiProduces('application/pdf')
  @ApiOkResponse(binaryBody)
  async letter(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    const { pdf, fileName } = await this.offers.pdf(id);
    return sendPdf(res, pdf, fileName);
  }

  @Post('applications/:id/convert')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary:
      'Conversion en collaborateur : dossier, emploi, affectation et contrat pré-remplis ; compte invité',
  })
  @ApiOkResponse(ok(convertResultSchema))
  convert(
    @Param('id', uuid) id: string,
    @Body({ schema: convertSchema }) body: Out<typeof convertSchema>,
  ) {
    return this.offers.convert(id, body);
  }
}

/** Page carrière publique : /api/v1/careers/:tenant (sans authentification) */
@ApiTags('careers')
@Controller({ path: 'careers' })
export class CareersController {
  constructor(
    private readonly openings: OpeningsService,
    private readonly candidates: CandidatesService,
  ) {}

  @Get(':tenant')
  @Public()
  @ApiOkResponse(ok(careersPageSchema))
  page(@Param('tenant', slugParam) tenant: string) {
    return this.openings.careers(tenant);
  }

  @Get(':tenant/openings/:id')
  @Public()
  @ApiOkResponse(ok(publicOpeningSchema))
  opening(@Param('tenant', slugParam) tenant: string, @Param('id', uuid) id: string) {
    return this.openings.publicOpening(tenant, id);
  }

  @Post(':tenant/openings/:id/apply')
  @Public()
  @AuthRateLimited()
  @ApiOperation({
    summary: 'Candidature en ligne (consentement exigé) ; renvoie le jeton de dépôt du CV',
  })
  @ApiCreatedResponse(ok(publicApplyResultSchema))
  apply(
    @Param('tenant', slugParam) tenant: string,
    @Param('id', uuid) id: string,
    @Body({ schema: publicApplySchema }) body: Out<typeof publicApplySchema>,
  ) {
    return this.candidates.publicApply(tenant, id, body);
  }

  @Put(':tenant/cv')
  @HttpCode(204)
  @Public()
  @AuthRateLimited()
  @ApiOperation({
    summary:
      'Dépôt du CV d’une candidature (en-tête X-Upload-Token, valable 30 minutes, usage unique)',
  })
  @ApiConsumes('application/octet-stream')
  @ApiBody(binaryBody)
  @ApiNoContentResponse()
  async uploadCv(@Param('tenant', slugParam) tenant: string, @Req() req: Request) {
    const header = req.headers['x-upload-token'];
    const token = (Array.isArray(header) ? header[0] : header) ?? '';
    await this.candidates.publicUploadCv(
      tenant,
      token.slice(0, 100),
      rawBody(req),
      uploadedFileName(req),
    );
  }
}

/** Recrutement (T5-11, ADR-072) */
@Module({
  imports: [WorkflowModule, EmployeeModule, IamModule],
  controllers: [RecruitmentController, CareersController],
  providers: [
    RequisitionsService,
    OpeningsService,
    CandidatesService,
    ApplicationsService,
    OffersService,
    RecruitmentSettingsService,
    RecruitmentRunner,
  ],
})
export class RecruitmentModule {}
