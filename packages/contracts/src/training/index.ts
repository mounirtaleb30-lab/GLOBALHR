import { z } from 'zod';
import { noDefaults } from '../update.js';
import { labelsSchema } from '../i18n.js';

/**
 * Formation et compétences (T5-12, ADR-067).
 *
 * - Référentiels : domaines, organismes, motifs de demande, questionnaires d'évaluation ;
 *   compétences (catégories, niveaux 1 à 4) — module « skill ».
 * - Catalogue : formations (durée, modalité, coût indicatif, objectifs, compétences
 *   développées, questionnaires à chaud et à froid).
 * - Sessions par société : inscriptions, présences, heures, résultat, clôture (compétences
 *   acquises, attestations, évaluations).
 * - Demandes motivées (motif paramétrable) validées par un circuit, ou saisies par les RH.
 * - Plan annuel et budget par société ; coûts prévus, engagés, réalisés.
 */
export const TRAINING_MODALITIES = ['IN_PERSON', 'REMOTE', 'BLENDED', 'E_LEARNING'] as const;
export const TRAINING_PROVIDER_TYPES = ['INTERNAL', 'EXTERNAL'] as const;
export const TRAINING_SESSION_STATUSES = [
  'PLANNED',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
] as const;
export const TRAINING_PARTICIPANT_STATUSES = [
  'REGISTERED',
  'ATTENDED',
  'ABSENT',
  'CANCELLED',
] as const;
export const TRAINING_RESULTS = ['PASSED', 'FAILED'] as const;
export const TRAINING_REQUEST_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'ENROLLED',
  'COMPLETED',
] as const;
export const TRAINING_REQUEST_ORIGINS = ['EMPLOYEE', 'MANAGER', 'HR'] as const;
export const EVALUATION_KINDS = ['HOT', 'COLD'] as const;
export const EVALUATION_RESPONDENTS = ['PARTICIPANT', 'MANAGER'] as const;
export const QUESTION_TYPES = ['RATING', 'YES_NO', 'CHOICE', 'TEXT'] as const;
export const SKILL_KINDS = ['TECHNICAL', 'BEHAVIORAL'] as const;
/** Origine d'un niveau de compétence : auto-déclaré, évalué (manager / RH), acquis en formation */
export const SKILL_SOURCES = ['SELF', 'ASSESSED', 'TRAINING'] as const;
export const SKILL_LEVELS = [1, 2, 3, 4] as const;

export type TrainingModality = (typeof TRAINING_MODALITIES)[number];
export type TrainingSessionStatus = (typeof TRAINING_SESSION_STATUSES)[number];
export type TrainingParticipantStatus = (typeof TRAINING_PARTICIPANT_STATUSES)[number];
export type TrainingRequestStatus = (typeof TRAINING_REQUEST_STATUSES)[number];
export type EvaluationKind = (typeof EVALUATION_KINDS)[number];
export type QuestionType = (typeof QUESTION_TYPES)[number];
export type SkillSource = (typeof SKILL_SOURCES)[number];

/** Règles métier (code dans `errors[0].code` de TRAINING_VIOLATION) */
export const TRAINING_RULES = [
  'APPROVAL_REQUIRED',
  'REASON_DETAILS_REQUIRED',
  'COURSE_OR_TITLE_REQUIRED',
  'COURSE_INACTIVE',
  'EMPLOYMENT_INACTIVE',
  'COMPANY_MISMATCH',
  'SESSION_FULL',
  'SESSION_CLOSED',
  'ALREADY_ENROLLED',
  'REQUEST_NOT_APPROVED',
  'OWN_REQUEST',
  'ATTENDANCE_INCOMPLETE',
  'NOT_ATTENDED',
  'QUESTIONNAIRE_KIND',
  'QUESTIONNAIRE_IN_USE',
  'EVALUATION_NOT_AVAILABLE',
  'INVALID_ANSWERS',
  'INVALID_DATES',
  'PLAN_EXISTS',
] as const;
export type TrainingRule = (typeof TRAINING_RULES)[number];

const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_-]{1,29}$/, { message: 'Code : lettres, chiffres, _ ou - (2 à 30)' });
const day = z.iso.date();
const money = z.number().min(0).max(100_000_000);
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

