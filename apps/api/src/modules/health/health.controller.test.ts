import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { HealthController } from './health.controller.js';

/** Clé de métadonnées de @nestjs/throttler pour l'exemption d'un limiteur nommé */
const skipped = (name: string) =>
  Reflect.getMetadata(`THROTTLER:SKIP${name}`, HealthController) as boolean | undefined;

describe('health probes', () => {
  it('are exempt from EVERY named rate limiter (probes must not consume the shared counter)', () => {
    // Noms des limiteurs déclarés dans core/security/throttling.module.ts
    expect(skipped('global')).toBe(true);
    expect(skipped('auth')).toBe(true);
  });
});
