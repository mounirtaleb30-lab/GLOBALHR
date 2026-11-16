import { z } from 'zod';

export const PLATFORM_ROLES = ['SUPERADMIN', 'SUPPORT'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

/** Étapes du parcours de connexion SuperAdmin (MFA obligatoire) */
export const AUTH_STEPS = ['MFA_SETUP', 'MFA_VERIFY', 'PASSWORD_CHANGE', 'DONE'] as const;
export type AuthStep = (typeof AUTH_STEPS)[number];

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

const email = z
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());
const challengeToken = z.string().min(20).max(200);
const totpCode = z.string().regex(/^\d{6}$/, 'Le code doit comporter 6 chiffres');
const recoveryCode = z
  .string()
  .regex(/^[a-z2-9]{5}-[a-z2-9]{5}$/i, 'Format attendu : xxxxx-xxxxx')
  .transform((v) => v.toLowerCase());

export const loginRequestSchema = z.strictObject({
  email,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const challengeRequestSchema = z.strictObject({ challengeToken });

export const mfaActivateRequestSchema = z.strictObject({ challengeToken, code: totpCode });

export const mfaVerifyRequestSchema = z
  .strictObject({
    challengeToken,
    code: totpCode.optional(),
    recoveryCode: recoveryCode.optional(),
  })
  .refine((v) => Boolean(v.code) !== Boolean(v.recoveryCode), {
    message: 'Fournir soit un code TOTP, soit un code de secours',
    path: ['code'],
  });

export const passwordChangeRequestSchema = z.strictObject({
  challengeToken,
  newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});

export const platformMeSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  role: z.enum(PLATFORM_ROLES),
  mfaEnabled: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  /** Thème de l'interface (ADR-061) */
  themePreference: z.enum(['SYSTEM', 'LIGHT', 'DARK']),
});
export type PlatformMe = z.infer<typeof platformMeSchema>;

export const authStepResponseSchema = z.object({
  step: z.enum(AUTH_STEPS),
  /** Jeton de l'étape suivante (absent quand step = DONE) */
  challengeToken: z.string().optional(),
  /** Codes de secours : renvoyés UNE SEULE FOIS, à l'activation de la MFA */
  recoveryCodes: z.array(z.string()).optional(),
  user: platformMeSchema.optional(),
});
export type AuthStepResponse = z.infer<typeof authStepResponseSchema>;

export const mfaSetupResponseSchema = z.object({
  /** Secret en base32 (saisie manuelle dans l'application d'authentification) */
  secret: z.string(),
  otpauthUri: z.string(),
});
export type MfaSetupResponse = z.infer<typeof mfaSetupResponseSchema>;

/** Noms des cookies de session plateforme */
export const PLATFORM_COOKIES = {
  access: 'ghr_pa',
  refresh: 'ghr_pr',
  csrf: 'ghr_csrf',
} as const;
export const CSRF_HEADER = 'x-csrf-token';
