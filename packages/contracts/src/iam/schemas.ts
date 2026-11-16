import { z } from 'zod';
import { SUPPORTED_LOCALES, labelsSchema } from '../i18n.js';
import { PAGINATION_DEFAULT_LIMIT, PAGINATION_MAX_LIMIT } from '../pagination.js';
import { AUTH_STEPS, PASSWORD_MAX_LENGTH } from '../platform/auth.js';
import { tenantSlugSchema } from '../platform/resources.js';
import { entityAttributesSchema } from '../builder/index.js';
import { PERMISSION_CODES } from './permissions.js';

/** Cookies de session des utilisateurs clients (distincts de ceux de l'éditeur) */
export const TENANT_COOKIES = {
  access: 'ghr_ta',
  refresh: 'ghr_tr',
  csrf: 'ghr_tcsrf',
} as const;

// ---------------------------------------------------------------------------
// Périmètres (ABAC)
// ---------------------------------------------------------------------------
export const SCOPE_TYPES = [
  'TENANT',
  'COUNTRY',
  'COMPANY',
  'ESTABLISHMENT',
  'ORG_UNIT_TREE',
  'MANAGED_DIRECT',
  'MANAGED_ALL',
  'POPULATION',
  'SELF',
] as const;
export type ScopeType = (typeof SCOPE_TYPES)[number];

/**
 * Périmètres appliqués aux données (ADR-053). Les populations sont enregistrables mais
 * n'accordent AUCUN accès tant qu'elles n'existent pas — échec fermé.
 * Sur l'organisation (sociétés, structure), un établissement ou une unité vaut pour sa
 * société ; les périmètres « équipe » et « soi-même » n'y donnent rien.
 */
export const ENFORCED_SCOPE_TYPES: readonly ScopeType[] = [
  'TENANT',
  'COUNTRY',
  'COMPANY',
  'ESTABLISHMENT',
  'ORG_UNIT_TREE',
  'MANAGED_DIRECT',
  'MANAGED_ALL',
  'SELF',
];

export const scopeInputSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.enum(['TENANT', 'MANAGED_DIRECT', 'MANAGED_ALL', 'SELF']) }),
  z.strictObject({ type: z.literal('COUNTRY'), refCode: z.string().regex(/^[A-Z]{2}$/) }),
  z.strictObject({
    type: z.enum(['COMPANY', 'ESTABLISHMENT', 'ORG_UNIT_TREE', 'POPULATION']),
    refId: z.uuid(),
  }),
]);
export type ScopeInput = z.infer<typeof scopeInputSchema>;

// ---------------------------------------------------------------------------
// Authentification des utilisateurs clients
// ---------------------------------------------------------------------------
const email = z
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());

export const tenantLoginSchema = z.strictObject({
  tenant: tenantSlugSchema,
  email,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type TenantLogin = z.infer<typeof tenantLoginSchema>;

export const tenantMeSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  locale: z.string().nullable(),
  mfaEnabled: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  /** Thème de l'interface (ADR-061) */
  themePreference: z.enum(['SYSTEM', 'LIGHT', 'DARK']),
  tenant: z.object({ id: z.uuid(), slug: z.string(), name: z.string() }),
});
export type TenantMe = z.infer<typeof tenantMeSchema>;

export const tenantAuthStepSchema = z.object({
  step: z.enum(AUTH_STEPS),
  challengeToken: z.string().optional(),
  recoveryCodes: z.array(z.string()).optional(),
  /** Étape PASSWORD_CHANGE : longueur minimale exigée par la politique du client */
  passwordMinLength: z.number().int().optional(),
  user: tenantMeSchema.optional(),
});
export type TenantAuthStep = z.infer<typeof tenantAuthStepSchema>;

/** Remplacement obligatoire d'un mot de passe provisoire, pendant la connexion (ADR-069) */
export const requiredPasswordChangeSchema = z.strictObject({
  challengeToken: z.string().min(20).max(200),
  newPassword: z.string().min(10).max(PASSWORD_MAX_LENGTH),
});

/** Validité d'un mot de passe provisoire fixé par un administrateur (ADR-069) */
export const TEMPORARY_PASSWORD_TTL_HOURS = 72;

/** Mot de passe provisoire : saisi par l'administrateur, ou généré s'il est omis */
export const setTemporaryPasswordSchema = z.strictObject({
  password: z.string().min(10).max(PASSWORD_MAX_LENGTH).optional(),
});
export type SetTemporaryPassword = z.infer<typeof setTemporaryPasswordSchema>;

export const temporaryPasswordIssuedSchema = z.object({
  /** Mot de passe généré, affiché une seule fois ; null si l'administrateur l'a saisi */
  password: z.string().nullable(),
  expiresAt: z.iso.datetime(),
});
export type TemporaryPasswordIssued = z.infer<typeof temporaryPasswordIssuedSchema>;

