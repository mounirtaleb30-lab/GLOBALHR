import { z } from 'zod';

/**
 * Attestations et documents RH (6.21, ADR-076) : modèles PARAMÉTRABLES (texte avec variables),
 * imprimables en PDF, délivrés par les RH ou demandés par le collaborateur ; registre des
 * documents délivrés (référence, empreinte, code de vérification).
 *
 * Variables : catalogue FERMÉ, chacune classée par sensibilité. Un modèle qui cite une donnée
 * C3 (salaire, compte bancaire, revenus annuels, pièce d'identité) n'est délivré que par une
 * personne ayant la lecture restreinte du dossier, ou par le collaborateur pour lui-même.
 */
export const ATTESTATION_CATEGORIES = [
  'WORK',
  'SALARY',
  'DOMICILIATION',
  'EMPLOYMENT_END',
  'ANNUAL_INCOME',
  'OTHER',
] as const;
export type AttestationCategory = (typeof ATTESTATION_CATEGORIES)[number];
/** Langues des documents PDF (polices standard : français, anglais) */
export const ATTESTATION_LANGUAGES = ['fr', 'en'] as const;
export type AttestationLanguage = (typeof ATTESTATION_LANGUAGES)[number];
export const ATTESTATION_REQUEST_STATUSES = ['PENDING', 'ISSUED', 'REJECTED', 'CANCELLED'] as const;
export type AttestationRequestStatus = (typeof ATTESTATION_REQUEST_STATUSES)[number];
export const ATTESTATION_RULES = [
  'UNKNOWN_VARIABLE',
  'TEMPLATE_INACTIVE',
  'NOT_SELF_SERVICE',
  'YEAR_REQUIRED',
  'REQUEST_NOT_PENDING',
  'NO_EMPLOYEE_RECORD',
  'MISSING_DATA',
] as const;
export type AttestationRule = (typeof ATTESTATION_RULES)[number];

export const HR_ATTESTATION_VARIABLES = {
  'employee.fullName': 'C1',
  'employee.firstName': 'C1',
  'employee.lastName': 'C1',
  'employee.civility': 'C1',
  'employee.number': 'C1',
  'employee.birthDate': 'C2',
  'employee.nationalId': 'C3',
  'employment.hireDate': 'C1',
  'employment.terminationDate': 'C1',
  'employment.seniority': 'C1',
  'job.title': 'C1',
  'unit.name': 'C1',
  'company.name': 'C1',
  'company.registration': 'C1',
  'company.taxId': 'C1',
  'company.socialSecurity': 'C1',
  'establishment.address': 'C1',
  'establishment.city': 'C1',
  'salary.base': 'C3',
  'salary.currency': 'C1',
  'bank.account': 'C3',
  'bank.name': 'C2',
  year: 'C1',
  'year.grossTaxable': 'C3',
  'year.netTaxable': 'C3',
  'year.tax': 'C3',
  'year.netPay': 'C3',
  today: 'C1',
  'document.reference': 'C1',
  'signatory.name': 'C1',
  'signatory.title': 'C1',
} as const;
export type HrAttestationVariable = keyof typeof HR_ATTESTATION_VARIABLES;
export const HR_ATTESTATION_VARIABLE_CODES = Object.keys(
  HR_ATTESTATION_VARIABLES,
) as HrAttestationVariable[];
const SENSITIVITY_RANK = { C1: 1, C2: 2, C3: 3 } as const;

