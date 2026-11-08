import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { ErrorCode } from '@ghr/contracts';
import { DomainError } from '../errors/domain-error.js';

export interface ObjectStorageOptions {
  endpoint: string | undefined;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  forcePathStyle: boolean;
}

export class StorageUnavailableError extends DomainError {
  constructor() {
    super(ErrorCode.SERVICE_UNAVAILABLE, 503, 'File storage is unavailable.');
  }
}

/**
 * Stockage objet compatible S3 (MinIO en local, AWS S3 / passerelle Azure / on-premise par
 * configuration, ADR-016). Le contenu y est déjà CHIFFRÉ par l'application : le stockage
 * ne voit jamais un document en clair.
 */
export class ObjectStorage {
  private readonly client: S3Client | null;
  private bucketReady: Promise<void> | null = null;

  constructor(private readonly options: ObjectStorageOptions) {
    this.client = options.endpoint
      ? new S3Client({
          endpoint: options.endpoint,
          region: options.region,
          forcePathStyle: options.forcePathStyle,
          credentials: { accessKeyId: options.accessKey, secretAccessKey: options.secretKey },
          maxAttempts: 2,
          // Somme de contrôle seulement si l'opération l'exige : compatible MinIO et passerelles
          // S3 (l'intégrité est garantie par l'AEAD et le SHA-256 vérifié à la lecture)
          requestChecksumCalculation: 'WHEN_REQUIRED',
          responseChecksumValidation: 'WHEN_REQUIRED',
        })
      : null;
  }

  get configured(): boolean {
    return this.client !== null;
  }

  private require(): S3Client {
    if (!this.client) throw new StorageUnavailableError();
    return this.client;
  }

  /** Crée le compartiment à la première écriture s'il n'existe pas encore */
  private ensureBucket(): Promise<void> {
    const client = this.require();
    this.bucketReady ??= client
      .send(new HeadBucketCommand({ Bucket: this.options.bucket }))
      .then(() => undefined)
      .catch(async () => {
        await client.send(new CreateBucketCommand({ Bucket: this.options.bucket }));
      })
      .catch((error: unknown) => {
        this.bucketReady = null;
        throw error;
      });
    return this.bucketReady;
  }

  private async call<T>(run: (client: S3Client) => Promise<T>): Promise<T> {
    const client = this.require();
    try {
      await this.ensureBucket();
      return await run(client);
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw Object.assign(new StorageUnavailableError(), { cause: error });
    }
  }

  put(key: string, body: Buffer): Promise<void> {
    return this.call(async (c) => {
      await c.send(
        new PutObjectCommand({
          Bucket: this.options.bucket,
          Key: key,
          Body: body,
          ContentType: 'application/octet-stream',
        }),
      );
    });
  }

  get(key: string): Promise<Buffer> {
    return this.call(async (c) => {
      const res = await c.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: key }));
      return Buffer.from(await res.Body!.transformToByteArray());
    });
  }

  delete(key: string): Promise<void> {
    return this.call(async (c) => {
      await c.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }));
    });
  }

  /** Disponibilité (compartiment joignable, créé au besoin) — vérification de santé */
  async ping(): Promise<boolean> {
    if (!this.client) return false;
    try {
      await this.ensureBucket();
      await this.client.send(new HeadBucketCommand({ Bucket: this.options.bucket }));
      return true;
    } catch {
      return false;
    }
  }
}