export const capabilitiesSchema = z.object({
  permissions: z.array(z.string()),
  /** Modules activés pour le client (licence) : pilotent aussi la navigation */
  modules: z.array(z.string()),
  /** Périmètres effectifs par permission (TENANT = tout le client) */
  scopes: z.record(
    z.string(),
    z.array(
      z.object({
        type: z.enum(SCOPE_TYPES),
        refId: z.string().nullable(),
        refCode: z.string().nullable(),
      }),
    ),
  ),
});
export type Capabilities = z.infer<typeof capabilitiesSchema>;

export const invitationInfoSchema = z.object({
  tenantName: z.string(),
  email: z.string(),
  displayName: z.string(),
  expiresAt: z.iso.datetime(),
  passwordMinLength: z.number().int(),
});
export type InvitationInfo = z.infer<typeof invitationInfoSchema>;

export const invitationLookupSchema = z.strictObject({
  tenant: tenantSlugSchema,
  token: z.string().min(20).max(200),
});

export const acceptInvitationSchema = z.strictObject({
  tenant: tenantSlugSchema,
  token: z.string().min(20).max(200),
  password: z.string().min(10).max(PASSWORD_MAX_LENGTH),
});
export type AcceptInvitation = z.infer<typeof acceptInvitationSchema>;

export const changeOwnPasswordSchema = z.strictObject({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: z.string().min(10).max(PASSWORD_MAX_LENGTH),
});

/**
 * Ré-authentification avant une action critique (ADR-047) : mot de passe, et code TOTP
 * lorsque la double authentification est activée. Commun aux deux espaces.
 */
export const REAUTH_WINDOW_MINUTES = 5;
export const reauthenticateSchema = z.strictObject({
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  code: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});
export type Reauthenticate = z.infer<typeof reauthenticateSchema>;

/** Enrôlement MFA depuis « Mon compte » (utilisateur déjà connecté) */
export const selfMfaActivateSchema = z.strictObject({ code: z.string().regex(/^\d{6}$/) });
export const recoveryCodesSchema = z.object({ recoveryCodes: z.array(z.string()) });

export const sessionSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
});
export type UserSession = z.infer<typeof sessionSchema>;

// ---------------------------------------------------------------------------
// Administration : utilisateurs, rôles, attributions, politique
// ---------------------------------------------------------------------------
export const USER_STATUSES = ['INVITED', 'ACTIVE', 'LOCKED', 'DISABLED'] as const;

export const userListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(PAGINATION_MAX_LIMIT).default(PAGINATION_DEFAULT_LIMIT),
  cursor: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  status: z.enum(USER_STATUSES).optional(),
});

const roleRef = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
});

export const userSummarySchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  status: z.enum(USER_STATUSES),
  mfaEnabled: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  roles: z.array(roleRef),
});
export type UserSummary = z.infer<typeof userSummarySchema>;

export const assignmentSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  role: roleRef.extend({ isPrivileged: z.boolean() }),
  validFrom: z.iso.date(),
  validTo: z.iso.date().nullable(),
  /** PENDING_APPROVAL : workflow de double validation en cours ; aucun droit accordé */
  status: z.enum(['ACTIVE', 'PENDING_APPROVAL', 'REJECTED']),
  /** EMPLOYEE_LINK : libre-service attribué automatiquement à la liaison du dossier (ADR-060) */
  origin: z.enum(['MANUAL', 'EMPLOYEE_LINK']),
  workflowInstanceId: z.uuid().nullable(),
  active: z.boolean(),
  scopes: z.array(
    z.object({
      type: z.enum(SCOPE_TYPES),
      refId: z.string().nullable(),
      refCode: z.string().nullable(),
      enforced: z.boolean(),
    }),
  ),
});
export type Assignment = z.infer<typeof assignmentSchema>;

export const userDetailSchema = userSummarySchema.extend({
  /** Champs personnalisés (null si le module « builder » n'est pas activé) */
  attributes: entityAttributesSchema.nullable(),
  locale: z.string().nullable(),
  lockedUntil: z.iso.datetime().nullable(),
  /** Mot de passe provisoire en attente de changement (et sa fin de validité) */
  mustChangePassword: z.boolean(),
  temporaryPasswordExpiresAt: z.iso.datetime().nullable(),
  assignments: z.array(assignmentSchema),
  invitation: z.object({
    state: z.enum(['PENDING', 'EXPIRED', 'ACCEPTED', 'REVOKED', 'NONE']),
    expiresAt: z.iso.datetime().nullable(),
  }),
});
export type UserDetail = z.infer<typeof userDetailSchema>;

export const inviteUserSchema = z.strictObject({
  email,
  displayName: z.string().trim().min(1).max(120),
  locale: z.enum(SUPPORTED_LOCALES).optional(),
});
export type InviteUser = z.infer<typeof inviteUserSchema>;

