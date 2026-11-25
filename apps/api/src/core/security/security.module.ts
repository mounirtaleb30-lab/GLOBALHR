import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { AccessGuard } from '../auth/access.guard.js';
import { CapabilityService } from '../authorization/capability.service.js';
import { AccessTokenService } from './access-token.js';
import { SecretBox, decodeMasterKey, decodePreviousKeys } from './crypto.js';
import { SessionCookies } from './session-cookies.js';
import { TenantDataCipher } from './tenant-data-cipher.js';

@Global()
@Module({
  providers: [
    {
      provide: AccessTokenService,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new AccessTokenService(
          config.AUTH_JWT_PRIVATE_KEY,
          config.AUTH_ACCESS_TOKEN_TTL_SECONDS,
          config.AUTH_JWT_PREVIOUS_PUBLIC_KEYS,
        ),
    },
    {
      provide: SecretBox,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new SecretBox(
          decodeMasterKey(config.PLATFORM_ENCRYPTION_KEY),
          decodePreviousKeys(config.PLATFORM_ENCRYPTION_PREVIOUS_KEYS),
        ),
    },
    {
      provide: TenantDataCipher,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new TenantDataCipher(
          decodeMasterKey(config.PLATFORM_ENCRYPTION_KEY),
          decodePreviousKeys(config.PLATFORM_ENCRYPTION_PREVIOUS_KEYS),
        ),
    },
    SessionCookies,
    CapabilityService,
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [AccessTokenService, SecretBox, TenantDataCipher, SessionCookies, CapabilityService],
})
export class SecurityModule {}
