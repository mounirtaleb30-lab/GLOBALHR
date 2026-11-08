import { z } from 'zod';

export const SUPPORTED_LOCALES = ['fr', 'en', 'ar'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'fr';
export const RTL_LOCALES: readonly Locale[] = ['ar'];

export const localeSchema = z.enum(SUPPORTED_LOCALES);

/** Libellés traduits stockés en JSONB : au moins la langue par défaut */
export const labelsSchema = z
  .object({ fr: z.string().min(1).max(200) })
  .catchall(z.string().min(1).max(200));
export type Labels = z.infer<typeof labelsSchema>;

export function isRtl(locale: string): boolean {
  return (RTL_LOCALES as readonly string[]).includes(locale);
}
