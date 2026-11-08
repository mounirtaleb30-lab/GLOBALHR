import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { AntivirusScanner } from './antivirus.js';
import { FilesService } from './files.service.js';
import { ObjectStorage } from './object-storage.js';

/** Stockage objet, antivirus et cycle de vie des fichiers (ADR-055) */
@Global()
@Module({
  providers: [
    {
      provide: ObjectStorage,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new ObjectStorage({
          endpoint: config.STORAGE_S3_ENDPOINT,
          region: config.STORAGE_S3_REGION,
          bucket: config.STORAGE_S3_BUCKET,
          accessKey: config.STORAGE_S3_ACCESS_KEY,
          secretKey: config.STORAGE_S3_SECRET_KEY,
          forcePathStyle: config.STORAGE_S3_FORCE_PATH_STYLE,
        }),
    },
    {
      provide: AntivirusScanner,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new AntivirusScanner({
          mode: config.ANTIVIRUS_MODE,
          host: config.CLAMAV_HOST,
          port: config.CLAMAV_PORT,
          timeoutMs: config.CLAMAV_TIMEOUT_MS,
        }),
    },
    FilesService,
  ],
  exports: [ObjectStorage, AntivirusScanner, FilesService],
})
export class FilesModule {}
