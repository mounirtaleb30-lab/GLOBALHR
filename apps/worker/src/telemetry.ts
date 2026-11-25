/**
 * Télémétrie OpenTelemetry (ADR-080), chargée AVANT l'application :
 *   node --import ./dist/telemetry.js dist/main.js
 * Inactive sauf OTEL_ENABLED=true (le SDK n'est alors même pas chargé).
 */
import { readFileSync } from 'node:fs';
import { loadWorkspaceEnv } from '@ghr/server-kit';

loadWorkspaceEnv(import.meta.dirname);
if (process.env['OTEL_ENABLED'] === 'true') {
  const { startTelemetry } = await import('@ghr/server-kit/telemetry');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  startTelemetry({ serviceName: 'ghr-worker', serviceVersion: pkg.version });
}