// ---------------------------------------------------------------------------
// Référentiels
// ---------------------------------------------------------------------------
export const trainingDomainInputSchema = z.strictObject({
  code,
  labels: labelsSchema,
  isActive: z.boolean().default(true),
});
export const updateTrainingDomainSchema = noDefaults(
  trainingDomainInputSchema.partial().omit({ code: true }),
);
export const trainingDomainSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  isActive: z.boolean(),
});
export type TrainingDomain = z.infer<typeof trainingDomainSchema>;

export const trainingProviderInputSchema = z.strictObject({
  name: text(150).min(1),
  type: z.enum(TRAINING_PROVIDER_TYPES),
  email: z
    .email()
    .nullish()
    .or(z.literal(''))
    .transform((v) => v || null),
  phone: optionalText(40),
  /** N° d'agrément ou d'identification de l'organisme */
  registrationNumber: optionalText(60),
  notes: optionalText(1000),
  isActive: z.boolean().default(true),
});
export const updateTrainingProviderSchema = noDefaults(trainingProviderInputSchema.partial());
export const trainingProviderSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  type: z.enum(TRAINING_PROVIDER_TYPES),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  registrationNumber: z.string().nullable(),
  notes: z.string().nullable(),
  isActive: z.boolean(),
});
export type TrainingProvider = z.infer<typeof trainingProviderSchema>;

export const trainingReasonInputSchema = z.strictObject({
  code,
  labels: labelsSchema,
  /** Précision écrite obligatoire avec ce motif */
  requiresDetails: z.boolean().default(false),
  isActive: z.boolean().default(true),
});
export const updateTrainingReasonSchema = noDefaults(
  trainingReasonInputSchema.partial().omit({ code: true }),
);
export const trainingReasonSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  requiresDetails: z.boolean(),
  isActive: z.boolean(),
});
export type TrainingReason = z.infer<typeof trainingReasonSchema>;

/** Motifs standard proposés à l'installation (modifiables ensuite) */
export const STANDARD_TRAINING_REASONS = [
  {
    code: 'ADAPTATION',
    labels: { fr: 'Adaptation au poste', en: 'Job adaptation', ar: 'التكيف مع المنصب' },
    requiresDetails: false,
  },
  {
    code: 'DEVELOPPEMENT',
    labels: { fr: 'Développement des compétences', en: 'Skills development', ar: 'تطوير الكفاءات' },
    requiresDetails: false,
  },
  {
    code: 'REGLEMENTAIRE',
    labels: { fr: 'Obligation réglementaire', en: 'Regulatory obligation', ar: 'التزام تنظيمي' },
    requiresDetails: true,
  },
  {
    code: 'EVOLUTION',
    labels: { fr: 'Évolution professionnelle', en: 'Career development', ar: 'التطور المهني' },
    requiresDetails: false,
  },
  {
    code: 'RECONVERSION',
    labels: { fr: 'Reconversion', en: 'Retraining', ar: 'إعادة التأهيل' },
    requiresDetails: true,
  },
  {
    code: 'PROJET_PERSONNEL',
    labels: { fr: 'Projet personnel', en: 'Personal project', ar: 'مشروع شخصي' },
    requiresDetails: true,
  },
] as const;

// ---------------------------------------------------------------------------
// Questionnaires d'évaluation (à chaud / à froid)
// ---------------------------------------------------------------------------
const questionKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
export const evaluationQuestionSchema = z
  .strictObject({
    key: questionKey,
    type: z.enum(QUESTION_TYPES),
    labels: labelsSchema,
    required: z.boolean().default(true),
    choices: z
      .array(
        z.strictObject({
          value: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
          labels: labelsSchema,
        }),
      )
      .max(10)
      .optional(),
  })
  .superRefine((q, ctx) => {
    if (q.type === 'CHOICE' && (q.choices?.length ?? 0) < 2) {
      ctx.addIssue({ code: 'custom', path: ['choices'], message: 'Au moins deux choix' });
    }
    if (q.type !== 'CHOICE' && q.choices?.length) {
      ctx.addIssue({ code: 'custom', path: ['choices'], message: 'Choix réservés au type CHOICE' });
    }
  });
export type Question = z.infer<typeof evaluationQuestionSchema>;