export const updateUserSchema = z
  .strictObject({
    displayName: z.string().trim().min(1).max(120).optional(),
    locale: z.enum(SUPPORTED_LOCALES).nullable().optional(),
    /** Valeurs des champs personnalisés : validées côté serveur selon les définitions actives */
    customAttributes: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

const permissionCode = z
  .string()
  .refine((v) => (PERMISSION_CODES as string[]).includes(v), 'Permission inconnue');

export const roleSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  description: z.string().nullable(),
  isSystem: z.boolean(),
  isPrivileged: z.boolean(),
  permissions: z.array(z.string()),
  assignmentCount: z.number().int(),
});
export type Role = z.infer<typeof roleSchema>;

export const createRoleSchema = z.strictObject({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{1,49}$/, 'Majuscules, chiffres et _ (2 à 50 caractères)'),
  labels: labelsSchema,
  description: z.string().trim().max(500).optional(),
  isPrivileged: z.boolean().default(false),
  permissions: z.array(permissionCode).max(200),
});
export type CreateRole = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = z
  .strictObject({
    labels: labelsSchema.optional(),
    description: z.string().trim().max(500).nullable().optional(),
    isPrivileged: z.boolean().optional(),
    permissions: z.array(permissionCode).max(200).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

export const createAssignmentSchema = z
  .strictObject({
    roleId: z.uuid(),
    validFrom: z.iso.date(),
    validTo: z.iso.date().nullable().default(null),
    scopes: z.array(scopeInputSchema).min(1).max(20),
  })
  .refine((v) => !v.validTo || v.validTo > v.validFrom, {
    message: 'La fin doit suivre le début',
    path: ['validTo'],
  });
export type CreateAssignment = z.infer<typeof createAssignmentSchema>;

/** Bornes identiques aux contraintes CHECK de la base (migration 0002) */
export const securityPolicySchema = z.object({
  passwordMinLength: z.number().int().min(10).max(128),
  passwordHistoryCount: z.number().int().min(0).max(24),
  requireMfaForPrivileged: z.boolean(),
  requireMfaForAll: z.boolean(),
  lockoutThreshold: z.number().int().min(3).max(20),
  lockoutDurationMinutes: z.number().int().min(1).max(1440),
  sessionIdleTimeoutMinutes: z.number().int().min(5).max(720),
  refreshTokenTtlHours: z.number().int().min(1).max(168),
});
export type SecurityPolicy = z.infer<typeof securityPolicySchema>;

export const updateSecurityPolicySchema = securityPolicySchema
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

export const tenantAuditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(PAGINATION_MAX_LIMIT).default(PAGINATION_DEFAULT_LIMIT),
  cursor: z.uuid().optional(),
  action: z
    .string()
    .regex(/^[a-z_.]+$/)
    .max(100)
    .optional(),
  outcome: z.enum(['SUCCESS', 'DENIED', 'FAILURE']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

export const tenantAuditEntrySchema = z.object({
  id: z.uuid(),
  occurredAt: z.iso.datetime(),
  actorType: z.enum(['USER', 'SYSTEM', 'API_CLIENT', 'SUPPORT']),
  actorEmail: z.string().nullable(),
  action: z.string(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  outcome: z.enum(['SUCCESS', 'DENIED', 'FAILURE']),
  ip: z.string().nullable(),
  afterData: z.unknown().nullable(),
  beforeData: z.unknown().nullable(),
});
export type TenantAuditEntry = z.infer<typeof tenantAuditEntrySchema>;

/** Résultat de la vérification d'intégrité du journal d'audit (ADR-046) */
export const auditIntegrityIssueSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ROW_TAMPERED'), rowId: z.string() }),
  z.object({
    type: z.literal('BLOCK_MISMATCH'),
    seq: z.number().int(),
    expectedRows: z.number().int(),
    actualRows: z.number().int(),
  }),
  z.object({ type: z.literal('SEAL_INVALID'), seq: z.number().int() }),
  z.object({ type: z.literal('CHAIN_BROKEN'), seq: z.number().int() }),
]);
export const auditIntegritySchema = z.object({
  status: z.enum(['VERIFIED', 'BROKEN']),
  verifiedAt: z.iso.datetime(),
  seals: z.number().int(),
  sealedRows: z.number().int(),
  sealedThrough: z.iso.datetime().nullable(),
  pendingRows: z.number().int(),
  legacyRows: z.number().int(),
  issues: z.array(auditIntegrityIssueSchema),
});
export type AuditIntegrity = z.infer<typeof auditIntegritySchema>;

/** Pays actifs du référentiel (périmètres COUNTRY) */
export const countryRefSchema = z.object({
  code: z.string(),
  labels: z.record(z.string(), z.string()),
});
export type CountryRef = z.infer<typeof countryRefSchema>;

export const companySummarySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  legalName: z.string(),
  countryCode: z.string(),
  currencyCode: z.string(),
});
export type CompanySummary = z.infer<typeof companySummarySchema>;
