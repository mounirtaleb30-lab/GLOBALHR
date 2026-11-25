import { z } from 'zod';
import { entityAttributesSchema } from '../builder/index.js';

// ---------------------------------------------------------------------------
// Dossier collaborateur (T5-03 / T5-04, ADR-053) : personne ≠ emploi (ADR-006).
// Classes de sensibilité (docs/05 §1.3) : C0/C1 avec `read`, C2 avec `read_sensitive`,
// C3 avec `read_restricted` (chiffré au repos, lecture journalisée). Le SERVEUR retire les
// champs non autorisés : ils sont ABSENTS de la réponse (jamais masqués côté client seul).
// ---------------------------------------------------------------------------

const isoDate = z.iso.date();
const name = z.string().trim().min(1).max(100);
const optionalText = (max: number) => z.string().trim().min(1).max(max).nullable().optional();

export const GENDERS = ['FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED'] as const;
export const MARITAL_STATUSES = [
  'SINGLE',
  'MARRIED',
  'PARTNERSHIP',
  'DIVORCED',
  'WIDOWED',
  'UNDISCLOSED',
] as const;
export const IDENTITY_DOCUMENT_TYPES = [
  'NATIONAL_ID',
  'PASSPORT',
  'RESIDENCE_PERMIT',
  'SOCIAL_SECURITY',
] as const;
export type IdentityDocumentType = (typeof IDENTITY_DOCUMENT_TYPES)[number];
export const EMPLOYMENT_STATUSES = ['PRE_HIRE', 'ACTIVE', 'TERMINATED'] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];

/** Classe de chaque donnée d'identité (C2 : retirée sans `read_sensitive`) */
export const PERSONAL_FIELD_CLASSES = {
  firstName: 'C0',
  lastName: 'C0',
  preferredName: 'C0',
  birthLastName: 'C1',
  nationalityCode: 'C1',
  birthDate: 'C2',
  gender: 'C2',
  maritalStatus: 'C2',
  personalEmail: 'C2',
  personalPhone: 'C2',
} as const;
export type PersonalField = keyof typeof PERSONAL_FIELD_CLASSES;
export const SENSITIVE_PERSONAL_FIELDS = (
  Object.keys(PERSONAL_FIELD_CLASSES) as PersonalField[]
).filter((k) => PERSONAL_FIELD_CLASSES[k] === 'C2');

const personalFields = {
  firstName: name,
  lastName: name,
  preferredName: optionalText(100),
  birthLastName: optionalText(100),
  nationalityCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional(),
  birthDate: isoDate.nullable().optional(),
  gender: z.enum(GENDERS).nullable().optional(),
  maritalStatus: z.enum(MARITAL_STATUSES).nullable().optional(),
  personalEmail: z.email().max(254).nullable().optional(),
  personalPhone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ().-]{6,30}$/)
    .nullable()
    .optional(),
};

/** Situation d'affectation (organisation à date) */
const assignmentFields = {
  orgUnitId: z.uuid().nullable().optional(),
  establishmentId: z.uuid().nullable().optional(),
  managerEmploymentId: z.uuid().nullable().optional(),
  costCenterId: z.uuid().nullable().optional(),
  jobId: z.uuid().nullable().optional(),
  /** Temps de travail (1 = temps plein) */
  fte: z.number().gt(0).max(1).optional(),
};

/** Embauche : personne + emploi dans une société + première affectation, en une transaction */
export const hireEmployeeSchema = z.strictObject({
  ...personalFields,
  companyId: z.uuid(),
  hireDate: isoDate,
  /**
   * Matricule repris d'un système existant (import) ; sinon attribué par la séquence de la
   * société. Un matricule repris au format de la société fait avancer la séquence au-delà.
   */
  employeeNumber: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/)
    .optional(),
  /** Ancienneté reprise (par défaut : date d'entrée) */
  seniorityDate: isoDate.optional(),
  assignment: z.strictObject(assignmentFields).optional(),
  /** Premier contrat (commence à la date d'entrée) */
  contract: z
    .strictObject({
      contractTypeId: z.uuid(),
      endDate: isoDate.nullable().optional(),
      probationEndDate: isoDate.nullable().optional(),
    })
    .optional(),
  /** Valeurs des champs personnalisés du dossier collaborateur */
  customAttributes: z.record(z.string(), z.unknown()).optional(),
});
export type HireEmployee = z.infer<typeof hireEmployeeSchema>;