export const questionnaireInputSchema = z
  .strictObject({
    code,
    labels: labelsSchema,
    kind: z.enum(EVALUATION_KINDS),
    respondent: z.enum(EVALUATION_RESPONDENTS),
    questions: z.array(evaluationQuestionSchema).min(1).max(30),
    isActive: z.boolean().default(true),
  })
  .superRefine((q, ctx) => {
    const keys = q.questions.map((x) => x.key);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: 'custom', path: ['questions'], message: 'Clés de question en double' });
    }
  });
export const updateQuestionnaireSchema = z.strictObject({
  labels: labelsSchema.optional(),
  respondent: z.enum(EVALUATION_RESPONDENTS).optional(),
  questions: z.array(evaluationQuestionSchema).min(1).max(30).optional(),
  isActive: z.boolean().optional(),
});
export const questionnaireSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  kind: z.enum(EVALUATION_KINDS),
  respondent: z.enum(EVALUATION_RESPONDENTS),
  questions: z.array(z.any()),
  isActive: z.boolean(),
  /** Déjà utilisé par une évaluation : questions figées (dupliquer pour changer) */
  inUse: z.boolean(),
});
export type Questionnaire = Omit<z.infer<typeof questionnaireSchema>, 'questions'> & {
  questions: Question[];
};

/** Réponses : nombre (1 à 5), booléen, valeur de choix ou texte ; contrôlées par le serveur */
export const evaluationAnswersSchema = z.strictObject({
  answers: z.record(
    questionKey,
    z.union([z.number().int().min(1).max(5), z.boolean(), z.string().trim().max(2000)]),
  ),
});
export type EvaluationAnswers = z.infer<typeof evaluationAnswersSchema>;

/** Contrôle des réponses à un questionnaire (partagé navigateur / serveur) */
export function answerIssues(questions: readonly Question[], answers: Record<string, unknown>) {
  const issues: { key: string; code: 'REQUIRED' | 'INVALID' | 'UNKNOWN' }[] = [];
  for (const key of Object.keys(answers)) {
    if (!questions.some((q) => q.key === key)) issues.push({ key, code: 'UNKNOWN' });
  }
  for (const q of questions) {
    const v = answers[q.key];
    const empty = v === undefined || v === null || v === '';
    if (empty) {
      if (q.required) issues.push({ key: q.key, code: 'REQUIRED' });
      continue;
    }
    const ok =
      q.type === 'RATING'
        ? typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5
        : q.type === 'YES_NO'
          ? typeof v === 'boolean'
          : q.type === 'CHOICE'
            ? typeof v === 'string' && (q.choices ?? []).some((c) => c.value === v)
            : typeof v === 'string';
    if (!ok) issues.push({ key: q.key, code: 'INVALID' });
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Compétences (module « skill »)
// ---------------------------------------------------------------------------
export const SKILL_LEVEL_LABELS: Record<number, { fr: string; en: string; ar: string }> = {
  1: { fr: 'Notions', en: 'Basic', ar: 'مبادئ' },
  2: { fr: 'Pratique', en: 'Practitioner', ar: 'ممارسة' },
  3: { fr: 'Maîtrise', en: 'Proficient', ar: 'إتقان' },
  4: { fr: 'Expert', en: 'Expert', ar: 'خبير' },
};
const level = z.number().int().min(1).max(4);

export const skillCategoryInputSchema = z.strictObject({
  code,
  labels: labelsSchema,
  kind: z.enum(SKILL_KINDS),
});
export const updateSkillCategorySchema = skillCategoryInputSchema.partial().omit({ code: true });
export const skillCategorySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  kind: z.enum(SKILL_KINDS),
});
export type SkillCategory = z.infer<typeof skillCategorySchema>;

export const skillInputSchema = z.strictObject({
  code,
  labels: labelsSchema,
  categoryId: z.uuid(),
  description: optionalText(1000),
  isActive: z.boolean().default(true),
});
export const updateSkillSchema = noDefaults(skillInputSchema.partial().omit({ code: true }));
export const skillSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  categoryId: z.uuid(),
  description: z.string().nullable(),
  isActive: z.boolean(),
});
export type Skill = z.infer<typeof skillSchema>;

export const assessSkillSchema = z.strictObject({
  skillId: z.uuid(),
  level,
  comment: optionalText(500),
});
export type AssessSkill = z.infer<typeof assessSkillSchema>;

