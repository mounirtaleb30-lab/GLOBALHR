import { z } from 'zod';
import { noDefaults } from '../update.js';
import { labelsSchema } from '../i18n.js';
import { type Question, answerIssues, evaluationQuestionSchema } from '../training/index.js';

/**
 * Entretiens et performance (T5-13, ADR-068).
 *
 * - Grilles d'entretien paramétrables : sections OBJECTIFS (de l'année, taux d'atteinte),
 *   OBJECTIFS SUIVANTS (fixés pendant l'entretien), COMPÉTENCES (du référentiel, niveau
 *   attendu), QUESTIONS (notées ou libres ; auto-évaluation, manager ou les deux),
 *   DÉVELOPPEMENT (plan de développement individuel), APPRÉCIATION GLOBALE.
 * - Campagnes (annuelle, mi-année…) : sociétés, population → grille, étapes choisies
 *   (auto-évaluation, revue RH, signature) ; lancement : un entretien par collaborateur.
 * - Évaluation : auto-évaluation → manager → revue RH → signatures → terminé (figé).
 * - Processus « objectifs fixés par le collaborateur » (ADR-086, option de campagne) :
 *   saisie des objectifs (collaborateur) → validation (manager, ou renvoi) → attente de la
 *   date d'ouverture → auto-évaluation (réalisations et taux par objectif) → évaluation du
 *   manager avec l'entretien d'évaluation (planifié, puis compte rendu).
 */
export const REVIEW_SECTION_TYPES = [
  'OBJECTIVES',
  'NEXT_OBJECTIVES',
  'SKILLS',
  'QUESTIONS',
  'DEVELOPMENT',
  'OVERALL',
] as const;
export const REVIEW_KINDS = ['ANNUAL', 'MID_YEAR', 'PROBATION', 'OTHER'] as const;
export const CAMPAIGN_STATUSES = ['DRAFT', 'LAUNCHED', 'CLOSED'] as const;
export const REVIEW_STATUSES = [
  'OBJECTIVES_SETTING',
  'OBJECTIVES_VALIDATION',
  'OBJECTIVES_VALIDATED',
  'SELF_ASSESSMENT',
  'MANAGER_REVIEW',
  'HR_REVIEW',
  'SIGNATURE',
  'COMPLETED',
  'CANCELLED',
] as const;
export const ANSWERED_BY = ['SELF', 'MANAGER', 'BOTH'] as const;
export const DEVELOPMENT_ACTION_TYPES = [
  'TRAINING',
  'COACHING',
  'MENTORING',
  'MOBILITY',
  'PROJECT',
  'OTHER',
] as const;
export const DEVELOPMENT_ACTION_STATUSES = ['PLANNED', 'IN_PROGRESS', 'DONE', 'CANCELLED'] as const;
/** Modalité de l'entretien d'évaluation */
export const REVIEW_INTERVIEW_MODES = ['ON_SITE', 'VIDEO', 'PHONE'] as const;
export type ReviewInterviewMode = (typeof REVIEW_INTERVIEW_MODES)[number];
/** Appréciation globale : 1 insuffisant … 5 exceptionnel */
export const OVERALL_RATINGS = [1, 2, 3, 4, 5] as const;

export type ReviewSectionType = (typeof REVIEW_SECTION_TYPES)[number];
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

/** Règles métier (code dans `errors[0].code` de PERFORMANCE_VIOLATION) */
export const PERFORMANCE_RULES = [
  'CAMPAIGN_NOT_DRAFT',
  'CAMPAIGN_CLOSED',
  'NO_ELIGIBLE_EMPLOYEE',
  'TEMPLATE_IN_USE',
  'TEMPLATE_INVALID',
  'WRONG_STEP',
  'NOT_YOUR_STEP',
  'ANSWERS_INCOMPLETE',
  'OBJECTIVE_WEIGHTS',
  'OBJECTIVE_WEIGHTS_EXCEEDED',
  'OBJECTIVES_REQUIRED',
  'INTERVIEW_REQUIRED',
  'OPENING_DATE_REQUIRED',
  'EVALUATOR_REQUIRED',
  'EVALUATOR_IS_EMPLOYEE',
  'ALREADY_SIGNED',
  'REVIEW_FROZEN',
  'INVALID_DATES',
] as const;
export type PerformanceRule = (typeof PERFORMANCE_RULES)[number];

const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_-]{1,29}$/, { message: 'Code : lettres, chiffres, _ ou - (2 à 30)' });
const day = z.iso.date();
const sectionKey = z.string().regex(/^[a-z][a-z0-9_]{0,29}$/);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

