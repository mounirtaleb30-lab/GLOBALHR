import { z } from 'zod';
import { labelsSchema } from '../i18n.js';

// ---------------------------------------------------------------------------
// Organisation (T5-01 / T5-02, ADR-052) : sociétés, établissements, centres de coûts,
// types d'unités, unités versionnées à date d'effet [valid_from, valid_to).
// ---------------------------------------------------------------------------

const isoDate = z.iso.date();
/** Code métier : lettres, chiffres, tiret et souligné (unique, insensible à la casse) */
const code = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/);
const optionalText = (max: number) => z.string().trim().min(1).max(max).nullable().optional();
const country = z.string().regex(/^[A-Z]{2}$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
/** Fuseau IANA (contrôlé par le serveur avec Intl) */
const timezone = z
  .string()
  .regex(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/)
  .max(64);

/** Règles de structure enfreintes (code de `ORG_STRUCTURE_VIOLATION`) */
export const ORG_RULES = [
  'CYCLE',
  'PARENT_INACTIVE',
  'PARENT_OTHER_COMPANY',
  'PARENT_LOWER_LEVEL',
  'UNIT_INACTIVE',
  'HAS_CHILDREN',
  'PLANNED_CHANGES',
  'BEFORE_CREATION',
  'TYPE_INACTIVE',
  'COST_CENTER_INVALID',
  'COMPANY_INACTIVE',
  'COMPANY_IN_USE',
  'INVALID_TIMEZONE',
  // Affectations des collaborateurs (ADR-053)
  'OUTSIDE_EMPLOYMENT',
  'UNIT_INVALID',
  'ESTABLISHMENT_INVALID',
  'MANAGER_INVALID',
  'MANAGER_CYCLE',
  'JOB_INACTIVE',
  // Contrats, départs, mouvements (ADR-054)
  'CONTRACT_OVERLAP',
  'CONTRACT_END_REQUIRED',
  'CONTRACT_END_FORBIDDEN',
  'CONTRACT_TYPE_INACTIVE',
  'CONTRACT_NOT_RENEWABLE',
  'PROBATION_INVALID',
  'HAS_REPORTS',
  'ALREADY_TERMINATED',
  'TERMINATION_EFFECTIVE',
  'REASON_INACTIVE',
  'MOVEMENT_APPROVAL_REQUIRED',
  // Congés (ADR-057)
  'LEAVE_OVERLAP',
  'INSUFFICIENT_BALANCE',
  'LEAVE_TYPE_INACTIVE',
  'NO_WORKING_DAY',
  'REQUEST_CROSSES_PERIOD',
  'LEAVE_APPROVAL_REQUIRED',
  'LEAVE_NOT_CANCELLABLE',
  'HALF_DAY_INVALID',
  'BALANCE_NOT_TRACKED',
  // Congés, suite (ADR-059)
  'LEAVE_POLICY_INVALID',
  'LEAVE_DOCUMENT_NOT_ALLOWED',
  'LEAVE_CANCELLATION_PENDING',
  'LEAVE_ALREADY_STARTED',
  'CANCELLATION_APPROVAL_REQUIRED',
] as const;
export type OrgRule = (typeof ORG_RULES)[number];

// ---- Sociétés ---------------------------------------------------------------
export const createCompanySchema = z.strictObject({
  code,
  legalName: z.string().trim().min(1).max(200),
  tradeName: optionalText(200),
  countryCode: country,
  currencyCode: currency,
  timezone,
  registrationNumber: optionalText(50),
  taxId: optionalText(50),
  socialSecurityNumber: optionalText(50),
  validFrom: isoDate,
});
export type CreateCompany = z.infer<typeof createCompanySchema>;

export const updateCompanySchema = z
  .strictObject({
    legalName: z.string().trim().min(1).max(200).optional(),
    tradeName: optionalText(200),
    currencyCode: currency.optional(),
    timezone: timezone.optional(),
    registrationNumber: optionalText(50),
    taxId: optionalText(50),
    socialSecurityNumber: optionalText(50),
    /** Fermeture (exclue) ; null : réouverture */
    validTo: isoDate.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

export const companyDetailSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  legalName: z.string(),
  tradeName: z.string().nullable(),
  countryCode: z.string(),
  currencyCode: z.string(),
  timezone: z.string(),
  registrationNumber: z.string().nullable(),
  taxId: z.string().nullable(),
  socialSecurityNumber: z.string().nullable(),
  validFrom: isoDate,
  validTo: isoDate.nullable(),
});
export type CompanyDetail = z.infer<typeof companyDetailSchema>;

// ---- Établissements ---------------------------------------------------------
export const createEstablishmentSchema = z.strictObject({
  companyId: z.uuid(),
  code,
  name: z.string().trim().min(1).max(200),
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  postalCode: optionalText(20),
  city: optionalText(100),
  countryCode: country,
  timezone,
  validFrom: isoDate,
});
export const updateEstablishmentSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(200).optional(),
    addressLine1: optionalText(200),
    addressLine2: optionalText(200),
    postalCode: optionalText(20),
    city: optionalText(100),
    timezone: timezone.optional(),
    validTo: isoDate.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
export const establishmentSchema = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  code: z.string(),
  name: z.string(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  countryCode: z.string(),
  timezone: z.string(),
  validFrom: isoDate,
  validTo: isoDate.nullable(),
});
export type Establishment = z.infer<typeof establishmentSchema>;