/** Changement daté de l'identité (ex. nom d'usage après mariage) */
export const changePersonalInfoSchema = z
  .strictObject({
    effectiveDate: isoDate,
    ...Object.fromEntries(
      Object.entries(personalFields).map(([k, v]) => [k, (v as z.ZodType).optional()]),
    ),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'Aucune modification' });
export type ChangePersonalInfo = { effectiveDate: string } & Partial<
  Record<PersonalField, unknown>
>;

/** Changement daté d'affectation : jusqu'au prochain changement déjà planifié */
export const changeAssignmentSchema = z
  .strictObject({ effectiveDate: isoDate, ...assignmentFields })
  .refine((v) => Object.keys(v).length > 1, { message: 'Aucune modification' });
export type ChangeAssignment = z.infer<typeof changeAssignmentSchema>;

export const updateEmployeeSchema = z
  .strictObject({
    /** Compte utilisateur lié (périmètre « soi-même ») ; null : délier */
    userId: z.uuid().nullable().optional(),
    customAttributes: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

/** Pièce d'identité (numéro C3 : chiffré, index aveugle pour la recherche exacte) */
export const createIdentityDocumentSchema = z.strictObject({
  docType: z.enum(IDENTITY_DOCUMENT_TYPES),
  number: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9 ./-]{4,40}$/),
  issuingCountry: z.string().regex(/^[A-Z]{2}$/),
  expiresOn: isoDate.nullable().optional(),
});
export type CreateIdentityDocument = z.infer<typeof createIdentityDocumentSchema>;

/** Normalisation d'un numéro de pièce (recherche exacte insensible aux séparateurs) */
export const normalizeDocumentNumber = (value: string) =>
  value.toUpperCase().replace(/[^A-Z0-9]/g, '');

export const employeeListQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  companyId: z.uuid().optional(),
  orgUnitId: z.uuid().optional(),
  status: z.enum(EMPLOYMENT_STATUSES).optional(),
  /** Recherche exacte par numéro de pièce (index aveugle ; exige `read_restricted`) */
  documentNumber: z.string().trim().min(4).max(40).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type EmployeeListQuery = z.infer<typeof employeeListQuerySchema>;

const ref = z.object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) });

export const assignmentDtoSchema = z.object({
  id: z.uuid(),
  validFrom: isoDate,
  validTo: isoDate.nullable(),
  orgUnit: ref.nullable(),
  establishment: z.object({ id: z.uuid(), code: z.string(), name: z.string() }).nullable(),
  costCenter: z.object({ id: z.uuid(), code: z.string() }).nullable(),
  job: ref.nullable(),
  manager: z
    .object({ employmentId: z.uuid(), employeeId: z.uuid(), displayName: z.string() })
    .nullable(),
  fte: z.number(),
});
export type AssignmentDto = z.infer<typeof assignmentDtoSchema>;

export const employmentDtoSchema = z.object({
  id: z.uuid(),
  company: z.object({ id: z.uuid(), code: z.string(), legalName: z.string() }),
  employeeNumber: z.string(),
  hireDate: isoDate,
  seniorityDate: isoDate,
  terminationDate: isoDate.nullable(),
  /** Déduit des dates (aucune bascule planifiée à exécuter) */
  status: z.enum(EMPLOYMENT_STATUSES),
  isPrimary: z.boolean(),
  assignments: z.array(assignmentDtoSchema),
  contracts: z.array(z.lazy(() => contractSchema)),
  termination: z.lazy(() => terminationSchema).nullable(),
  movements: z.array(z.lazy(() => movementSchema)),
});
export type EmploymentDto = z.infer<typeof employmentDtoSchema>;

