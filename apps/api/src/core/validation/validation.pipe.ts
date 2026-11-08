import type { FieldError } from '@ghr/contracts';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { ValidationFailedError } from '../errors/domain-error.js';

function pathToString(path: StandardSchemaV1.Issue['path']): string {
  if (!path?.length) return '';
  return path
    .map((segment) => String(typeof segment === 'object' ? segment.key : segment))
    .join('.');
}

export function issuesToFieldErrors(issues: readonly StandardSchemaV1.Issue[]): FieldError[] {
  return issues.map((issue) => ({
    path: pathToString(issue.path),
    code: 'invalid',
    message: issue.message,
  }));
}

/**
 * Pipe global : chaque paramètre déclaré avec `{ schema }` (Zod, via Standard Schema)
 * est validé ; la valeur transformée par le schéma est transmise au contrôleur.
 * Les erreurs sont normalisées (VALIDATION_FAILED + liste des champs).
 *
 * Règle projet : les DTO d'entrée utilisent z.strictObject() — un champ inconnu
 * (ex. tenantId, createdBy) est REFUSÉ, jamais ignoré (anti mass-assignment).
 */
export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    transform: true,
    exceptionFactory: (issues) => new ValidationFailedError(issuesToFieldErrors(issues)),
  });
}
