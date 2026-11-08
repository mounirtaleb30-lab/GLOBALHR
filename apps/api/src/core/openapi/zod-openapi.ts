import type { SchemaObject } from '@nestjs/swagger';
import { z } from 'zod';

/**
 * Convertit un schéma Zod (source unique de vérité) en schéma OpenAPI 3.0
 * pour la documentation Swagger. Aucune duplication manuelle des DTO.
 */
export function openApiSchema(schema: z.ZodType, io: 'input' | 'output' = 'output'): SchemaObject {
  const json = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io,
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  delete json['$schema'];
  return json as SchemaObject;
}