// ---------------------------------------------------------------------------
// Grilles
// ---------------------------------------------------------------------------
const base = { key: sectionKey, labels: labelsSchema };
export const reviewSectionSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.literal('OBJECTIVES') }),
  z.strictObject({ ...base, type: z.literal('NEXT_OBJECTIVES') }),
  z.strictObject({
    ...base,
    type: z.literal('SKILLS'),
    skills: z
      .array(z.strictObject({ skillId: z.uuid(), expectedLevel: z.number().int().min(1).max(4) }))
      .min(1)
      .max(30),
  }),
  z.strictObject({
    ...base,
    type: z.literal('QUESTIONS'),
    answeredBy: z.enum(ANSWERED_BY),
    questions: z.array(evaluationQuestionSchema).min(1).max(30),
  }),
  z.strictObject({ ...base, type: z.literal('DEVELOPMENT') }),
  z.strictObject({ ...base, type: z.literal('OVERALL') }),
]);
export type ReviewSection = z.infer<typeof reviewSectionSchema>;

/**
 * Clé technique générée à partir d'un libellé (ADR-079 : rien à saisir) — sans accents,
 * unique parmi `taken` (suffixe _2, _3…). `upper` : code de grille (A-Z, 0-9, _).
 */
export function autoKey(
  label: string,
  taken: Iterable<string>,
  options: { max: number; fallback: string; upper?: boolean },
): string {
  const used = new Set([...taken].map((k) => k.toLowerCase()));
  let base = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '');
  if (base.length < 2) base = options.fallback;
  base = base.slice(0, options.max).replace(/_+$/, '');
  let key = base;
  for (let n = 2; used.has(key); n++) {
    const suffix = `_${n}`;
    key = `${base.slice(0, options.max - suffix.length).replace(/_+$/, '')}${suffix}`;
  }
  return options.upper ? key.toUpperCase() : key;
}

/** Contrôle de structure d'une grille (partagé navigateur / serveur) */
export function templateIssues(sections: readonly ReviewSection[]): string[] {
  const issues: string[] = [];
  const keys = sections.map((s) => s.key);
  if (new Set(keys).size !== keys.length) issues.push('Duplicate section keys');
  for (const type of ['OBJECTIVES', 'NEXT_OBJECTIVES', 'DEVELOPMENT', 'OVERALL'] as const) {
    if (sections.filter((s) => s.type === type).length > 1) issues.push(`Only one ${type} section`);
  }
  for (const s of sections) {
    if (s.type === 'QUESTIONS') {
      const q = s.questions.map((x) => x.key);
      if (new Set(q).size !== q.length) issues.push(`Duplicate question keys in ${s.key}`);
    }
    if (s.type === 'SKILLS') {
      const k = s.skills.map((x) => x.skillId);
      if (new Set(k).size !== k.length) issues.push(`Duplicate skills in ${s.key}`);
    }
  }
  return issues;
}

export const reviewTemplateInputSchema = z
  .strictObject({
    code,
    labels: labelsSchema,
    sections: z.array(reviewSectionSchema).min(1).max(20),
    isActive: z.boolean().default(true),
  })
  .superRefine((t, ctx) => {
    for (const message of templateIssues(t.sections)) {
      ctx.addIssue({ code: 'custom', path: ['sections'], message });
    }
  });
export const updateReviewTemplateSchema = z.strictObject({
  labels: labelsSchema.optional(),
  sections: z.array(reviewSectionSchema).min(1).max(20).optional(),
  isActive: z.boolean().optional(),
});
export const reviewTemplateSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  sections: z.array(z.any()),
  isActive: z.boolean(),
  inUse: z.boolean(),
});
export type ReviewTemplate = Omit<z.infer<typeof reviewTemplateSchema>, 'sections'> & {
  sections: ReviewSection[];
};

// ---------------------------------------------------------------------------
// Campagnes
// ---------------------------------------------------------------------------
export const campaignPopulationSchema = z.strictObject({
  templateId: z.uuid(),
  /** Critères (tous facultatifs, combinés) sur l'affectation en vigueur au lancement */
  companyId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  jobId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  orgUnitId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
});
export type CampaignPopulation = z.infer<typeof campaignPopulationSchema>;

