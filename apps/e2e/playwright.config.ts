import { defineConfig, devices } from '@playwright/test';
import {
  E2E_API_PORT,
  E2E_CLAMD_PORT,
  E2E_S3_PORT,
  E2E_WEB_PORT,
  E2E_WEB_URL,
  ROOT,
  rootEnv,
} from './env.js';

const env = rootEnv();
const required = ['TEST_DATABASE_URL', 'TEST_PLATFORM_DATABASE_URL', 'TEST_DATABASE_MIGRATION_URL'];
for (const key of required) {
  if (!env[key]) throw new Error(`${key} is not defined — run infra/scripts/db-setup first`);
}

/**
 * E2E sur la base de TEST uniquement : l'API et le web sont démarrés sur des ports dédiés
 * (4400 / 3400) pour ne jamais toucher l'environnement de développement.
 * Prérequis : `pnpm build` (l'API est lancée depuis apps/api/dist).
 */
export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env['CI'] ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: E2E_WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'api',
      command: 'node --enable-source-maps apps/api/dist/main.js',
      cwd: ROOT,
      url: `http://localhost:${E2E_API_PORT}/api/health/ready`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: 'test',
        API_PORT: String(E2E_API_PORT),
        DATABASE_URL: env['TEST_DATABASE_URL']!,
        PLATFORM_DATABASE_URL: env['TEST_PLATFORM_DATABASE_URL']!,
        WEB_ORIGIN: E2E_WEB_URL,
        LOG_LEVEL: 'warn',
        AUTH_RATE_LIMIT_MAX: '1000',
        // Limites en mémoire (jamais le Redis du poste) et assez hautes pour le parcours complet
        REDIS_URL: '',
        TENANT_RATE_LIMIT_MAX: '100000',
        // Fichiers : doublures S3 / clamd de global-setup (jamais le stockage de développement)
        STORAGE_S3_ENDPOINT: `http://127.0.0.1:${E2E_S3_PORT}`,
        STORAGE_S3_ACCESS_KEY: 'e2e-access',
        STORAGE_S3_SECRET_KEY: 'e2e-secret',
        STORAGE_S3_BUCKET: 'ghr-e2e',
        ANTIVIRUS_MODE: 'clamav',
        CLAMAV_HOST: '127.0.0.1',
        CLAMAV_PORT: String(E2E_CLAMD_PORT),
        // E-mails : aucun envoi (les liens d'activation restent affichés à l'administrateur) ;
        // l'envoi réel est couvert par les tests d'intégration (fichiers .eml, SMTP)
        MAIL_TRANSPORT: 'disabled',
      },
    },
    {
      name: 'web',
      command: `pnpm --filter @ghr/web exec next dev --port ${E2E_WEB_PORT}`,
      cwd: ROOT,
      url: `${E2E_WEB_URL}/fr`,
      reuseExistingServer: false,
      timeout: 180_000,
      // Dossier de build dédié : cohabite avec un `pnpm dev` déjà lancé sur le poste
      env: {
        API_INTERNAL_URL: `http://localhost:${E2E_API_PORT}`,
        NEXT_DIST_DIR: '.next-e2e',
        NEXT_TELEMETRY_DISABLED: '1',
      },
    },
  ],
});
