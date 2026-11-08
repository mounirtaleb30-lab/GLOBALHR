import { z } from 'zod';

export const PAGINATION_DEFAULT_LIMIT = 25;
export const PAGINATION_MAX_LIMIT = 100;

/**
 * Paramètres de pagination par curseur (keyset) — obligatoires sur toute liste (docs/07 §6).
 * `cursor` est opaque pour le client.
 */
export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(PAGINATION_MAX_LIMIT).default(PAGINATION_DEFAULT_LIMIT),
  cursor: z.string().max(512).optional(),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export const pageInfoSchema = z.object({
  limit: z.number().int(),
  nextCursor: z.string().nullable(),
});

export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    page: pageInfoSchema,
  });
