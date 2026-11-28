import { loadWorkspaceEnv } from '@ghr/server-kit';
import { loadAppConfig } from '../src/config/app-config.js';

loadWorkspaceEnv(import.meta.dirname);

/** Configuration de test : TOUTES les connexions visent la base ghr_test */
export function testConfig(overrides: Record<string, string> = {}) {
  return loadAppConfig({
    NODE_ENV: 'test',
    DATABASE_URL: process.env['TEST_DATABASE_URL'] ?? '',
    PLATFORM_DATABASE_URL: process.env['TEST_PLATFORM_DATABASE_URL'] ?? '',
    LOG_LEVEL: process.env['TEST_LOG_LEVEL'] ?? 'silent',
    SWAGGER_ENABLED: 'true',
    RATE_LIMIT_MAX: '10000',
    AUTH_RATE_LIMIT_MAX: '10000',
    TENANT_RATE_LIMIT_MAX: '100000',
    REDIS_URL: '',
    // Fichiers : non configurés par défaut ; la suite GED démarre ses doublures S3 / clamd
    STORAGE_S3_ENDPOINT: '',
    ANTIVIRUS_MODE: 'disabled',
    // Imports : traités seulement par la suite dédiée (évite qu'une autre suite les prenne)
    IMPORTS_RUNNER_ENABLED: 'false',
    // Paie : calculs traités seulement par la suite de paie
    PAYROLL_RUNNER_ENABLED: 'false',
    // E-mails : aucun envoi (liens d'activation renvoyés) sauf dans la suite des notifications
    MAIL_TRANSPORT: 'disabled',
    MAIL_RUNNER_ENABLED: 'false',
    TIME_RUNNER_ENABLED: 'false',
    TIME_PULL_ALLOW_PRIVATE: 'true',
    RECRUITMENT_RUNNER_ENABLED: 'false',
    PERFORMANCE_RUNNER_ENABLED: 'false',
    ANALYTICS_RUNNER_ENABLED: 'false',
    REPORTS_RUNNER_ENABLED: 'false',
    NOTIFICATIONS_REMINDERS_ENABLED: 'false',
    ...overrides,
  });
}