const personalDto = z.object({
  firstName: z.string(),
  lastName: z.string(),
  preferredName: z.string().nullable(),
  birthLastName: z.string().nullable(),
  nationalityCode: z.string().nullable(),
  // C2 : absents sans `read_sensitive`
  birthDate: isoDate.nullable().optional(),
  gender: z.enum(GENDERS).nullable().optional(),
  maritalStatus: z.enum(MARITAL_STATUSES).nullable().optional(),
  personalEmail: z.string().nullable().optional(),
  personalPhone: z.string().nullable().optional(),
});
export type PersonalInfoDto = z.infer<typeof personalDto>;

export const identityDocumentSchema = z.object({
  id: z.uuid(),
  docType: z.enum(IDENTITY_DOCUMENT_TYPES),
  /** Masquage partiel (•••• 4521) ; valeur complète via « afficher » (journalisé) */
  numberMasked: z.string(),
  issuingCountry: z.string(),
  expiresOn: isoDate.nullable(),
});
export type IdentityDocument = z.infer<typeof identityDocumentSchema>;

export const employeeSummarySchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  employment: z
    .object({
      id: z.uuid(),
      companyCode: z.string(),
      employeeNumber: z.string(),
      status: z.enum(EMPLOYMENT_STATUSES),
      hireDate: isoDate,
    })
    .nullable(),
  orgUnit: ref.nullable(),
  job: ref.nullable(),
  manager: z.object({ employeeId: z.uuid(), displayName: z.string() }).nullable(),
});
export type EmployeeSummary = z.infer<typeof employeeSummarySchema>;

export const employeeDetailSchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  /** Niveaux de lecture accordés POUR CE DOSSIER (périmètres compris) */
  access: z.object({
    sensitive: z.boolean(),
    restricted: z.boolean(),
    manage: z.boolean(),
    /** Peut demander un mouvement (jamais sur son propre dossier) */
    requestMovement: z.boolean(),
  }),
  personal: personalDto,
  personalHistory: z.array(personalDto.extend({ validFrom: isoDate, validTo: isoDate.nullable() })),
  employments: z.array(employmentDtoSchema),
  /** Absentes sans `read_restricted` */
  identityDocuments: z.array(identityDocumentSchema).optional(),
  /** Documents lisibles par l'utilisateur (selon leur confidentialité) */
  documents: z.array(z.lazy(() => employeeDocumentSchema)),
  /** Photo : identifiant de version (cache), null si aucune */
  photoId: z.uuid().nullable(),
  user: z.object({ id: z.uuid(), email: z.string(), displayName: z.string() }).nullable(),
  /** Champs personnalisés (null si le module « builder » n'est pas activé) */
  attributes: entityAttributesSchema.nullable(),
});
export type EmployeeDetail = z.infer<typeof employeeDetailSchema>;

/** Collaborateurs d'une unité à une date (organigramme des personnes) */
export const unitMembersSchema = z.array(
  z.object({
    employeeId: z.uuid(),
    employmentId: z.uuid(),
    displayName: z.string(),
    job: ref.nullable(),
    managerEmploymentId: z.uuid().nullable(),
  }),
);
export type UnitMembers = z.infer<typeof unitMembersSchema>;

/** Paramétrage du matricule par société (séquence transactionnelle, T5-04) */
export const employeeNumberSettingsSchema = z.strictObject({
  prefix: z.string().regex(/^[A-Z0-9-]{0,10}$/),
  padding: z.number().int().min(1).max(12),
  nextValue: z.number().int().min(1).max(999_999_999_999),
});
export type EmployeeNumberSettings = z.infer<typeof employeeNumberSettingsSchema>;

