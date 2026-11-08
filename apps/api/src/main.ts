import 'reflect-metadata';
import { Logger } from 'nestjs-pino';
import { createApp } from './bootstrap/create-app.js';
import { loadAppConfig } from './config/app-config.js';

async function bootstrap(): Promise<void> {
  const config = loadAppConfig();
  const app = await createApp(config);
  await app.listen(config.API_PORT, config.API_HOST);
  app
    .get(Logger)
    .log(
      `API ${config.version} listening on http://${config.API_HOST}:${config.API_PORT}/api (env: ${config.NODE_ENV})`,
      'Bootstrap',
    );
}

bootstrap().catch((error: unknown) => {
  // La configuration invalide arrive ici avant que le logger ne soit prêt
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
