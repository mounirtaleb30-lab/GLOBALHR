import { z } from 'zod';

export const dependencyStatusSchema = z.enum(['up', 'down', 'not_configured']);
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

export const dependencyCheckSchema = z.object({
  status: dependencyStatusSchema,
  /** Latence mesurée de la vérification, en millisecondes */
  latencyMs: z.number().nonnegative().optional(),
  /** Message non technique (aucun détail d'infrastructure exposé) */
  message: z.string().optional(),
});
export type DependencyCheck = z.infer<typeof dependencyCheckSchema>;

export const livenessSchema = z.object({
  status: z.literal('ok'),
});

export const readinessSchema = z.object({
  status: z.enum(['ok', 'degraded', 'down']),
  version: z.string(),
  uptimeSeconds: z.number().nonnegative(),
  checkedAt: z.iso.datetime(),
  checks: z.object({
    database: dependencyCheckSchema,
    migrations: dependencyCheckSchema,
    redis: dependencyCheckSchema,
    /** Stockage objet des documents (ADR-055) */
    storage: dependencyCheckSchema,
    /** Antivirus des fichiers déposés (ADR-055) */
    antivirus: dependencyCheckSchema,
  }),
});
export type Readiness = z.infer<typeof readinessSchema>;