/** Rendu d'un matricule : préfixe + numéro complété de zéros */
export const formatEmployeeNumber = (s: { prefix: string; padding: number }, value: number) =>
  `${s.prefix}${String(value).padStart(s.padding, '0')}`;

// ---------------------------------------------------------------------------
// Mouvements (T5-07, ADR-054) : proposition de changement d'affectation DATÉE, soumise au
// workflow « Mouvement de collaborateur » s'il est actif, appliquée à l'approbation
// ---------------------------------------------------------------------------
export const MOVEMENT_KINDS = [
  'TRANSFER',
  'PROMOTION',
  'MANAGER_CHANGE',
  'WORKING_TIME',
  'OTHER',
] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export const MOVEMENT_STATUSES = [
  'PENDING_APPROVAL',
  'APPLIED',
  'REJECTED',
  'CANCELLED',
  'FAILED',
] as const;

export const createMovementSchema = z.strictObject({
  kind: z.enum(MOVEMENT_KINDS),
  effectiveDate: isoDate,
  reason: z.string().trim().max(1000).optional(),
  changes: z
    .strictObject(assignmentFields)
    .refine((v) => Object.keys(v).length > 0, { message: 'Aucun changement' }),
});
export type CreateMovement = z.infer<typeof createMovementSchema>;

export const movementSchema = z.object({
  id: z.uuid(),
  employmentId: z.uuid(),
  employee: z.object({ id: z.uuid(), displayName: z.string() }),
  kind: z.enum(MOVEMENT_KINDS),
  effectiveDate: isoDate,
  reason: z.string().nullable(),
  changes: z.record(z.string(), z.unknown()),
  status: z.enum(MOVEMENT_STATUSES),
  requestedBy: z.string().nullable(),
  requestedById: z.uuid().nullable(),
  workflowInstanceId: z.uuid().nullable(),
  /** Motif d'échec de l'application (situation devenue invalide entre-temps) */
  failureReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  appliedAt: z.iso.datetime().nullable(),
});
export type MovementDto = z.infer<typeof movementSchema>;

// ---------------------------------------------------------------------------
// Contrats (T5-06)
// ---------------------------------------------------------------------------
const code = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/);
const labels = z.object({ fr: z.string().min(1).max(200) }).catchall(z.string().min(1).max(200));

export const createContractTypeSchema = z.strictObject({
  code,
  labels,
  /** À durée déterminée : date de fin obligatoire (CDD, stage, intérim…) */
  isFixedTerm: z.boolean(),
});
export const updateContractTypeSchema = z
  .strictObject({ labels: labels.optional(), isActive: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
export const contractTypeSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  isFixedTerm: z.boolean(),
  isActive: z.boolean(),
});
export type ContractType = z.infer<typeof contractTypeSchema>;

export const createContractSchema = z.strictObject({
  contractTypeId: z.uuid(),
  startDate: isoDate,
  endDate: isoDate.nullable().optional(),
  probationEndDate: isoDate.nullable().optional(),
  reference: z.string().trim().min(1).max(50).optional(),
});
export type CreateContract = z.infer<typeof createContractSchema>;

export const AMENDMENT_KINDS = ['EXTENSION', 'PROBATION_CHANGE', 'OTHER'] as const;
export const amendContractSchema = z
  .strictObject({
    kind: z.enum(AMENDMENT_KINDS),
    effectiveDate: isoDate,
    /** EXTENSION : nouvelle date de fin (exclue) */
    newEndDate: isoDate.optional(),
    /** PROBATION_CHANGE : nouvelle fin de période d'essai (null : sans période d'essai) */
    newProbationEndDate: isoDate.nullable().optional(),
    description: z.string().trim().min(1).max(1000),
  })
  .refine((v) => v.kind !== 'EXTENSION' || v.newEndDate, {
    message: 'Nouvelle date de fin requise',
    path: ['newEndDate'],
  })
  .refine((v) => v.kind !== 'PROBATION_CHANGE' || v.newProbationEndDate !== undefined, {
    message: "Nouvelle fin de période d'essai requise",
    path: ['newProbationEndDate'],
  });