const campaignFields = {
  code,
  labels: labelsSchema,
  kind: z.enum(REVIEW_KINDS),
  /** Année évaluée (objectifs) */
  year: z.number().int().min(2000).max(2100),
  companyIds: z.array(z.uuid()).min(1).max(100),
  /** Embauchés au plus tard à cette date (sinon : non concernés) */
  hiredBefore: day,
  dueDate: day,
  selfAssessment: z.boolean().default(true),
  hrReview: z.boolean().default(false),
  signature: z.boolean().default(true),
  /** Objectifs saisis par le collaborateur puis validés par le manager (ADR-086) */
  objectivesByEmployee: z.boolean().default(false),
  /** Ouverture de l'auto-évaluation après validation des objectifs (requise avec l'option) */
  selfAssessmentOpensOn: day.nullish().transform((v) => v ?? null),
  defaultTemplateId: z.uuid(),
  /** Règles évaluées dans l'ordre ; la première qui correspond fixe la grille */
  populations: z.array(campaignPopulationSchema).max(50).default([]),
};
export const campaignInputSchema = z.strictObject(campaignFields);
export const updateCampaignSchema = noDefaults(
  z.strictObject(campaignFields).partial().omit({ code: true }),
);

export const campaignSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  kind: z.enum(REVIEW_KINDS),
  year: z.number().int(),
  companyIds: z.array(z.uuid()),
  hiredBefore: day,
  dueDate: day,
  selfAssessment: z.boolean(),
  hrReview: z.boolean(),
  signature: z.boolean(),
  objectivesByEmployee: z.boolean(),
  selfAssessmentOpensOn: day.nullable(),
  defaultTemplateId: z.uuid(),
  populations: z.array(campaignPopulationSchema),
  status: z.enum(CAMPAIGN_STATUSES),
  launchedAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  counts: z.record(z.string(), z.number().int()),
});
export type Campaign = z.infer<typeof campaignSchema>;

export const campaignPreviewSchema = z.object({
  eligible: z.number().int(),
  withoutEvaluator: z.number().int(),
  byTemplate: z.array(
    z.object({
      templateId: z.uuid(),
      labels: z.record(z.string(), z.string()),
      count: z.number().int(),
    }),
  ),
});
export type CampaignPreview = z.infer<typeof campaignPreviewSchema>;

// ---------------------------------------------------------------------------
// Entretiens
// ---------------------------------------------------------------------------
const answerValue = z.union([
  z.number().int().min(1).max(5),
  z.boolean(),
  z.string().trim().max(4000),
]);
/** Réponses d'une partie (auto-évaluation ou manager), par section */
export const reviewAnswersSchema = z.record(
  sectionKey,
  z.strictObject({
    questions: z.record(z.string().max(40), answerValue).optional(),
    /** Niveau évalué par compétence (1 à 4) */
    skills: z.record(z.uuid(), z.number().int().min(1).max(4)).optional(),
    /** Taux d'atteinte (0 à 200 %) et commentaire par objectif */
    objectives: z
      .record(
        z.uuid(),
        z.strictObject({
          achievement: z.number().min(0).max(200).nullish(),
          comment: z.string().trim().max(2000).nullish(),
        }),
      )
      .optional(),
    rating: z.number().int().min(1).max(5).optional(),
    comment: z.string().trim().max(4000).optional(),
  }),
);
export type ReviewAnswers = z.infer<typeof reviewAnswersSchema>;
export const saveAnswersSchema = z.strictObject({ answers: reviewAnswersSchema });

/**
 * Réponses manquantes pour soumettre une étape (partagé navigateur / serveur) :
 * questions obligatoires de la partie, niveaux de toutes les compétences et taux d'atteinte
 * de tous les objectifs (manager), appréciation globale (manager).
 */
export function missingAnswers(
  sections: readonly ReviewSection[],
  party: 'SELF' | 'MANAGER',
  answers: ReviewAnswers,
  objectiveIds: readonly string[],
  /** Processus ADR-086 : réalisations et taux du collaborateur pour chaque objectif */
  selfObjectives = false,
): string[] {
  const missing: string[] = [];
  for (const s of sections) {
    const a = answers[s.key] ?? {};
    if (s.type === 'QUESTIONS' && (s.answeredBy === 'BOTH' || s.answeredBy === party)) {
      for (const i of answerIssues(s.questions as Question[], a.questions ?? {})) {
        missing.push(`${s.key}.${i.key}`);
      }
    }
    if (party === 'MANAGER' && s.type === 'SKILLS') {
      for (const k of s.skills) if (!a.skills?.[k.skillId]) missing.push(`${s.key}.${k.skillId}`);
    }
    if (party === 'MANAGER' && s.type === 'OBJECTIVES') {
      for (const id of objectiveIds) {
        const v = a.objectives?.[id]?.achievement;
        if (v === undefined || v === null) missing.push(`${s.key}.${id}`);
      }
    }
    if (party === 'SELF' && selfObjectives && s.type === 'OBJECTIVES') {
      for (const id of objectiveIds) {
        const v = a.objectives?.[id];
        if (v?.achievement === undefined || v.achievement === null || !v.comment?.trim()) {
          missing.push(`${s.key}.${id}`);
        }
      }
    }
    if (party === 'MANAGER' && s.type === 'OVERALL' && !a.rating) missing.push(`${s.key}.rating`);
  }
  return missing;
}