// ---- Centres de coûts -------------------------------------------------------
export const createCostCenterSchema = z.strictObject({
  companyId: z.uuid(),
  code,
  labels: labelsSchema,
  validFrom: isoDate,
});
export const updateCostCenterSchema = z
  .strictObject({ labels: labelsSchema.optional(), validTo: isoDate.nullable().optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
export const costCenterSchema = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  validFrom: isoDate,
  validTo: isoDate.nullable(),
});
export type CostCenter = z.infer<typeof costCenterSchema>;

// ---- Types d'unités ---------------------------------------------------------
/** Rang : 1 = plus haut niveau ; une unité ne peut dépendre d'un type de rang supérieur */
export const createUnitTypeSchema = z.strictObject({
  code,
  labels: labelsSchema,
  rank: z.number().int().min(1).max(20),
});
export const updateUnitTypeSchema = z
  .strictObject({
    labels: labelsSchema.optional(),
    rank: z.number().int().min(1).max(20).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
export const unitTypeSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  rank: z.number().int(),
  isActive: z.boolean(),
});
export type UnitType = z.infer<typeof unitTypeSchema>;

// ---- Unités organisationnelles ----------------------------------------------
export const createOrgUnitSchema = z.strictObject({
  companyId: z.uuid(),
  code,
  labels: labelsSchema,
  unitTypeId: z.uuid(),
  parentId: z.uuid().nullable(),
  costCenterId: z.uuid().nullable().optional(),
  validFrom: isoDate,
});
export type CreateOrgUnit = z.infer<typeof createOrgUnitSchema>;

/**
 * Changement daté : s'applique de `effectiveDate` jusqu'au prochain changement déjà planifié.
 * À la date de début d'une version, il la corrige.
 */
export const changeOrgUnitSchema = z
  .strictObject({
    effectiveDate: isoDate,
    labels: labelsSchema.optional(),
    unitTypeId: z.uuid().optional(),
    parentId: z.uuid().nullable().optional(),
    costCenterId: z.uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'Aucune modification' });
export type ChangeOrgUnit = z.infer<typeof changeOrgUnitSchema>;

export const closeOrgUnitSchema = z.strictObject({ effectiveDate: isoDate });

export const orgTreeQuerySchema = z.object({ companyId: z.uuid(), date: isoDate.optional() });

/** Nœud de la structure à une date (CTE récursive) */
export const orgTreeNodeSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  parentId: z.uuid().nullable(),
  depth: z.number().int(),
  labels: z.record(z.string(), z.string()),
  unitType: z.object({
    id: z.uuid(),
    code: z.string(),
    labels: z.record(z.string(), z.string()),
    rank: z.number().int(),
  }),
  costCenterId: z.uuid().nullable(),
  /** Version en vigueur à la date demandée */
  versionFrom: isoDate,
  versionTo: isoDate.nullable(),
});
export type OrgTreeNode = z.infer<typeof orgTreeNodeSchema>;
export const orgTreeSchema = z.object({
  companyId: z.uuid(),
  date: isoDate,
  nodes: z.array(orgTreeNodeSchema),
});
export type OrgTree = z.infer<typeof orgTreeSchema>;

export const orgUnitVersionSchema = z.object({
  id: z.uuid(),
  validFrom: isoDate,
  validTo: isoDate.nullable(),
  labels: z.record(z.string(), z.string()),
  parent: z
    .object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) })
    .nullable(),
  unitType: z.object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) }),
  costCenter: z.object({ id: z.uuid(), code: z.string() }).nullable(),
});
export const orgUnitDetailSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  companyId: z.uuid(),
  /** Situation aujourd'hui */
  status: z.enum(['ACTIVE', 'PLANNED', 'CLOSED']),
  /** Chronologie complète, du plus ancien au plus récent */
  versions: z.array(orgUnitVersionSchema),
});
export type OrgUnitDetail = z.infer<typeof orgUnitDetailSchema>;