export type AmendContract = z.infer<typeof amendContractSchema>;

/** Renouvellement : nouveau contrat commençant à la fin du précédent */
export const renewContractSchema = z.strictObject({
  contractTypeId: z.uuid().optional(),
  endDate: isoDate.nullable().optional(),
  probationEndDate: isoDate.nullable().optional(),
});

export const CONTRACT_STATUSES = ['UPCOMING', 'ACTIVE', 'ENDED', 'CANCELLED'] as const;
export const contractSchema = z.object({
  id: z.uuid(),
  employmentId: z.uuid(),
  type: contractTypeSchema,
  reference: z.string(),
  startDate: isoDate,
  endDate: isoDate.nullable(),
  probationEndDate: isoDate.nullable(),
  /** Déduit des dates, sauf annulation */
  status: z.enum(CONTRACT_STATUSES),
  renewedFromId: z.uuid().nullable(),
  amendments: z.array(
    z.object({
      id: z.uuid(),
      kind: z.enum([...AMENDMENT_KINDS, 'TERMINATION']),
      effectiveDate: isoDate,
      description: z.string(),
      previousValue: z.string().nullable(),
      newValue: z.string().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
});
export type ContractDto = z.infer<typeof contractSchema>;

/**
 * Échéances à venir : fins de contrat à durée déterminée, fins de période d'essai,
 * expirations de documents (seulement ceux que l'utilisateur peut lire)
 */
export const deadlinesQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(60),
});
export const deadlineSchema = z.object({
  kind: z.enum(['CONTRACT_END', 'PROBATION_END', 'DOCUMENT_EXPIRY']),
  date: isoDate,
  employee: z.object({ id: z.uuid(), displayName: z.string() }),
  /** Contrat ou document concerné */
  refId: z.uuid(),
  /** Type de contrat ou de document */
  labels: z.record(z.string(), z.string()),
  /** Société de l'emploi (null pour un document, rattaché à la personne) */
  companyCode: z.string().nullable(),
});
export type Deadline = z.infer<typeof deadlineSchema>;

// ---------------------------------------------------------------------------
// Départs (T5-08)
// ---------------------------------------------------------------------------
export const createTerminationReasonSchema = z.strictObject({
  code,
  labels,
  /** Motif propre à un pays (null : tous pays) */
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional(),
});
export const updateTerminationReasonSchema = z
  .strictObject({ labels: labels.optional(), isActive: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
export const terminationReasonSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  countryCode: z.string().nullable(),
  isActive: z.boolean(),
});
export type TerminationReason = z.infer<typeof terminationReasonSchema>;

/** Tâches de départ (l'accès au système est retiré automatiquement à la date de sortie) */
export const OFFBOARDING_TASKS = [
  'RETURN_EQUIPMENT',
  'FINAL_SETTLEMENT',
  'EXIT_INTERVIEW',
  'HANDOVER',
] as const;

export const createTerminationSchema = z
  .strictObject({
    reasonId: z.uuid(),
    noticeDate: isoDate.nullable().optional(),
    /** Dernier jour travaillé ; la sortie prend effet le lendemain */
    lastWorkingDay: isoDate,
    rehireEligible: z.boolean().default(true),
    comment: z.string().trim().max(1000).optional(),
  })
  .refine((v) => !v.noticeDate || v.noticeDate <= v.lastWorkingDay, {
    message: 'La notification précède le dernier jour',
    path: ['noticeDate'],
  });
export type CreateTermination = z.infer<typeof createTerminationSchema>;

export const terminationSchema = z.object({
  id: z.uuid(),
  reason: terminationReasonSchema,
  noticeDate: isoDate.nullable(),
  lastWorkingDay: isoDate,
  /** Premier jour hors effectif (lendemain du dernier jour travaillé) */
  terminationDate: isoDate,
  rehireEligible: z.boolean(),
  comment: z.string().nullable(),
  status: z.enum(['PLANNED', 'COMPLETED', 'CANCELLED']),
  /** Compte utilisateur désactivé le… (automatique à la date de sortie) */
  accessDisabledAt: z.iso.datetime().nullable(),
  tasks: z.array(
    z.object({
      code: z.enum(OFFBOARDING_TASKS),
      doneAt: z.iso.datetime().nullable(),
      doneBy: z.string().nullable(),
    }),
  ),
});
export type TerminationDto = z.infer<typeof terminationSchema>;

// ---------------------------------------------------------------------------
// Documents RH (GED, T5-09, ADR-055)
// ---------------------------------------------------------------------------
/** Types RÉELS acceptés (signature du contenu) ; une photo est toujours ré-encodée en JPEG */
export const DOCUMENT_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const PHOTO_MIME_TYPES = ['image/jpeg', 'image/png'] as const;
export const DOCUMENT_CONFIDENTIALITIES = ['C1', 'C2', 'C3'] as const;
export type DocumentConfidentiality = (typeof DOCUMENT_CONFIDENTIALITIES)[number];

export const createDocumentTypeSchema = z.strictObject({
  code,
  labels,
  defaultConfidentiality: z.enum(DOCUMENT_CONFIDENTIALITIES),
  /** Date d'expiration obligatoire (titre de séjour, visite médicale…) */
  requiresExpiry: z.boolean().default(false),
});
export const updateDocumentTypeSchema = z
  .strictObject({
    labels: labels.optional(),
    defaultConfidentiality: z.enum(DOCUMENT_CONFIDENTIALITIES).optional(),
    requiresExpiry: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
export const documentTypeSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  defaultConfidentiality: z.enum(DOCUMENT_CONFIDENTIALITIES),
  requiresExpiry: z.boolean(),
  isActive: z.boolean(),
});
export type DocumentType = z.infer<typeof documentTypeSchema>;

/**
 * Dépôt d'un document : le contenu est le CORPS de la requête (binaire), les métadonnées
 * sont en paramètres ; le nom du fichier est dans l'en-tête `X-File-Name` (encodé URI).
 */
export const uploadDocumentQuerySchema = z.strictObject({
  documentTypeId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  /** Par défaut : confidentialité du type */
  confidentiality: z.enum(DOCUMENT_CONFIDENTIALITIES).optional(),
  expiresOn: isoDate.optional(),
});
export type UploadDocumentQuery = z.infer<typeof uploadDocumentQuerySchema>;
export const FILE_NAME_HEADER = 'x-file-name';

export const employeeDocumentSchema = z.object({
  id: z.uuid(),
  type: z.object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) }),
  title: z.string(),
  confidentiality: z.enum(DOCUMENT_CONFIDENTIALITIES),
  expiresOn: isoDate.nullable(),
  file: z.object({
    name: z.string(),
    mimeType: z.enum(DOCUMENT_MIME_TYPES),
    size: z.number().int(),
    /** CLEAN : analysé par l'antivirus ; NOT_SCANNED : antivirus désactivé (hors production) */
    scanStatus: z.enum(['CLEAN', 'NOT_SCANNED']),
  }),
  createdAt: z.iso.datetime(),
  createdBy: z.string().nullable(),
});
export type EmployeeDocumentDto = z.infer<typeof employeeDocumentSchema>;

// ---- Intitulés de poste (catalogue de l'organisation) -------------------------
export const createJobSchema = z.strictObject({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/),
  labels: z.object({ fr: z.string().min(1).max(200) }).catchall(z.string().min(1).max(200)),
});
export const updateJobSchema = z
  .strictObject({
    labels: z
      .object({ fr: z.string().min(1).max(200) })
      .catchall(z.string().min(1).max(200))
      .optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
export const jobSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  isActive: z.boolean(),
});
export type Job = z.infer<typeof jobSchema>;

export * from './attestations.js';
