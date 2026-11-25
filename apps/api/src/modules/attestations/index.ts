import {
  ATTESTATION_REQUEST_STATUSES,
  attestationRequestSchema,
  attestationTemplateInputSchema,
  attestationTemplateSchema,
  attestationVerificationSchema,
  decideAttestationRequestSchema,
  issueAttestationSchema,
  issuedAttestationSchema,
  requestAttestationSchema,
  updateAttestationTemplateSchema,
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
import { z } from 'zod';
import { Public, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { sendPdf } from '../../core/pdf/send-pdf.js';
import { EmployeeModule } from '../employee/index.js';
import { WorkflowModule } from '../workflow/index.js';
import { AttestationsService } from './attestations.service.js';

const uuid = { schema: z.uuid() };
const ok = (schema: z.ZodType) => ({ schema: openApiSchema(schema) });
type Out<T extends z.ZodType> = z.output<T>;
const MANAGE = 'employee.attestation:manage' as const;
const ISSUE = 'employee.attestation:issue' as const;
const myAttestationsSchema = z.object({
  documents: z.array(issuedAttestationSchema),
  requests: z.array(attestationRequestSchema),
});

/** Attestations et documents RH (ADR-076) : /api/v1/attestations */
@ApiTags('attestations')
@Controller({ path: 'attestations' })
export class AttestationsController {
  constructor(private readonly attestations: AttestationsService) {}

  @Get('templates')
  @TenantAccess()
  @ApiOperation({ summary: 'Modèles (tous pour les RH ; actifs pour les collaborateurs)' })
  @ApiOkResponse(ok(z.array(attestationTemplateSchema)))
  templates() {
    return this.attestations.templates();
  }

  @Post('templates')
  @TenantAccess(MANAGE)
  @ApiCreatedResponse(ok(attestationTemplateSchema))
  createTemplate(
    @Body({ schema: attestationTemplateInputSchema })
    body: Out<typeof attestationTemplateInputSchema>,
  ) {
    return this.attestations.createTemplate(body);
  }

  @Post('templates/install')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary: 'Ajoute les modèles standard manquants (attestation de travail, de salaire…)',
  })
  @ApiOkResponse(ok(z.array(attestationTemplateSchema)))
  install() {
    return this.attestations.installStandard();
  }

  @Patch('templates/:id')
  @TenantAccess(MANAGE)
  @ApiOkResponse(ok(attestationTemplateSchema))
  updateTemplate(
    @Param('id', uuid) id: string,
    @Body({ schema: updateAttestationTemplateSchema })
    body: Out<typeof updateAttestationTemplateSchema>,
  ) {
    return this.attestations.updateTemplate(id, body);
  }

  @Post('issue')
  @HttpCode(200)
  @TenantAccess(ISSUE)
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Délivrer un document à un collaborateur du périmètre (PDF)' })
  async issue(
    @Body({ schema: issueAttestationSchema }) body: Out<typeof issueAttestationSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const doc = await this.attestations.issue(body);
    res.setHeader('X-Attestation-Reference', doc.reference);
    if (doc.verificationCode) res.setHeader('X-Verification-Code', doc.verificationCode);
    return sendPdf(res, doc.pdf, doc.filename);
  }

  @Get('documents')
  @TenantAccess(ISSUE)
  @ApiOperation({ summary: 'Registre des documents délivrés (périmètre)' })
  @ApiOkResponse(ok(z.array(issuedAttestationSchema)))
  documents(
    @Query({ schema: z.object({ employmentId: z.uuid().optional() }) })
    q: {
      employmentId?: string;
    },
  ) {
    return this.attestations.documents(q.employmentId);
  }

  @Get('documents/:id/pdf')
  @TenantAccess()
  @ApiProduces('application/pdf')
  async pdf(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    const doc = await this.attestations.pdf(id);
    return sendPdf(res, doc.pdf, doc.filename);
  }

  @Get('me')
  @TenantAccess()
  @ApiOkResponse(ok(myAttestationsSchema))
  mine() {
    return this.attestations.mine();
  }

  @Post('me/issue')
  @HttpCode(200)
  @TenantAccess()
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Libre-service : obtenir soi-même un document autorisé (PDF)' })
  async selfIssue(
    @Body({ schema: requestAttestationSchema }) body: Out<typeof requestAttestationSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const doc = await this.attestations.selfIssue(body);
    res.setHeader('X-Attestation-Reference', doc.reference);
    if (doc.verificationCode) res.setHeader('X-Verification-Code', doc.verificationCode);
    return sendPdf(res, doc.pdf, doc.filename);
  }

  @Post('me/requests')
  @TenantAccess()
  @ApiOperation({ summary: 'Demander un document aux RH' })
  @ApiCreatedResponse(ok(attestationRequestSchema))
  request(@Body({ schema: requestAttestationSchema }) body: Out<typeof requestAttestationSchema>) {
    return this.attestations.request(body);
  }

  @Get('requests')
  @TenantAccess(ISSUE)
  @ApiOkResponse(ok(z.array(attestationRequestSchema)))
  requests(
    @Query({ schema: z.object({ status: z.enum(ATTESTATION_REQUEST_STATUSES).optional() }) })
    q: {
      status?: string;
    },
  ) {
    return this.attestations.requests(q.status);
  }

  @Post('requests/:id/decide')
  @HttpCode(200)
  @TenantAccess(ISSUE)
  @ApiOkResponse(ok(attestationRequestSchema))
  decide(
    @Param('id', uuid) id: string,
    @Body({ schema: decideAttestationRequestSchema })
    body: Out<typeof decideAttestationRequestSchema>,
  ) {
    return this.attestations.decideRequest(id, body);
  }

  @Post('requests/:id/cancel')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(ok(attestationRequestSchema))
  cancel(@Param('id', uuid) id: string) {
    return this.attestations.cancelRequest(id);
  }
}

const slugParam = { schema: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/) };
const codeParam = { schema: z.string().regex(/^[A-Za-z0-9-]{8,40}$/) };

/** Vérification publique d'un document : /api/v1/verify/:tenant/:code (sans connexion) */
@ApiTags('attestations')
@Controller({ path: 'verify' })
export class AttestationVerificationController {
  constructor(private readonly attestations: AttestationsService) {}

  @Get(':tenant/:code')
  @Public()
  @ApiOperation({
    summary: 'Vérifie un document : référence, date, société, nature (aucune donnée personnelle)',
  })
  @ApiOkResponse(ok(attestationVerificationSchema))
  verify(@Param('tenant', slugParam) tenant: string, @Param('code', codeParam) code: string) {
    return this.attestations.verify(tenant, code);
  }
}

/** Attestations et documents RH (ADR-076) — socle RH, sans licence particulière */
@Module({
  imports: [EmployeeModule, WorkflowModule],
  controllers: [AttestationsController, AttestationVerificationController],
  providers: [AttestationsService],
})
export class AttestationsModule {}
