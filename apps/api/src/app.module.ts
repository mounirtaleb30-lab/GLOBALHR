import { type DynamicModule, Global, Module, type Type } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { APP_CONFIG, type AppConfig } from './config/app-config.js';
import { DatabaseModule } from './core/database/database.module.js';
import { FilesModule } from './core/files/files.module.js';
import { ProblemDetailsFilter } from './core/errors/problem-details.filter.js';
import { LoggingModule } from './core/logging/logging.module.js';
import { SecurityModule } from './core/security/security.module.js';
import { TenantThrottlingModule, ThrottlingModule } from './core/security/throttling.module.js';
import { BuilderModule } from './modules/builder/index.js';
import { EmployeeModule } from './modules/employee/index.js';
import { HealthModule } from './modules/health/health.module.js';
import { IamModule } from './modules/iam/iam.module.js';
import { ImportsModule } from './modules/imports/index.js';
import { BrandingModule } from './modules/branding/index.js';
import { LeaveModule } from './modules/leave/index.js';
import { NotificationsModule } from './modules/notifications/index.js';
import { PayrollModule } from './modules/payroll/index.js';
import { PerformanceModule } from './modules/performance/index.js';
import { AnalyticsModule } from './modules/analytics/index.js';
import { ReportsModule } from './modules/reports/index.js';
import { AttestationsModule } from './modules/attestations/index.js';
import { RecruitmentModule } from './modules/recruitment/index.js';
import { TalentModule } from './modules/talent/index.js';
import { TimeModule } from './modules/time/index.js';
import { TrainingModule } from './modules/training/index.js';
import { OrganizationModule } from './modules/organization/index.js';
import { PlatformModule } from './modules/platform/index.js';
import { WorkflowModule } from './modules/workflow/index.js';

@Global()
@Module({})
class ConfigModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: ConfigModule,
      providers: [{ provide: APP_CONFIG, useValue: Object.freeze(config) }],
      exports: [APP_CONFIG],
    };
  }
}

/**
 * Module racine. La configuration est injectée (et non lue dans process.env par les
 * modules) : les tests construisent l'application avec leur propre configuration.
 *
 * Les modules métier (platform, iam, organization…) seront ajoutés ici phase par phase.
 */
@Module({})
export class AppModule {
  /** `extraModules` : réservé aux tests (contrôleurs de test exerçant la chaîne complète) */
  static forRoot(config: AppConfig, extraModules: Type[] = []): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggingModule,
        ThrottlingModule,
        DatabaseModule,
        SecurityModule,
        // Limite par client : après l'authentification (ordre des gardes globaux)
        TenantThrottlingModule,
        FilesModule,
        HealthModule,
        NotificationsModule,
        PlatformModule,
        IamModule,
        OrganizationModule,
        EmployeeModule,
        WorkflowModule,
        BuilderModule,
        ImportsModule,
        LeaveModule,
        BrandingModule,
        PayrollModule,
        TrainingModule,
        PerformanceModule,
        TalentModule,
        TimeModule,
        RecruitmentModule,
        AttestationsModule,
        AnalyticsModule,
        ReportsModule,
        ...extraModules,
      ],
      providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
    };
  }
}
