import { livenessSchema, readinessSchema } from '@ghr/contracts';
import { Controller, Get, HttpStatus, Res, VERSION_NEUTRAL } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { HealthService } from './health.service.js';

/**
 * Sondes d'exploitation (non versionnées) : /api/health/live et /api/health/ready.
 * Publiques par nature ; elles n'exposent aucune donnée métier ni détail d'infrastructure.
 */
@ApiTags('health')
@Public()
// Sondes hors limites de débit : les limiteurs sont NOMMÉS (global, auth) — `@SkipThrottle()` sans
// argument ne vise que `default` et laissait chaque sonde consommer le compteur partagé (Redis)
@SkipThrottle({ global: true, auth: true })
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness : le processus répond' })
  @ApiOkResponse({ schema: openApiSchema(livenessSchema) })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness : base de données joignable et migrations à jour' })
  @ApiOkResponse({ description: 'Prêt à servir', schema: openApiSchema(readinessSchema) })
  @ApiServiceUnavailableResponse({
    description: 'Non prêt',
    schema: openApiSchema(readinessSchema),
  })
  async ready(@Res({ passthrough: true }) res: Response) {
    const readiness = await this.health.readiness();
    res.status(readiness.status === 'down' ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.OK);
    res.setHeader('Cache-Control', 'no-store');
    return readiness;
  }
}
