import { z } from 'zod';
import { SUPPORTED_LOCALES } from '../i18n.js';

/**
 * Registre FERMÉ des paramètres globaux de la plateforme. Seules ces clés existent ;
 * la base ne stocke que les valeurs modifiées (sinon la valeur par défaut s'applique).
 */
export const PLATFORM_SETTINGS = {
  'tenancy.defaultLocale': {
    group: 'tenancy',
    schema: z.enum(SUPPORTED_LOCALES),
    defaultValue: 'fr',
  },
  'tenancy.defaultTimezone': {
    group: 'tenancy',
    schema: z
      .string()
      .regex(
        /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$|^UTC$/,
        'Fuseau IANA attendu (ex. Africa/Casablanca)',
      ),
    defaultValue: 'Africa/Casablanca',
  },
  'tenancy.defaultCurrency': {
    group: 'tenancy',
    schema: z.string().regex(/^[A-Z]{3}$/, 'Code ISO 4217 attendu'),
    defaultValue: 'MAD',
  },
  'security.defaultPasswordMinLength': {
    group: 'security',
    schema: z.number().int().min(10).max(128),
    defaultValue: 12,
  },
  'security.defaultLockoutThreshold': {
    group: 'security',
    schema: z.number().int().min(3).max(20),
    defaultValue: 5,
  },
  'security.defaultRequireMfaForAll': {
    group: 'security',
    schema: z.boolean(),
    defaultValue: false,
  },
  'invitations.ttlHours': {
    group: 'invitations',
    schema: z.number().int().min(1).max(336),
    defaultValue: 72,
  },
} as const satisfies Record<string, { group: string; schema: z.ZodType; defaultValue: unknown }>;

export type PlatformSettingKey = keyof typeof PLATFORM_SETTINGS;
export type PlatformSettingValues = {
  [K in PlatformSettingKey]: z.infer<(typeof PLATFORM_SETTINGS)[K]['schema']>;
};
export const PLATFORM_SETTING_KEYS = Object.keys(PLATFORM_SETTINGS) as PlatformSettingKey[];

export function isPlatformSettingKey(key: string): key is PlatformSettingKey {
  return Object.hasOwn(PLATFORM_SETTINGS, key);
}

export const updateSettingRequestSchema = z.strictObject({ value: z.unknown() });

export const platformSettingSchema = z.object({
  key: z.string(),
  group: z.string(),
  value: z.unknown(),
  defaultValue: z.unknown(),
  isDefault: z.boolean(),
  updatedAt: z.iso.datetime().nullable(),
});
export type PlatformSetting = z.infer<typeof platformSettingSchema>;
