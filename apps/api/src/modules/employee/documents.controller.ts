import {
  FILE_NAME_HEADER,
  createDocumentTypeSchema,
  documentTypeSchema,
  employeeDetailSchema,
  updateDocumentTypeSchema,
  uploadDocumentQuerySchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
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
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { TenantAccess } from '../../core/auth/access.decorators.js';
import { FileRejectedError } from '../../core/files/file-inspection.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { DocumentsService, type DownloadedFile } from './documents.service.js';

const uuid = { schema: z.uuid() };
const detail = { schema: openApiSchema(employeeDetailSchema) };
const binaryBody = { schema: { type: 'string', format: 'binary' } } as const;

/** Contenu binaire brut (Content-Type: application/octet-stream) */
function rawBody(req: Request): Buffer {
  if (!Buffer.isBuffer(req.body)) {
    throw new FileRejectedError('Send the file content as application/octet-stream.');
  }
  return req.body;
}

/** Nom pour Content-Disposition : repli ASCII + nom complet encodé (RFC 6266 / 5987) */
function disposition(kind: 'attachment' | 'inline', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function send(res: Response, file: DownloadedFile, kind: 'attachment' | 'inline', cache: string) {
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', disposition(kind, file.fileName));
  res.setHeader('Cache-Control', cache);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Aucun rendu actif possible, même ouvert directement dans le navigateur
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  return new StreamableFile(file.bytes, { length: file.bytes.length });
}

/** Documents RH et photo du dossier collaborateur (T5-09, ADR-055) */
@ApiTags('employees')
@Controller({ path: 'employees' })
export class EmployeeDocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Post(':id/documents')
  @TenantAccess('employee.record:manage')
  @ApiOperation({
    summary:
      'Dépose un document (PDF, JPEG, PNG) : type réel contrôlé, antivirus, stockage chiffré. ' +
      'Corps = contenu binaire ; nom du fichier dans l’en-tête X-File-Name (encodé URI)',
  })
  @ApiConsumes('application/octet-stream')
  @ApiBody(binaryBody)
  @ApiCreatedResponse(detail)
  upload(
    @Param('id', uuid) id: string,
    @Query({ schema: uploadDocumentQuerySchema }) query: z.infer<typeof uploadDocumentQuerySchema>,
    @Req() req: Request,
  ) {
    const name = req.headers[FILE_NAME_HEADER];
    return this.documents.upload(id, query, rawBody(req), Array.isArray(name) ? name[0] : name);
  }

  @Get(':id/documents/:documentId/content')
  @TenantAccess('employee.record:read')
  @ApiOperation({
    summary:
      'Télécharge un document selon sa confidentialité (C3 : authentification récente) ; ' +
      'accès C2/C3 journalisés',
  })
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse(binaryBody)
  async download(
    @Param('id', uuid) id: string,
    @Param('documentId', uuid) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return send(res, await this.documents.download(id, documentId), 'attachment', 'no-store');
  }

  @Delete(':id/documents/:documentId')
  @TenantAccess('employee.record:manage')
  @ApiOkResponse(detail)
  remove(@Param('id', uuid) id: string, @Param('documentId', uuid) documentId: string) {
    return this.documents.remove(id, documentId);
  }

  @Put(':id/photo')
  @TenantAccess('employee.record:manage')
  @ApiOperation({ summary: 'Photo (JPEG ou PNG) : antivirus puis ré-encodage sans métadonnées' })
  @ApiConsumes('application/octet-stream')
  @ApiBody(binaryBody)
  @ApiOkResponse(detail)
  setPhoto(@Param('id', uuid) id: string, @Req() req: Request) {
    return this.documents.setPhoto(id, rawBody(req));
  }

  @Delete(':id/photo')
  @TenantAccess('employee.record:manage')
  @ApiOkResponse(detail)
  removePhoto(@Param('id', uuid) id: string) {
    return this.documents.removePhoto(id);
  }

  @Get(':id/photo')
  @TenantAccess('employee.record:read')
  @ApiProduces('image/jpeg')
  @ApiOkResponse(binaryBody)
  async photo(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    return send(res, await this.documents.photo(id), 'inline', 'private, max-age=3600');
  }
}

/** Référentiel : types de document */
@ApiTags('employees')
@Controller({ path: 'employee-settings/document-types' })
export class DocumentTypesController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  @TenantAccess('employee.record:read')
  @ApiOkResponse({ schema: openApiSchema(z.array(documentTypeSchema)) })
  list() {
    return this.documents.documentTypes();
  }

  @Post()
  @TenantAccess('employee.settings:manage')
  @ApiCreatedResponse({ schema: openApiSchema(documentTypeSchema) })
  create(
    @Body({ schema: createDocumentTypeSchema }) body: z.infer<typeof createDocumentTypeSchema>,
  ) {
    return this.documents.createDocumentType(body);
  }

  @Patch(':id')
  @TenantAccess('employee.settings:manage')
  @ApiOkResponse({ schema: openApiSchema(documentTypeSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateDocumentTypeSchema }) body: z.infer<typeof updateDocumentTypeSchema>,
  ) {
    return this.documents.updateDocumentType(id, body);
  }
}