const TOKEN = /\{\{\s*([#/]?)([a-zA-Z][a-zA-Z.]*)\s*\}\}/g;
/** Variables citées par un texte (`{{variable}}`, `{{#variable}}…{{/variable}}`) */
export function attestationVariables(text: string): string[] {
  return [...new Set([...text.matchAll(TOKEN)].map((m) => m[2]!))];
}
export function unknownAttestationVariables(text: string): string[] {
  return attestationVariables(text).filter((v) => !(v in HR_ATTESTATION_VARIABLES));
}
/** Sensibilité la plus haute des variables citées */
export function attestationSensitivity(texts: readonly string[]): 'C1' | 'C2' | 'C3' {
  let rank = 1;
  for (const text of texts)
    for (const v of attestationVariables(text)) {
      const s = HR_ATTESTATION_VARIABLES[v as HrAttestationVariable];
      if (s) rank = Math.max(rank, SENSITIVITY_RANK[s]);
    }
  return rank === 3 ? 'C3' : rank === 2 ? 'C2' : 'C1';
}
/**
 * Rendu : `{{variable}}` remplacée par sa valeur (absente : « — ») ; `{{#variable}}…{{/variable}}`
 * affiché seulement si la variable a une valeur.
 */
export function renderAttestationText(
  text: string,
  values: Readonly<Record<string, string | null | undefined>>,
): string {
  const sections = /\{\{\s*#([a-zA-Z][a-zA-Z.]*)\s*\}\}([\s\S]*?)\{\{\s*\/\1\s*\}\}/g;
  const withSections = text.replace(sections, (_, name: string, inner: string) =>
    values[name] ? inner : '',
  );
  return withSections.replace(/\{\{\s*([a-zA-Z][a-zA-Z.]*)\s*\}\}/g, (_, name: string) => {
    const v = values[name];
    return v === null || v === undefined || v === '' ? '—' : v;
  });
}

// ---------------------------------------------------------------------------
// Schémas
// ---------------------------------------------------------------------------
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{1,39}$/, { message: 'Code : MAJUSCULES, chiffres, _ (2 à 40)' });
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const body = z.strictObject({
  title: z.string().trim().min(2).max(150),
  body: z.string().trim().min(10).max(8000),
});
const bodies = z.strictObject({ fr: body, en: body.optional() }).superRefine((b, ctx) => {
  for (const lang of ATTESTATION_LANGUAGES) {
    const text = b[lang];
    if (!text) continue;
    const unknown = unknownAttestationVariables(`${text.title}\n${text.body}`);
    if (unknown.length)
      ctx.addIssue({
        code: 'custom',
        path: [lang, 'body'],
        message: `Variables inconnues : ${unknown.join(', ')}`,
      });
  }
});
const labels = z.object({ fr: z.string().trim().min(1).max(120) }).catchall(z.string().max(120));

export const attestationTemplateInputSchema = z.strictObject({
  code,
  labels,
  category: z.enum(ATTESTATION_CATEGORIES),
  bodies,
  /** Le collaborateur l'obtient lui-même, sans validation */
  selfService: z.boolean().default(false),
  /** Document annuel (année à choisir) */
  needsYear: z.boolean().default(false),
  signatoryName: optionalText(120),
  signatoryTitle: optionalText(120),
  isActive: z.boolean().default(true),
});
/** Modification partielle : AUCUNE valeur par défaut (un champ absent ne change pas) */
const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();
export const updateAttestationTemplateSchema = z.strictObject({
  labels: labels.optional(),
  category: z.enum(ATTESTATION_CATEGORIES).optional(),
  bodies: bodies.optional(),
  selfService: z.boolean().optional(),
  needsYear: z.boolean().optional(),
  signatoryName: nullableText(120),
  signatoryTitle: nullableText(120),
  isActive: z.boolean().optional(),
});
export const attestationTemplateSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  category: z.enum(ATTESTATION_CATEGORIES),
  bodies: z.object({
    fr: z.object({ title: z.string(), body: z.string() }),
    en: z.object({ title: z.string(), body: z.string() }).optional(),
  }),
  selfService: z.boolean(),
  needsYear: z.boolean(),
  signatoryName: z.string().nullable(),
  signatoryTitle: z.string().nullable(),
  isActive: z.boolean(),
  version: z.int(),
  sensitivity: z.enum(['C1', 'C2', 'C3']),
  languages: z.array(z.enum(ATTESTATION_LANGUAGES)),
});
export type AttestationTemplate = z.infer<typeof attestationTemplateSchema>;

export const issueAttestationSchema = z.strictObject({
  employmentId: z.uuid(),
  templateId: z.uuid(),
  language: z.enum(ATTESTATION_LANGUAGES).default('fr'),
  year: z.int().min(2000).max(2100).optional(),
});
export const requestAttestationSchema = z.strictObject({
  templateId: z.uuid(),
  language: z.enum(ATTESTATION_LANGUAGES).default('fr'),
  year: z.int().min(2000).max(2100).optional(),
  comment: optionalText(500),
});
export const decideAttestationRequestSchema = z
  .strictObject({ decision: z.enum(['ISSUE', 'REJECT']), comment: optionalText(500) })
  .superRefine((v, ctx) => {
    if (v.decision === 'REJECT' && !v.comment)
      ctx.addIssue({ code: 'custom', path: ['comment'], message: 'Motif du refus requis' });
  });

const person = z.object({
  employeeId: z.uuid(),
  employmentId: z.uuid(),
  displayName: z.string(),
  employeeNumber: z.string(),
});
export const issuedAttestationSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  verificationCode: z.string(),
  template: z.object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) }),
  person,
  language: z.enum(ATTESTATION_LANGUAGES),
  year: z.int().nullable(),
  issuedAt: z.iso.datetime(),
  issuedBy: z.string(),
  selfService: z.boolean(),
});
export type IssuedAttestation = z.infer<typeof issuedAttestationSchema>;
export const attestationRequestSchema = z.object({
  id: z.uuid(),
  template: z.object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) }),
  person,
  language: z.enum(ATTESTATION_LANGUAGES),
  year: z.int().nullable(),
  comment: z.string().nullable(),
  status: z.enum(ATTESTATION_REQUEST_STATUSES),
  requestedAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  decidedBy: z.string().nullable(),
  decisionComment: z.string().nullable(),
  documentId: z.uuid().nullable(),
  canDecide: z.boolean(),
  canCancel: z.boolean(),
});
export type AttestationRequest = z.infer<typeof attestationRequestSchema>;
export const attestationVerificationSchema = z.object({
  valid: z.boolean(),
  reference: z.string().nullable(),
  issuedAt: z.iso.datetime().nullable(),
  company: z.string().nullable(),
  template: z.string().nullable(),
});
export type AttestationVerification = z.infer<typeof attestationVerificationSchema>;