export const employeeSkillSchema = z.object({
  skillId: z.uuid(),
  skillCode: z.string(),
  skillLabels: z.record(z.string(), z.string()),
  categoryLabels: z.record(z.string(), z.string()),
  /** Niveau retenu : le plus élevé des sources ci-dessous */
  level: z.number().int(),
  sources: z.array(
    z.object({
      source: z.enum(SKILL_SOURCES),
      level: z.number().int(),
      assessedOn: day,
      assessedBy: z.string().nullable(),
      comment: z.string().nullable(),
    }),
  ),
});
export type EmployeeSkill = z.infer<typeof employeeSkillSchema>;

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------
const courseFields = {
  code,
  title: text(200).min(1),
  description: optionalText(4000),
  objectives: optionalText(4000),
  domainId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  providerId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  modality: z.enum(TRAINING_MODALITIES),
  durationHours: z.number().min(0.5).max(2000),
  /** Coût indicatif par participant (estimation des demandes) */
  indicativeCost: money.nullish().transform((v) => v ?? null),
  currencyCode: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullish()
    .transform((v) => v ?? null),
  hotQuestionnaireId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  coldQuestionnaireId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  /** Évaluation à froid ouverte N jours après la fin de la session */
  coldDelayDays: z.number().int().min(7).max(365).default(90),
  skills: z
    .array(z.strictObject({ skillId: z.uuid(), level }))
    .max(20)
    .default([]),
  isActive: z.boolean().default(true),
};
export const courseInputSchema = z.strictObject(courseFields).superRefine((c, ctx) => {
  if ((c.indicativeCost === null) !== (c.currencyCode === null)) {
    ctx.addIssue({ code: 'custom', path: ['currencyCode'], message: 'Coût et devise ensemble' });
  }
  if (new Set(c.skills.map((s) => s.skillId)).size !== c.skills.length) {
    ctx.addIssue({ code: 'custom', path: ['skills'], message: 'Compétence en double' });
  }
});
export const updateCourseSchema = noDefaults(
  z.strictObject(courseFields).partial().omit({ code: true }),
);
export const courseSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  objectives: z.string().nullable(),
  domainId: z.uuid().nullable(),
  providerId: z.uuid().nullable(),
  providerName: z.string().nullable(),
  modality: z.enum(TRAINING_MODALITIES),
  durationHours: z.number(),
  indicativeCost: z.number().nullable(),
  currencyCode: z.string().nullable(),
  hotQuestionnaireId: z.uuid().nullable(),
  coldQuestionnaireId: z.uuid().nullable(),
  coldDelayDays: z.number().int(),
  skills: z.array(z.object({ skillId: z.uuid(), level: z.number().int() })),
  isActive: z.boolean(),
});
export type Course = z.infer<typeof courseSchema>;

// ---------------------------------------------------------------------------
// Sessions et participants
// ---------------------------------------------------------------------------
export const trainingSessionInputSchema = z
  .strictObject({
    courseId: z.uuid(),
    companyId: z.uuid(),
    startDate: day,
    endDate: day,
    /** Durée de la session (défaut : celle de la formation) */
    hours: z
      .number()
      .min(0.5)
      .max(2000)
      .nullish()
      .transform((v) => v ?? null),
    location: optionalText(200),
    trainerName: optionalText(150),
    capacity: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .nullish()
      .transform((v) => v ?? null),
    /** Coût total de la session (devise de la société) */
    cost: money.default(0),
    notes: optionalText(2000),
  })
  .refine((s) => s.endDate >= s.startDate, { path: ['endDate'], message: 'Fin avant le début' });
export const updateTrainingSessionSchema = z.strictObject({
  startDate: day.optional(),
  endDate: day.optional(),
  hours: z.number().min(0.5).max(2000).nullable().optional(),
  location: optionalText(200).optional(),
  trainerName: optionalText(150).optional(),
  capacity: z.number().int().min(1).max(1000).nullable().optional(),
  cost: money.optional(),
  notes: optionalText(2000).optional(),
});
export const cancelTrainingSessionSchema = z.strictObject({ reason: text(500).min(3) });

