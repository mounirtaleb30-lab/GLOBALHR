import { FILE_NAME_HEADER } from '@ghr/contracts';
import type { Request } from 'express';
import { FileRejectedError } from './file-inspection.js';

/** Contenu binaire brut d'un dépôt (Content-Type: application/octet-stream, ADR-055) */
export function rawBody(req: Request): Buffer {
  if (!Buffer.isBuffer(req.body)) {
    throw new FileRejectedError('Send the file content as application/octet-stream.');
  }
  return req.body;
}

/** Nom du fichier déposé (en-tête X-File-Name, encodé URI ; nettoyé par l'inspection) */
export function uploadedFileName(req: Request): string | undefined {
  const name = req.headers[FILE_NAME_HEADER];
  return Array.isArray(name) ? name[0] : name;
}

/** Schéma OpenAPI d'un corps binaire */
export const binaryBody = { schema: { type: 'string', format: 'binary' } } as const;
