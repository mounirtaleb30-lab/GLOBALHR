import { z } from 'zod';
import { SUPPORTED_LOCALES } from '../i18n.js';
import { PAGINATION_DEFAULT_LIMIT, PAGINATION_MAX_LIMIT } from '../pagination.js';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------
const isoDate = z.iso.date();
const countryCode = z.string().regex(/^[A-Z]{2}$/, 'Code pays ISO 3166-1 alpha-2');
const currencyCode = z.string().regex(/^[A-Z]{3}$/, 'Code devise ISO 4217');
const timezone = z.string().regex(/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$|^UTC$/, 'Fuseau IANA');
const trimmed = (max: number) => z.string().trim().min(1).max(max);
export const tenantSlugSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{1,62}$/, 'Minuscules, chiffres et tirets (2 à 63 caractères)');

export const CLIENT_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export const TENANT_STATUSES = ['PROVISIONING', 'ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
export const TENANT_ENVIRONMENTS = ['PRODUCTION', 'SANDBOX', 'UAT'] as const;
export const LICENSE_STATUSES = ['ACTIVE', 'EXPIRED', 'REVOKED'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

/** Liste paginée par curseur (identifiants UUID v7 : ordre chronologique) */
export const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(PAGINATION_MAX_LIMIT).default(PAGINATION_DEFAULT_LIMIT),
  cursor: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
});

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------
export const createClientSchema = z.strictObject({
  name: trimmed(120),
  legalName: trimmed(200),
  countryCode,
  billingEmail: z.email().max(254).optional(),
});
export type CreateClient = z.infer<typeof createClientSchema>;

export const updateClientSchema = z.strictObject({
  name: trimmed(120).optional(),
  legalName: trimmed(200).optional(),
  countryCode: countryCode.optional(),
  billingEmail: z.email().max(254).nullable().optional(),
  status: z.enum(CLIENT_STATUSES).optional(),
});

export const clientListQuerySchema = listQuerySchema.extend({
  status: z.enum(CLIENT_STATUSES).optional(),
});

export const clientSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  legalName: z.string(),
  countryCode: z.string(),
  billingEmail: z.string().nullable(),
  status: z.enum(CLIENT_STATUSES),
  tenantCount: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type Client = z.infer<typeof clientSchema>;

// ---------------------------------------------------------------------------
// Licences
// ---------------------------------------------------------------------------
const licenseFields = {
  plan: trimmed(50),
  startsOn: isoDate,
  endsOn: isoDate.nullable(),
  maxEmployees: z.number().int().min(1).max(1_000_000),
  maxUsers: z.number().int().min(1).max(1_000_000),
};
export const createLicenseSchema = z
  .strictObject(licenseFields)
  .refine((l) => !l.endsOn || l.endsOn > l.startsOn, {
    message: 'La fin doit suivre le début',
    path: ['endsOn'],
  });
export type CreateLicense = z.infer<typeof createLicenseSchema>;

export const updateLicenseSchema = z
  .strictObject({
    plan: licenseFields.plan.optional(),
    endsOn: licenseFields.endsOn.optional(),
    maxEmployees: licenseFields.maxEmployees.optional(),
    maxUsers: licenseFields.maxUsers.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

export const licenseSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  plan: z.string(),
  startsOn: isoDate,
  endsOn: isoDate.nullable(),
  maxEmployees: z.number().int(),
  maxUsers: z.number().int(),
  status: z.enum(LICENSE_STATUSES),
  /** Licence active couvrant la date du jour */
  isCurrent: z.boolean(),
});
export type License = z.infer<typeof licenseSchema>;

// ---------------------------------------------------------------------------
// Tenants
// ---------------------------------------------------------------------------
export const inviteAdminSchema = z.strictObject({
  email: z
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
  displayName: trimmed(120),
});
export type InviteAdmin = z.infer<typeof inviteAdminSchema>;

export const provisionTenantSchema = z.strictObject({
  clientId: z.uuid(),
  slug: tenantSlugSchema,
  name: trimmed(120),
  environment: z.enum(TENANT_ENVIRONMENTS).default('PRODUCTION'),
  defaultLocale: z.enum(SUPPORTED_LOCALES).optional(),
  defaultTimezone: timezone.optional(),
  defaultCurrency: currencyCode.optional(),
  /** Modules optionnels à activer en plus des modules socle */
  modules: z
    .array(z.string().regex(/^[a-z][a-z-]*$/))
    .max(50)
    .default([]),
  license: createLicenseSchema,
  admin: inviteAdminSchema,
});
export type ProvisionTenant = z.infer<typeof provisionTenantSchema>;