export const trainingEnrollSchema = z.strictObject({
  employmentId: z.uuid(),
  /** Demande approuvée satisfaite par cette inscription */
  requestId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
});
export const trainingAttendanceSchema = z.strictObject({
  status: z.enum(['ATTENDED', 'ABSENT']),
  hoursAttended: z
    .number()
    .min(0)
    .max(2000)
    .nullish()
    .transform((v) => v ?? null),
  result: z
    .enum(TRAINING_RESULTS)
    .nullish()
    .transform((v) => v ?? null),
});

export const trainingParticipantSchema = z.object({
  id: z.uuid(),
  sessionId: z.uuid(),
  employmentId: z.uuid(),
  employeeId: z.uuid(),
  employeeName: z.string(),
  employeeNumber: z.string(),
  requestId: z.uuid().nullable(),
  status: z.enum(TRAINING_PARTICIPANT_STATUSES),
  hoursAttended: z.number().nullable(),
  result: z.enum(TRAINING_RESULTS).nullable(),
  hotEvaluation: z.enum(['NONE', 'PENDING', 'SUBMITTED']),
  coldEvaluation: z.enum(['NONE', 'SCHEDULED', 'PENDING', 'SUBMITTED']),
});
export type Participant = z.infer<typeof trainingParticipantSchema>;

export const trainingSessionSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  courseId: z.uuid(),
  courseCode: z.string(),
  courseTitle: z.string(),
  companyId: z.uuid(),
  companyName: z.string(),
  currencyCode: z.string(),
  startDate: day,
  endDate: day,
  hours: z.number(),
  location: z.string().nullable(),
  trainerName: z.string().nullable(),
  capacity: z.number().int().nullable(),
  cost: z.number(),
  notes: z.string().nullable(),
  status: z.enum(TRAINING_SESSION_STATUSES),
  cancellationReason: z.string().nullable(),
  enrolled: z.number().int(),
  completedAt: z.iso.datetime().nullable(),
  canManage: z.boolean(),
});
export type TrainingSession = z.infer<typeof trainingSessionSchema>;
export const trainingSessionDetailSchema = trainingSessionSchema.extend({
  participants: z.array(trainingParticipantSchema),
  /** Résultats agrégés des évaluations (moyennes des notes, réponses oui) */
  evaluations: z.array(
    z.object({
      kind: z.enum(EVALUATION_KINDS),
      questionnaire: z.record(z.string(), z.string()),
      expected: z.number().int(),
      submitted: z.number().int(),
      questions: z.array(
        z.object({
          key: z.string(),
          labels: z.record(z.string(), z.string()),
          type: z.enum(QUESTION_TYPES),
          average: z.number().nullable(),
          yes: z.number().int().nullable(),
          counts: z.record(z.string(), z.number().int()).nullable(),
          comments: z.array(z.string()),
        }),
      ),
    }),
  ),
});
export type TrainingSessionDetail = z.infer<typeof trainingSessionDetailSchema>;

// ---------------------------------------------------------------------------
// Demandes
// ---------------------------------------------------------------------------
export const trainingRequestInputSchema = z
  .strictObject({
    employmentId: z.uuid(),
    courseId: z
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
    /** Formation hors catalogue */
    title: optionalText(200),
    reasonId: z.uuid(),
    reasonDetails: optionalText(2000),
    desiredPeriod: optionalText(100),
    /** Coût estimé (devise de la société) ; défaut : coût indicatif de la formation */
    estimatedCost: money.nullish().transform((v) => v ?? null),
  })
  .refine((r) => r.courseId || r.title, {
    path: ['courseId'],
    message: 'Formation du catalogue ou intitulé',
  });
export type TrainingRequestInput = z.input<typeof trainingRequestInputSchema>;

export const trainingRequestSchema = z.object({
  id: z.uuid(),
  employmentId: z.uuid(),
  employeeId: z.uuid(),
  employeeName: z.string(),
  companyId: z.uuid(),
  companyName: z.string(),
  courseId: z.uuid().nullable(),
  courseTitle: z.string().nullable(),
  title: z.string(),
  reasonId: z.uuid(),
  reasonLabels: z.record(z.string(), z.string()),
  reasonDetails: z.string().nullable(),
  desiredPeriod: z.string().nullable(),
  estimatedCost: z.number().nullable(),
  currencyCode: z.string(),
  origin: z.enum(TRAINING_REQUEST_ORIGINS),
  status: z.enum(TRAINING_REQUEST_STATUSES),
  directEntry: z.boolean(),
  requestedBy: z.string().nullable(),
  requestedAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  planYear: z.number().int().nullable(),
  workflowInstanceId: z.uuid().nullable(),
  can: z.object({ withdraw: z.boolean(), enroll: z.boolean(), cancel: z.boolean() }),
});
export type TrainingRequest = z.infer<typeof trainingRequestSchema>;