export const objectiveInputSchema = z.strictObject({
  /** Année de l'objectif : celle de la campagne, ou la suivante (section dédiée) */
  next: z.boolean().default(false),
  title: z.string().trim().min(1).max(200),
  description: optionalText(2000),
  indicator: optionalText(200),
  target: optionalText(200),
  weight: z.number().int().min(1).max(100),
});
export const updateObjectiveSchema = objectiveInputSchema.omit({ next: true }).partial();
export const objectiveSchema = z.object({
  id: z.uuid(),
  employmentId: z.uuid(),
  year: z.number().int(),
  title: z.string(),
  description: z.string().nullable(),
  indicator: z.string().nullable(),
  target: z.string().nullable(),
  weight: z.number().int(),
  achievement: z.number().nullable(),
});
export type Objective = z.infer<typeof objectiveSchema>;

export const developmentActionInputSchema = z
  .strictObject({
    type: z.enum(DEVELOPMENT_ACTION_TYPES),
    title: z.string().trim().min(1).max(200),
    description: optionalText(2000),
    dueDate: day.nullish().transform((v) => v ?? null),
    /** Action « formation » : demande de formation créée à la fin de l'entretien */
    courseId: z
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
    reasonId: z
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
  })
  .refine((a) => a.type !== 'TRAINING' || a.reasonId, {
    path: ['reasonId'],
    message: 'Motif de la demande de formation',
  });
export const updateDevelopmentActionSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
  description: optionalText(2000).optional(),
  dueDate: day.nullable().optional(),
  status: z.enum(DEVELOPMENT_ACTION_STATUSES).optional(),
});
export const developmentActionSchema = z.object({
  id: z.uuid(),
  type: z.enum(DEVELOPMENT_ACTION_TYPES),
  title: z.string(),
  description: z.string().nullable(),
  dueDate: day.nullable(),
  courseId: z.uuid().nullable(),
  reasonId: z.uuid().nullable(),
  status: z.enum(DEVELOPMENT_ACTION_STATUSES),
  /** Demande de formation créée ; « NO_WORKFLOW » : aucun circuit actif à la fin de l'entretien */
  trainingRequestId: z.uuid().nullable(),
  trainingRequest: z.enum(['NONE', 'CREATED', 'NO_WORKFLOW', 'MODULE_DISABLED']),
});
export type DevelopmentAction = z.infer<typeof developmentActionSchema>;

/** Renvoi des objectifs au collaborateur (étape 2), commentaire obligatoire */
export const returnObjectivesSchema = z.strictObject({
  comment: z.string().trim().min(1).max(2000),
});

/** Entretien d'évaluation : planification (le collaborateur est prévenu) */
export const planReviewInterviewSchema = z.strictObject({
  scheduledAt: z.iso.datetime({ offset: true }),
  mode: z.enum(REVIEW_INTERVIEW_MODES),
  /** Lieu ou lien de visioconférence */
  location: optionalText(300),
});
/** Compte rendu de l'entretien (brouillon ; date, modalité et synthèse exigées à l'envoi) */
export const reviewInterviewReportSchema = z.strictObject({
  heldOn: day.nullish().transform((v) => v ?? null),
  mode: z
    .enum(REVIEW_INTERVIEW_MODES)
    .nullish()
    .transform((v) => v ?? null),
  durationMinutes: z
    .number()
    .int()
    .min(5)
    .max(600)
    .nullish()
    .transform((v) => v ?? null),
  summary: optionalText(8000),
  strengths: optionalText(4000),
  improvements: optionalText(4000),
  /** Souhaits exprimés par le collaborateur (formation, mobilité, conditions de travail…) */
  wishes: optionalText(4000),
});
export type ReviewInterviewReport = z.output<typeof reviewInterviewReportSchema>;
export const reviewInterviewSchema = z.object({
  scheduledAt: z.iso.datetime().nullable(),
  mode: z.enum(REVIEW_INTERVIEW_MODES).nullable(),
  location: z.string().nullable(),
  report: z
    .object({
      heldOn: day.nullable(),
      mode: z.enum(REVIEW_INTERVIEW_MODES).nullable(),
      durationMinutes: z.number().int().nullable(),
      summary: z.string().nullable(),
      strengths: z.string().nullable(),
      improvements: z.string().nullable(),
      wishes: z.string().nullable(),
    })
    .nullable(),
});
export type ReviewInterview = z.infer<typeof reviewInterviewSchema>;

