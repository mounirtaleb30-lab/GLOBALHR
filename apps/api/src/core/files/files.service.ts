import { createHash } from 'node:crypto';
import type { TenantTransaction } from '@ghr/database';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { v7 as uuidv7 } from 'uuid';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { RequestContext } from '../context/request-context.js';
import { TenantDataCipher } from '../security/tenant-data-cipher.js';
import { AntivirusScanner } from './antivirus.js';
import {
  type DetectedType,
  FileRejectedError,
  detectType,
  inspectDocument,
} from './file-inspection.js';
import { ObjectStorage, StorageUnavailableError } from './object-storage.js';
import { reencodePhoto } from './photo.js';

/** Fichier contrôlé, prêt à être stocké (aucune écriture n'a encore eu lieu) */
export interface InspectedFile {
  id: string;
  key: string;
  purpose: 'EMPLOYEE_DOCUMENT' | 'EMPLOYEE_PHOTO' | 'CANDIDATE_CV';
  bytes: Buffer;
  mimeType: DetectedType;
  originalName: string;
  scanStatus: 'CLEAN' | 'NOT_SCANNED';
}

/** Client du contexte : utilisateur authentifié, ou dépôt public rattaché à un client (CV) */
const contextTenant = () => {
  const tenantId = RequestContext.get()?.tenantId;
  if (!tenantId) throw new Error('No tenant in context');
  return tenantId;
};

export const storageKeyOf = (tenantId: string, fileId: string) =>
  `tenants/${tenantId}/files/${fileId}`;

/**
 * Cycle de vie d'un fichier (ADR-055) :
 * 1. `inspect…` (hors transaction) : taille, type réel, contenu actif, antivirus, ré-encodage
 *    des photos — rien n'est écrit si un contrôle échoue ;
 * 2. `store` (dans la transaction de l'opération) : chiffrement par la clé du tenant, dépôt
 *    de l'objet, métadonnées ; si la transaction échoue ensuite, `discard` retire l'objet ;
 * 3. `read` : déchiffrement et contrôle d'intégrité (SHA-256) ;
 * 4. `remove` : métadonnées supprimées dans la transaction, objet APRÈS validation (`purge`).
 */
@Injectable()
export class FilesService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly storage: ObjectStorage,
    private readonly antivirus: AntivirusScanner,
    private readonly cipher: TenantDataCipher,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(FilesService.name);
  }

  get maxBytes(): number {
    return this.config.FILE_MAX_SIZE_MB * 1024 * 1024;
  }

  /** Vérifie la disponibilité du stockage AVANT d'analyser (échec rapide et explicite) */
  private assertStorage() {
    if (!this.storage.configured) throw new StorageUnavailableError();
  }

  async inspectDocument(
    bytes: Buffer,
    originalName: string,
    purpose: 'EMPLOYEE_DOCUMENT' | 'CANDIDATE_CV' = 'EMPLOYEE_DOCUMENT',
  ): Promise<InspectedFile> {
    this.assertStorage();
    const mimeType = inspectDocument(bytes, this.maxBytes);
    const scanStatus = await this.antivirus.scan(bytes);
    const tenantId = contextTenant();
    const id = uuidv7();
    return {
      id,
      key: storageKeyOf(tenantId, id),
      purpose,
      bytes,
      mimeType,
      originalName,
      scanStatus,
    };
  }

  /** Photo : analysée telle que reçue, puis ré-encodée en JPEG (sans métadonnées) */
  async inspectPhoto(bytes: Buffer): Promise<InspectedFile> {
    this.assertStorage();
    const type = inspectDocument(bytes, this.maxBytes);
    if (type === 'application/pdf' || !detectType(bytes)) {
      throw new FileRejectedError('A photo must be a JPEG or PNG image.');
    }
    const scanStatus = await this.antivirus.scan(bytes);
    const tenantId = contextTenant();
    const id = uuidv7();
    return {
      id,
      key: storageKeyOf(tenantId, id),
      purpose: 'EMPLOYEE_PHOTO',
      bytes: reencodePhoto(bytes, type),
      mimeType: 'image/jpeg',
      originalName: 'photo.jpg',
      scanStatus,
    };
  }

  async store(tx: TenantTransaction, file: InspectedFile): Promise<void> {
    const tenantId = contextTenant();
    const createdBy = RequestContext.get()?.userId ?? null;
    const { version, payload } = await this.cipher.encryptBytes(
      tx,
      tenantId,
      file.bytes,
      `file:${file.id}`,
    );
    await this.storage.put(file.key, payload);
    await tx.storedFile.create({
      data: {
        id: file.id,
        tenantId,
        purpose: file.purpose,
        storageKey: file.key,
        originalName: file.originalName,
        mimeType: file.mimeType,
        size: file.bytes.length,
        sha256: new Uint8Array(createHash('sha256').update(file.bytes).digest()),
        scanStatus: file.scanStatus,
        keyVersion: version,
        createdBy,
      },
      select: { id: true },
    });
  }

  /** Retire l'objet d'une opération annulée (transaction en échec) — au mieux */
  async discard(file: InspectedFile): Promise<void> {
    await this.purge([file.key]);
  }

  async read(tx: TenantTransaction, fileId: string) {
    const tenantId = contextTenant();
    const row = await tx.storedFile.findUniqueOrThrow({ where: { id: fileId } });
    const payload = await this.storage.get(row.storageKey);
    const bytes = await this.cipher.decryptBytes(tx, tenantId, payload, `file:${row.id}`);
    const digest = createHash('sha256').update(bytes).digest();
    if (!digest.equals(Buffer.from(row.sha256)))
      throw new Error(`File ${row.id} integrity check failed`);
    return { bytes, mimeType: row.mimeType, originalName: row.originalName };
  }

  /** Supprime les métadonnées ; renvoie la clé de l'objet à purger APRÈS la transaction */
  async remove(tx: TenantTransaction, fileId: string): Promise<string> {
    const row = await tx.storedFile.delete({ where: { id: fileId }, select: { storageKey: true } });
    return row.storageKey;
  }

  /** Suppression des objets (après validation de la transaction) ; un échec est journalisé */
  async purge(keys: string[]): Promise<void> {
    for (const key of keys) {
      try {
        await this.storage.delete(key);
      } catch (error) {
        this.logger.error({ err: error, key }, 'Orphan object could not be deleted');
      }
    }
  }
}