export const trainingRequestQuerySchema = z.object({
  status: z.enum(TRAINING_REQUEST_STATUSES).optional(),
  companyId: z.uuid().optional(),
  employmentId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.uuid().optional(),
});

// ---------------------------------------------------------------------------
// Plan et budget
// ---------------------------------------------------------------------------
export const trainingPlanInputSchema = z.strictObject({
  companyId: z.uuid(),
  year: z.number().int().min(2000).max(2100),
  budget: money,
  notes: optionalText(2000),
});
export const updateTrainingPlanSchema = z.strictObject({
  budget: money.optional(),
  notes: optionalText(2000).optional(),
});

const amounts = z.object({
  /** Demandes approuvées pas encore inscrites (coût estimé) */
  planned: z.number(),
  /** Sessions planifiées ou confirmées (coût prévu) */
  committed: z.number(),
  /** Sessions réalisées (coût réel) */
  actual: z.number(),
});
export const trainingPlanSchema = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  companyName: z.string(),
  currencyCode: z.string(),
  year: z.number().int(),
  budget: z.number(),
  notes: z.string().nullable(),
  totals: amounts.extend({
    /** Budget − (prévu + engagé + réalisé) */
    remaining: z.number(),
    hours: z.number(),
    trainees: z.number().int(),
    sessions: z.number().int(),
  }),
  byDomain: z.array(
    amounts.extend({ domainId: z.uuid().nullable(), labels: z.record(z.string(), z.string()) }),
  ),
  approvedRequests: z.number().int(),
});
export type TrainingPlan = z.infer<typeof trainingPlanSchema>;

// ---------------------------------------------------------------------------
// Libre-service, évaluations, attestations
// ---------------------------------------------------------------------------
export const myTrainingSchema = z.object({
  participantId: z.uuid(),
  sessionId: z.uuid(),
  courseTitle: z.string(),
  startDate: day,
  endDate: day,
  location: z.string().nullable(),
  sessionStatus: z.enum(TRAINING_SESSION_STATUSES),
  status: z.enum(TRAINING_PARTICIPANT_STATUSES),
  hoursAttended: z.number().nullable(),
  result: z.enum(TRAINING_RESULTS).nullable(),
  attestation: z.boolean(),
});
export type MyTraining = z.infer<typeof myTrainingSchema>;

export const evaluationTaskSchema = z.object({
  id: z.uuid(),
  kind: z.enum(EVALUATION_KINDS),
  courseTitle: z.string(),
  employeeName: z.string(),
  sessionEnd: day,
  availableAt: z.iso.datetime(),
  status: z.enum(['PENDING', 'SUBMITTED']),
  questionnaire: z.record(z.string(), z.string()),
  questions: z.array(z.any()),
});
export type EvaluationTask = Omit<z.infer<typeof evaluationTaskSchema>, 'questions'> & {
  questions: Question[];
};

export const attestationSettingsSchema = z.strictObject({
  title: text(120).min(1),
  /** Texte de l'attestation : {{employeeName}}, {{courseTitle}}, {{startDate}}, {{endDate}}, {{hours}}, {{providerName}}, {{companyName}} */
  body: text(3000).min(1),
  signatoryName: optionalText(120),
  signatoryTitle: optionalText(120),
  city: optionalText(80),
});
export type AttestationSettings = z.infer<typeof attestationSettingsSchema>;
export const ATTESTATION_VARIABLES = [
  'employeeName',
  'courseTitle',
  'startDate',
  'endDate',
  'hours',
  'providerName',
  'companyName',
] as const;
export const DEFAULT_ATTESTATION: AttestationSettings = {
  title: 'Attestation de formation',
  body: '{{companyName}} atteste que {{employeeName}} a suivi la formation « {{courseTitle}} » du {{startDate}} au {{endDate}}, pour une durée de {{hours}} heures{{#providerName}}, dispensée par {{providerName}}{{/providerName}}.',
  signatoryName: null,
  signatoryTitle: null,
  city: null,
};