/** Compte rendu complet : date, modalité et synthèse (partagé navigateur / serveur) */
export function reviewInterviewReportComplete(report: ReviewInterview['report']): boolean {
  return !!report?.heldOn && !!report.mode && !!report.summary?.trim();
}

export const hrDecisionSchema = z.strictObject({
  decision: z.enum(['APPROVE', 'RETURN']),
  comment: optionalText(4000),
});
export const signReviewSchema = z.strictObject({ comment: optionalText(4000) });
export const assignEvaluatorSchema = z.strictObject({ evaluatorUserId: z.uuid() });

export const reviewSummarySchema = z.object({
  id: z.uuid(),
  campaignId: z.uuid(),
  campaignLabels: z.record(z.string(), z.string()),
  year: z.number().int(),
  employmentId: z.uuid(),
  employeeName: z.string(),
  companyName: z.string(),
  evaluatorName: z.string().nullable(),
  status: z.enum(REVIEW_STATUSES),
  dueDate: day,
  overallRating: z.number().int().nullable(),
  completedAt: z.iso.datetime().nullable(),
});
export type ReviewSummary = z.infer<typeof reviewSummarySchema>;

export const reviewDetailSchema = reviewSummarySchema.extend({
  templateLabels: z.record(z.string(), z.string()),
  sections: z.array(z.any()),
  steps: z.object({
    selfAssessment: z.boolean(),
    hrReview: z.boolean(),
    signature: z.boolean(),
    objectivesByEmployee: z.boolean(),
  }),
  /** Ouverture de l'auto-évaluation une fois les objectifs validés */
  selfAssessmentOpensOn: day.nullable(),
  /** Commentaire du manager quand il renvoie les objectifs */
  objectivesReturnComment: z.string().nullable(),
  objectivesValidatedAt: z.iso.datetime().nullable(),
  interview: reviewInterviewSchema,
  /** Ce que l'utilisateur voit (selon son rôle et l'étape) */
  selfAnswers: z.any().nullable(),
  managerAnswers: z.any().nullable(),
  hrComment: z.string().nullable(),
  employeeComment: z.string().nullable(),
  objectivesScore: z.number().nullable(),
  objectives: z.array(objectiveSchema),
  nextObjectives: z.array(objectiveSchema),
  actions: z.array(developmentActionSchema),
  signedByEmployeeAt: z.iso.datetime().nullable(),
  signedByManagerAt: z.iso.datetime().nullable(),
  employeeHasAccount: z.boolean(),
  role: z.object({
    employee: z.boolean(),
    evaluator: z.boolean(),
    hr: z.boolean(),
  }),
  can: z.object({
    selfAssess: z.boolean(),
    managerReview: z.boolean(),
    hrReview: z.boolean(),
    sign: z.boolean(),
    assignEvaluator: z.boolean(),
    /** Étape 1 : le collaborateur soumet ses objectifs */
    submitObjectives: z.boolean(),
    /** Étape 2 : le manager valide ou renvoie */
    validateObjectives: z.boolean(),
    /** Planifier l'entretien (évaluateur) */
    planInterview: z.boolean(),
    /** Compte rendu de l'entretien (évaluateur, pendant son évaluation) */
    reportInterview: z.boolean(),
    /** Objectifs de l'année : aussi le collaborateur, pendant son auto-évaluation */
    editObjectives: z.boolean(),
    /** Objectifs de l'année suivante : manager et RH */
    editNextObjectives: z.boolean(),
    editActions: z.boolean(),
    updateActionStatus: z.boolean(),
  }),
});
export type ReviewDetail = Omit<
  z.infer<typeof reviewDetailSchema>,
  'sections' | 'selfAnswers' | 'managerAnswers'
> & {
  sections: ReviewSection[];
  selfAnswers: ReviewAnswers | null;
  managerAnswers: ReviewAnswers | null;
};

/** Note des objectifs : moyenne des taux d'atteinte pondérée par les poids (null : aucun) */
export function objectivesScore(
  objectives: readonly { weight: number; achievement: number | null }[],
) {
  const rated = objectives.filter((o) => o.achievement !== null);
  if (!rated.length) return null;
  const weights = rated.reduce((s, o) => s + o.weight, 0);
  return Math.round((rated.reduce((s, o) => s + o.weight * o.achievement!, 0) / weights) * 10) / 10;
}