// ---------------------------------------------------------------------------
// Modèles standard (point de départ, modifiables)
// ---------------------------------------------------------------------------
type Std = z.input<typeof attestationTemplateInputSchema>;
const intro =
  'Nous soussignés, {{company.name}}{{#company.registration}} (RC {{company.registration}}){{/company.registration}}, ';
const introEn =
  'We, the undersigned, {{company.name}}{{#company.registration}} (registration {{company.registration}}){{/company.registration}}, ';
const close =
  '\n\nLa présente attestation est délivrée à l’intéressé(e), à sa demande, pour servir et valoir ce que de droit.';
const closeEn =
  '\n\nThis certificate is issued at the request of the person concerned, for all legal purposes.';
export const STANDARD_ATTESTATIONS: readonly Std[] = [
  {
    code: 'WORK_CERTIFICATE',
    labels: { fr: 'Attestation de travail', en: 'Employment certificate' },
    category: 'WORK',
    selfService: true,
    bodies: {
      fr: {
        title: 'ATTESTATION DE TRAVAIL',
        body: `${intro}attestons que {{employee.civility}} {{employee.fullName}}, matricule {{employee.number}}, est employé(e) au sein de notre société depuis le {{employment.hireDate}}{{#job.title}} en qualité de {{job.title}}{{/job.title}}.${close}`,
      },
      en: {
        title: 'EMPLOYMENT CERTIFICATE',
        body: `${introEn}certify that {{employee.fullName}}, employee number {{employee.number}}, has been employed by our company since {{employment.hireDate}}{{#job.title}} as {{job.title}}{{/job.title}}.${closeEn}`,
      },
    },
  },
  {
    code: 'SALARY_CERTIFICATE',
    labels: { fr: 'Attestation de salaire', en: 'Salary certificate' },
    category: 'SALARY',
    bodies: {
      fr: {
        title: 'ATTESTATION DE SALAIRE',
        body: `${intro}attestons que {{employee.civility}} {{employee.fullName}}, employé(e) depuis le {{employment.hireDate}}{{#job.title}} en qualité de {{job.title}}{{/job.title}}, perçoit un salaire mensuel brut de base de {{salary.base}} {{salary.currency}}.${close}`,
      },
      en: {
        title: 'SALARY CERTIFICATE',
        body: `${introEn}certify that {{employee.fullName}}, employed since {{employment.hireDate}}{{#job.title}} as {{job.title}}{{/job.title}}, receives a gross monthly base salary of {{salary.base}} {{salary.currency}}.${closeEn}`,
      },
    },
  },
  {
    code: 'SALARY_DOMICILIATION',
    labels: { fr: 'Domiciliation de salaire', en: 'Salary domiciliation' },
    category: 'DOMICILIATION',
    bodies: {
      fr: {
        title: 'ATTESTATION DE DOMICILIATION DE SALAIRE',
        body: `${intro}nous engageons à virer le salaire de {{employee.civility}} {{employee.fullName}}, matricule {{employee.number}}, sur le compte n° {{bank.account}}{{#bank.name}} ouvert auprès de {{bank.name}}{{/bank.name}}, et à ne modifier cette domiciliation qu’avec l’accord écrit de la banque, tant que l’intéressé(e) fera partie de notre personnel.`,
      },
    },
  },
  {
    code: 'EMPLOYMENT_END_CERTIFICATE',
    labels: { fr: 'Certificat de travail', en: 'Certificate of employment' },
    category: 'EMPLOYMENT_END',
    bodies: {
      fr: {
        title: 'CERTIFICAT DE TRAVAIL',
        body: `${intro}certifions avoir employé {{employee.civility}} {{employee.fullName}} du {{employment.hireDate}} au {{employment.terminationDate}}{{#job.title}} en qualité de {{job.title}}{{/job.title}}.\n\nL’intéressé(e) nous quitte libre de tout engagement.`,
      },
      en: {
        title: 'CERTIFICATE OF EMPLOYMENT',
        body: `${introEn}certify that we employed {{employee.fullName}} from {{employment.hireDate}} to {{employment.terminationDate}}{{#job.title}} as {{job.title}}{{/job.title}}.`,
      },
    },
  },
  {
    code: 'ANNUAL_INCOME_STATEMENT',
    labels: { fr: 'Attestation de revenus annuels', en: 'Annual income statement' },
    category: 'ANNUAL_INCOME',
    selfService: true,
    needsYear: true,
    bodies: {
      fr: {
        title: 'ATTESTATION DE REVENUS — ANNÉE {{year}}',
        body: `${intro}attestons avoir versé à {{employee.civility}} {{employee.fullName}}, matricule {{employee.number}}, au titre de l’année {{year}} :\n\n- salaire brut imposable : {{year.grossTaxable}} {{salary.currency}} ;\n- revenu net imposable : {{year.netTaxable}} {{salary.currency}} ;\n- impôt sur le revenu retenu à la source : {{year.tax}} {{salary.currency}} ;\n- net payé : {{year.netPay}} {{salary.currency}}.${close}`,
      },
      en: {
        title: 'INCOME STATEMENT — YEAR {{year}}',
        body: `${introEn}certify that we paid {{employee.fullName}}, employee number {{employee.number}}, for the year {{year}}:\n\n- gross taxable salary: {{year.grossTaxable}} {{salary.currency}};\n- net taxable income: {{year.netTaxable}} {{salary.currency}};\n- income tax withheld: {{year.tax}} {{salary.currency}};\n- net paid: {{year.netPay}} {{salary.currency}}.${closeEn}`,
      },
    },
  },
];