export const updateTenantSchema = z
  .strictObject({
    name: trimmed(120).optional(),
    defaultLocale: z.enum(SUPPORTED_LOCALES).optional(),
    defaultTimezone: timezone.optional(),
    defaultCurrency: currencyCode.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

export const suspendTenantSchema = z.strictObject({ reason: trimmed(500) });

export const tenantListQuerySchema = listQuerySchema.extend({
  status: z.enum(TENANT_STATUSES).optional(),
  clientId: z.uuid().optional(),
});

export const tenantSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  clientName: z.string(),
  slug: z.string(),
  name: z.string(),
  environment: z.enum(TENANT_ENVIRONMENTS),
  status: z.enum(TENANT_STATUSES),
  defaultLocale: z.string(),
  defaultTimezone: z.string(),
  defaultCurrency: z.string(),
  suspensionReason: z.string().nullable(),
  activatedAt: z.iso.datetime().nullable(),
  suspendedAt: z.iso.datetime().nullable(),
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type Tenant = z.infer<typeof tenantSchema>;

// ---------------------------------------------------------------------------
// Modules
// ---------------------------------------------------------------------------
export const moduleSchema = z.object({
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  dependsOn: z.array(z.string()),
  isCore: z.boolean(),
});
export type PlatformModule = z.infer<typeof moduleSchema>;

export const tenantModuleSchema = moduleSchema.extend({
  enabled: z.boolean(),
  enabledAt: z.iso.datetime().nullable(),
});
export type TenantModule = z.infer<typeof tenantModuleSchema>;

export const setModuleSchema = z.strictObject({ enabled: z.boolean() });

// ---------------------------------------------------------------------------
// Administrateurs clients
// ---------------------------------------------------------------------------
export const INVITATION_STATES = ['PENDING', 'EXPIRED', 'ACCEPTED', 'REVOKED', 'NONE'] as const;

export const tenantAdminSchema = z.object({
  userId: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  status: z.enum(['INVITED', 'ACTIVE', 'LOCKED', 'DISABLED']),
  invitation: z.object({
    state: z.enum(INVITATION_STATES),
    expiresAt: z.iso.datetime().nullable(),
  }),
  createdAt: z.iso.datetime(),
});
export type TenantAdmin = z.infer<typeof tenantAdminSchema>;

/**
 * Lien d'invitation ou de réinitialisation (seul son hash est conservé, ADR-034) :
 * - `EMAIL` : envoyé par e-mail au titulaire du compte (contenu chiffré, effacé après envoi),
 *   jamais renvoyé à l'administrateur (ADR-066) ;
 * - `MANUAL` : aucun envoi d'e-mail configuré — lien renvoyé UNE FOIS, à transmettre.
 */
export const invitationIssuedSchema = z.object({
  userId: z.uuid(),
  email: z.string(),
  delivery: z.enum(['EMAIL', 'MANUAL']),
  invitationUrl: z.string().nullable(),
  expiresAt: z.iso.datetime(),
});
export type InvitationIssued = z.infer<typeof invitationIssuedSchema>;

export const provisionResultSchema = z.object({
  tenant: tenantSchema,
  invitation: invitationIssuedSchema,
});
export type ProvisionResult = z.infer<typeof provisionResultSchema>;

// ---------------------------------------------------------------------------
// Journal d'administration & tableau de bord
// ---------------------------------------------------------------------------
export const AUDIT_OUTCOMES = ['SUCCESS', 'DENIED', 'FAILURE'] as const;

export const auditQuerySchema = listQuerySchema.omit({ q: true }).extend({
  action: z
    .string()
    .regex(/^[a-z_.]+$/)
    .max(100)
    .optional(),
  outcome: z.enum(AUDIT_OUTCOMES).optional(),
  tenantId: z.uuid().optional(),
  entityId: z.string().max(100).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export const auditEntrySchema = z.object({
  id: z.uuid(),
  occurredAt: z.iso.datetime(),
  actorEmail: z.string().nullable(),
  ip: z.string().nullable(),
  action: z.string(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  tenantId: z.string().nullable(),
  outcome: z.enum(AUDIT_OUTCOMES),
  beforeData: z.unknown().nullable(),
  afterData: z.unknown().nullable(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const dashboardSchema = z.object({
  clients: z.object({ total: z.number().int(), active: z.number().int() }),
  tenants: z.record(z.enum(TENANT_STATUSES), z.number().int()),
  expiringLicenses: z.array(
    z.object({
      licenseId: z.uuid(),
      tenantId: z.uuid(),
      tenantName: z.string(),
      plan: z.string(),
      endsOn: isoDate,
    }),
  ),
  recentActivity: z.array(auditEntrySchema),
  failedLoginsLast24h: z.number().int(),
});
export type Dashboard = z.infer<typeof dashboardSchema>;

export const referenceDataSchema = z.object({
  countries: z.array(
    z.object({
      code: z.string(),
      labels: z.record(z.string(), z.string()),
      defaultCurrency: z.string(),
      defaultTimezone: z.string(),
    }),
  ),
  currencies: z.array(z.object({ code: z.string(), labels: z.record(z.string(), z.string()) })),
  languages: z.array(
    z.object({
      code: z.string(),
      labels: z.record(z.string(), z.string()),
      direction: z.enum(['LTR', 'RTL']),
    }),
  ),
});
export type ReferenceData = z.infer<typeof referenceDataSchema>;

export const pageOfItems = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    page: z.object({ limit: z.number(), nextCursor: z.string().nullable() }),
  });
