import {
  type DocumentType,
  type EmployeeDetail,
  type UploadDocumentQuery,
  type createDocumentTypeSchema,
  type updateDocumentTypeSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { assertRecentAuth } from '../../core/auth/recent-auth.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  ConflictError,
  ForbiddenError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../core/errors/domain-error.js';
import { FileInfectedError } from '../../core/files/antivirus.js';
import { sanitizeFileName } from '../../core/files/file-inspection.js';
import { FilesService, type InspectedFile } from '../../core/files/files.service.js';
import { DOCUMENT_READ_PERMISSION, type DocumentLevel } from './document-access.js';
import { accessibleAmong } from './employee-scope.js';
import { EmployeesService } from './employees.service.js';

const MANAGE = 'employee.record:manage' as const;
const READ = 'employee.record:read' as const;

export const toDocumentType = (t: {
  id: string;
  code: string;
  labels: Prisma.JsonValue;
  defaultConfidentiality: string;
  requiresExpiry: boolean;
  isActive: boolean;
}): DocumentType => ({
  id: t.id,
  code: t.code,
  labels: t.labels as Record<string, string>,
  defaultConfidentiality: t.defaultConfidentiality as DocumentLevel,
  requiresExpiry: t.requiresExpiry,
  isActive: t.isActive,
});

export interface DownloadedFile {
  bytes: Buffer;
  mimeType: string;
  fileName: string;
}

/**
 * Documents RH du dossier collaborateur et photo (T5-09, ADR-055). Un document se lit selon
 * SA confidentialité (C1 / C2 / C3, mêmes droits que les champs du dossier) ; le dépôt et la
 * suppression relèvent du périmètre de gestion ET du niveau du document. Le contenu n'est
 * jamais journalisé ; les accès aux documents C2 / C3 le sont.
 */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly files: FilesService,
    private readonly employees: EmployeesService,
  ) {}

  private async audit(tx: TenantTransaction, action: string, employeeId: string, after: unknown) {
    await recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'employee',
      action,
      entityType: 'employee',
      entityId: employeeId,
      after,
    });
  }

  /** Dossier dans le périmètre de GESTION (403 s'il est seulement lisible, 404 sinon) */
  private async assertManaged(tx: TenantTransaction, employeeId: string) {
    if ((await accessibleAmong(tx, MANAGE, [employeeId])).has(employeeId)) return;
    if ((await accessibleAmong(tx, READ, [employeeId])).has(employeeId)) {
      throw new ForbiddenError(
        'This employee record is outside the scope of your management rights.',
      );
    }
    throw new ResourceNotFoundError();
  }

  private async canRead(tx: TenantTransaction, employeeId: string, level: DocumentLevel) {
    return (await accessibleAmong(tx, DOCUMENT_READ_PERMISSION[level], [employeeId])).has(
      employeeId,
    );
  }

  // -------------------------------------------------------------------------
  // Types de document
  // -------------------------------------------------------------------------
  async documentTypes(): Promise<DocumentType[]> {
    return this.db.run(async (tx) =>
      (await tx.documentType.findMany({ orderBy: [{ isActive: 'desc' }, { code: 'asc' }] })).map(
        toDocumentType,
      ),
    );
  }

  async createDocumentType(input: z.infer<typeof createDocumentTypeSchema>): Promise<DocumentType> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      try {
        const row = await tx.documentType.create({
          data: { ...input, tenantId: actor.tenantId, createdBy: actor.userId },
        });
        await recordUserAudit(tx, actor.tenantId, {
          module: 'employee',
          action: 'document_type.created',
          entityType: 'document_type',
          entityId: row.id,
          after: input,
        });
        return toDocumentType(row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('A document type with this code already exists.');
        }
        throw error;
      }
    });
  }

  async updateDocumentType(
    id: string,
    input: z.infer<typeof updateDocumentTypeSchema>,
  ): Promise<DocumentType> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const before = await tx.documentType.findUnique({ where: { id } });
      if (!before) throw new ResourceNotFoundError();
      const row = await tx.documentType.update({
        where: { id },
        data: { ...input, updatedBy: actor.userId },
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'employee',
        action: 'document_type.updated',
        entityType: 'document_type',
        entityId: id,
        before: toDocumentType(before),
        after: input,
      });
      return toDocumentType(row);
    });
  }

  // -------------------------------------------------------------------------
  // Documents
  // -------------------------------------------------------------------------
  /**
   * Dépôt : contrôles (droits, type, niveau) AVANT l'analyse du fichier ; analyse antivirus
   * et contrôles du contenu HORS transaction ; stockage chiffré et métadonnées ensemble.
   */
  async upload(
    employeeId: string,
    query: UploadDocumentQuery,
    bytes: Buffer,
    rawName: string | undefined,
  ): Promise<EmployeeDetail> {
    await this.fileDocument({
      employeeId,
      documentTypeId: query.documentTypeId,
      title: query.title,
      confidentiality: query.confidentiality,
      expiresOn: query.expiresOn,
      bytes,
      rawName,
      authorize: (tx) => this.assertManaged(tx, employeeId),
    });
    return this.employees.detail(employeeId);
  }

  /**
   * Dépôt d'un document au dossier, autorisé par l'appelant (`authorize`) : gestionnaire du
   * dossier pour la GED, demandeur ou gestionnaire d'une absence pour un justificatif (congés).
   * Les contrôles communs restent ici : type actif, échéance exigée, niveau relisible par le
   * déposant (ADR-053), contenu inspecté et analysé HORS transaction, stockage chiffré et
   * métadonnées ensemble ; `onStored` s'exécute dans la même transaction (ex. lien à la demande).
   */
  async fileDocument(input: {
    employeeId: string;
    documentTypeId: string;
    title: string;
    /** Défaut : confidentialité par défaut du type */
    confidentiality?: DocumentLevel | undefined;
    expiresOn?: string | undefined;
    bytes: Buffer;
    rawName: string | undefined;
    authorize: (tx: TenantTransaction) => Promise<void>;
    onStored?: (tx: TenantTransaction, documentId: string) => Promise<void>;
  }): Promise<string> {
    const { employeeId } = input;
    const prepared = await this.db.run(async (tx) => {
      await input.authorize(tx);
      const type = await tx.documentType.findUnique({ where: { id: input.documentTypeId } });
      if (!type || !type.isActive) {
        throw new ValidationFailedError([
          {
            path: 'documentTypeId',
            code: 'invalid',
            message: 'Unknown or inactive document type.',
          },
        ]);
      }
      if (type.requiresExpiry && !input.expiresOn) {
        throw new ValidationFailedError([
          {
            path: 'expiresOn',
            code: 'required',
            message: 'This document type requires an expiry date.',
          },
        ]);
      }
      const confidentiality =
        input.confidentiality ?? (type.defaultConfidentiality as DocumentLevel);
      // On ne dépose pas ce qu'on ne pourrait pas relire (ADR-053 : écriture C2/C3 sans droit)
      if (!(await this.canRead(tx, employeeId, confidentiality))) {
        throw new ForbiddenError(`You are not allowed to file ${confidentiality} documents.`);
      }
      return { type, confidentiality };
    });

    let file: InspectedFile;
    try {
      file = await this.files.inspectDocument(
        input.bytes,
        sanitizeFileName(input.rawName, 'document'),
      );
    } catch (error) {
      if (error instanceof FileInfectedError) await this.recordInfected(employeeId, error);
      throw error;
    }

    try {
      return await this.db.run(async (tx) => {
        await this.files.store(tx, file);
        const document = await tx.employeeDocument.create({
          data: {
            tenantId: currentTenantActor().tenantId,
            employeeId,
            documentTypeId: prepared.type.id,
            fileId: file.id,
            title: input.title,
            confidentiality: prepared.confidentiality,
            expiresOn: input.expiresOn ? new Date(`${input.expiresOn}T00:00:00.000Z`) : null,
            createdBy: currentTenantActor().userId,
          },
        });
        await this.audit(tx, 'employee.document_added', employeeId, {
          documentId: document.id,
          type: prepared.type.code,
          confidentiality: prepared.confidentiality,
          mimeType: file.mimeType,
          size: file.bytes.length,
          scanStatus: file.scanStatus,
        });
        await input.onStored?.(tx, document.id);
        return document.id;
      });
    } catch (error) {
      await this.files.discard(file);
      throw error;
    }
  }

  /** Menace détectée : rien n'est stocké, l'événement est journalisé (alerte) */
  private async recordInfected(employeeId: string, error: FileInfectedError) {
    await this.db.run((tx) =>
      this.audit(tx, 'employee.document_rejected_infected', employeeId, {
        signature: error.signature,
      }),
    );
  }

  async download(employeeId: string, documentId: string): Promise<DownloadedFile> {
    return this.db.run(async (tx) => {
      const document = await tx.employeeDocument.findUnique({ where: { id: documentId } });
      if (!document || document.employeeId !== employeeId) throw new ResourceNotFoundError();
      const level = document.confidentiality as DocumentLevel;
      // Même réponse qu'un document inexistant : son existence n'est pas révélée
      if (!(await this.canRead(tx, employeeId, level))) throw new ResourceNotFoundError();
      if (level === 'C3') assertRecentAuth();
      const file = await this.files.read(tx, document.fileId);
      if (level !== 'C1') {
        await this.audit(tx, 'employee.document_downloaded', employeeId, {
          documentId,
          confidentiality: level,
        });
      }
      return { bytes: file.bytes, mimeType: file.mimeType, fileName: file.originalName };
    });
  }

  async remove(employeeId: string, documentId: string): Promise<EmployeeDetail> {
    const key = await this.db.run(async (tx) => {
      await this.assertManaged(tx, employeeId);
      const document = await tx.employeeDocument.findUnique({ where: { id: documentId } });
      if (!document || document.employeeId !== employeeId) throw new ResourceNotFoundError();
      const level = document.confidentiality as DocumentLevel;
      if (!(await this.canRead(tx, employeeId, level))) throw new ResourceNotFoundError();
      // Justificatif d'une absence (congés) : conservé tant que l'absence y fait référence
      if (await tx.leaveRequest.count({ where: { documentId } })) {
        throw new ConflictError('This document justifies an absence and cannot be deleted.');
      }
      await tx.employeeDocument.delete({ where: { id: documentId } });
      const storageKey = await this.files.remove(tx, document.fileId);
      await this.audit(tx, 'employee.document_removed', employeeId, {
        documentId,
        title: document.title,
        confidentiality: level,
      });
      return storageKey;
    });
    await this.files.purge([key]);
    return this.employees.detail(employeeId);
  }

  // -------------------------------------------------------------------------
  // Photo (C0 : lisible avec le dossier)
  // -------------------------------------------------------------------------
  async setPhoto(employeeId: string, bytes: Buffer): Promise<EmployeeDetail> {
    await this.db.run((tx) => this.assertManaged(tx, employeeId));
    let file: InspectedFile;
    try {
      file = await this.files.inspectPhoto(bytes);
    } catch (error) {
      if (error instanceof FileInfectedError) await this.recordInfected(employeeId, error);
      throw error;
    }
    let previous: string | null;
    try {
      previous = await this.db.run(async (tx) => {
        const employee = await tx.employee.findUniqueOrThrow({
          where: { id: employeeId },
          select: { photoFileId: true },
        });
        await this.files.store(tx, file);
        await tx.employee.update({
          where: { id: employeeId },
          data: { photoFileId: file.id, updatedBy: currentTenantActor().userId },
        });
        await this.audit(tx, 'employee.photo_changed', employeeId, { scanStatus: file.scanStatus });
        return employee.photoFileId ? this.files.remove(tx, employee.photoFileId) : null;
      });
    } catch (error) {
      await this.files.discard(file);
      throw error;
    }
    if (previous) await this.files.purge([previous]);
    return this.employees.detail(employeeId);
  }

  async removePhoto(employeeId: string): Promise<EmployeeDetail> {
    const key = await this.db.run(async (tx) => {
      await this.assertManaged(tx, employeeId);
      const employee = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
        select: { photoFileId: true },
      });
      if (!employee.photoFileId) return null;
      await tx.employee.update({
        where: { id: employeeId },
        data: { photoFileId: null, updatedBy: currentTenantActor().userId },
      });
      await this.audit(tx, 'employee.photo_removed', employeeId, {});
      return this.files.remove(tx, employee.photoFileId);
    });
    if (key) await this.files.purge([key]);
    return this.employees.detail(employeeId);
  }

  async photo(employeeId: string): Promise<DownloadedFile> {
    return this.db.run(async (tx) => {
      if (!(await accessibleAmong(tx, READ, [employeeId])).has(employeeId)) {
        throw new ResourceNotFoundError();
      }
      const employee = await tx.employee.findUnique({
        where: { id: employeeId },
        select: { photoFileId: true },
      });
      if (!employee?.photoFileId) throw new ResourceNotFoundError();
      const file = await this.files.read(tx, employee.photoFileId);
      return { bytes: file.bytes, mimeType: file.mimeType, fileName: 'photo.jpg' };
    });
  }
}
