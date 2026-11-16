import { z } from 'zod';
import { labelsSchema } from '../i18n.js';
import { evaluationQuestionSchema } from '../training/index.js';

/**
 * Carrière et talents (T5-14, ADR-070).
 *
 * - Revues des talents par comité : session (population, comité, échéance) → propositions des
 *   managers (potentiel selon des critères paramétrables, performance reprise du dernier
 *   entretien terminé, risque et impact de départ) → calibrage → clôture (figé, historisé).
 * - Matrice 9 cases : performance (x) × potentiel (y), niveaux 1 (bas) à 3 (élevé).
 * - Postes nominatifs : emploi + unité + titulaire ; postes clés, plans de succession
 *   (successeurs et maturité), carte des risques.
 * - Viviers (hauts potentiels, experts…), souhaits de mobilité, feedback 360° anonymisé,
 *   vue 360° du collaborateur.
 */
export const TALENT_LEVELS = [1, 2, 3] as const;
export type TalentLevel = (typeof TALENT_LEVELS)[number];
export const RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const SUCCESSION_READINESS = ['NOW', 'ONE_TWO_YEARS', 'THREE_FIVE_YEARS'] as const;
export type SuccessionReadiness = (typeof SUCCESSION_READINESS)[number];
export const TALENT_SESSION_STATUSES = ['DRAFT', 'PROPOSALS', 'CALIBRATION', 'CLOSED'] as const;
export type TalentSessionStatus = (typeof TALENT_SESSION_STATUSES)[number];
export const TALENT_ASSESSMENT_STATUSES = ['PENDING', 'PROPOSED', 'CALIBRATED'] as const;
export const POSITION_STATUSES = ['ACTIVE', 'CLOSED'] as const;
export const MOBILITY_TYPES = ['FUNCTIONAL', 'GEOGRAPHIC', 'BOTH'] as const;
export const MOBILITY_HORIZONS = ['NOW', 'ONE_YEAR', 'TWO_YEARS', 'LATER'] as const;
export const MOBILITY_STATUSES = ['ACTIVE', 'WITHDRAWN'] as const;
export const FEEDBACK_RELATIONSHIPS = [
  'SELF',
  'MANAGER',
  'PEER',
  'DIRECT_REPORT',
  'INTERNAL_CLIENT',
] as const;
export type FeedbackRelationship = (typeof FEEDBACK_RELATIONSHIPS)[number];
export const FEEDBACK_STATUSES = ['OPEN', 'CLOSED', 'CANCELLED'] as const;
export const FEEDBACK_RESPONDENT_STATUSES = ['PENDING', 'SUBMITTED', 'DECLINED'] as const;
/** Réponses jamais anonymes : l'auto-évaluation et celle du manager (affiché aux répondants) */
export const NON_ANONYMOUS_RELATIONSHIPS: readonly FeedbackRelationship[] = ['SELF', 'MANAGER'];
export const DEFAULT_ANONYMITY_THRESHOLD = 3;

/** Règles métier (code dans `errors[0].code` de TALENT_VIOLATION) */
export const TALENT_RULES = [
  'SESSION_NOT_DRAFT',
  'SESSION_CLOSED',
  'WRONG_STEP',
  'NOT_PROPOSER',
  'NOT_CALIBRATOR',
  'OWN_ASSESSMENT',
  'NO_ELIGIBLE_EMPLOYEE',
  'NOT_PROPOSED',
  'CRITERIA_INCOMPLETE',
  'OVERRIDE_REASON_REQUIRED',
  'INCUMBENT_TAKEN',
  'INCUMBENT_IS_SUCCESSOR',
  'COMPANY_MISMATCH',
  'EMPLOYMENT_INACTIVE',
  'POSITION_CLOSED',
  'ALREADY_MEMBER',
  'POOL_INACTIVE',
  'NO_EMPLOYEE_RECORD',
  'NOT_OWNER',
  'WISH_WITHDRAWN',
  'FEEDBACK_CLOSED',
  'NOT_RESPONDENT',
  'ALREADY_ANSWERED',
  'ANSWERS_INCOMPLETE',
  'INVALID_RESPONDENT',
  'DUPLICATE_RESPONDENT',
  'NO_RESPONSE',
  'TEMPLATE_INACTIVE',
  'CRITERIA_INVALID',
] as const;
export type TalentRule = (typeof TALENT_RULES)[number];

// ---------------------------------------------------------------------------
// Matrice 9 cases et risques (calculs partagés navigateur / serveur)
// ---------------------------------------------------------------------------
/**
 * Case de la matrice : 1 (performance et potentiel bas) … 9 (étoile).
 * Lignes = potentiel (1 en bas), colonnes = performance (1 à gauche).
 */
export function nineBox(performance: number, potential: number): number {
  return (potential - 1) * 3 + performance;
}
/** Hauts potentiels : potentiel élevé et performance au moins moyenne, ou potentiel moyen et performance élevée */
export const HIGH_POTENTIAL_BOXES: readonly number[] = [6, 8, 9];
export const isHighPotential = (box: number | null | undefined) =>
  box !== null && box !== undefined && HIGH_POTENTIAL_BOXES.includes(box);

/** Appréciation globale de l'entretien (1 à 5) → niveau de performance (1 à 3) */
export function performanceFromRating(rating: number | null | undefined): TalentLevel | null {
  if (rating === null || rating === undefined) return null;
  return rating <= 2 ? 1 : rating === 3 ? 2 : 3;
}

/** Critères de potentiel (notés 1 à 3) → niveau de potentiel : moyenne arrondie */
export function potentialFromCriteria(scores: readonly number[]): TalentLevel | null {
  if (!scores.length) return null;
  const average = scores.reduce((a, b) => a + b, 0) / scores.length;
  return Math.min(3, Math.max(1, Math.round(average))) as TalentLevel;
}

/**
 * Risque d'un poste (carte des risques) : vacance ou départ probable du titulaire, et
 * profondeur du vivier de successeurs.
 */
export function positionRisk(p: {
  vacant: boolean;
  flightRisk: RiskLevel | null;
  readyNow: number;
  readySoon: number;
}): RiskLevel {
  if (p.vacant || p.flightRisk === 'HIGH') return p.readyNow > 0 ? 'MEDIUM' : 'HIGH';
  if (p.flightRisk === 'MEDIUM') return p.readyNow > 0 ? 'LOW' : 'MEDIUM';
  return p.readyNow + p.readySoon > 0 ? 'LOW' : 'MEDIUM';
}

// ---------------------------------------------------------------------------
// Briques communes
// ---------------------------------------------------------------------------
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_-]{1,29}$/, { message: 'Code : lettres, chiffres, _ ou - (2 à 30)' });
const key = z.string().regex(/^[a-z][a-z0-9_]{0,29}$/);
const day = z.iso.date();
const level = z.number().int().min(1).max(3);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const person = z.object({
  employeeId: z.uuid(),
  employmentId: z.uuid(),
  displayName: z.string(),
  employeeNumber: z.string(),
  companyCode: z.string(),
});
export type TalentPerson = z.infer<typeof person>;
const ref = z.object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) });
const userRef = z.object({ id: z.uuid(), displayName: z.string() });

// ---------------------------------------------------------------------------
// Paramètres : critères de potentiel, seuil d'anonymat
// ---------------------------------------------------------------------------
export const potentialCriterionSchema = z.strictObject({
  key,
  labels: labelsSchema,
  description: optionalText(500),
  isActive: z.boolean().default(true),
});
export type PotentialCriterion = z.output<typeof potentialCriterionSchema>;

export const DEFAULT_POTENTIAL_CRITERIA: PotentialCriterion[] = [
  {
    key: 'aspiration',
    labels: { fr: 'Aspiration', en: 'Aspiration', ar: 'الطموح' },
    description: 'Envie d’évoluer et d’assumer davantage de responsabilités',
    isActive: true,
  },
  {
    key: 'ability',
    labels: { fr: 'Capacité', en: 'Ability', ar: 'القدرة' },
    description: 'Capacité à réussir dans un rôle plus large ou plus complexe',
    isActive: true,
  },
  {
    key: 'learning_agility',
    labels: { fr: 'Agilité d’apprentissage', en: 'Learning agility', ar: 'سرعة التعلم' },
    description: 'Apprend vite de situations nouvelles et s’adapte',
    isActive: true,
  },
  {
    key: 'engagement',
    labels: { fr: 'Engagement', en: 'Engagement', ar: 'الالتزام' },
    description: 'Implication durable dans l’organisation',
    isActive: true,
  },
];

export const talentSettingsSchema = z.object({
  criteria: z.array(potentialCriterionSchema),
  anonymityThreshold: z.number().int(),
});
export type TalentSettings = z.infer<typeof talentSettingsSchema>;
export const updateTalentSettingsSchema = z
  .strictObject({
    criteria: z.array(potentialCriterionSchema).min(1).max(10).optional(),
    anonymityThreshold: z.number().int().min(2).max(10).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.criteria) {
      const keys = v.criteria.map((c) => c.key);
      if (new Set(keys).size !== keys.length)
        ctx.addIssue({ code: 'custom', path: ['criteria'], message: 'Clés de critère en double' });
      if (!v.criteria.some((c) => c.isActive))
        ctx.addIssue({ code: 'custom', path: ['criteria'], message: 'Au moins un critère actif' });
    }
  });

// ---------------------------------------------------------------------------
// Revues des talents (sessions, propositions, calibrage)
// ---------------------------------------------------------------------------
export const talentSessionInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  year: z.number().int().min(2000).max(2100),
  companyIds: z.array(z.uuid()).min(1).max(50),
  orgUnitId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  dueDate: day.nullish().transform((v) => v ?? null),
  committeeUserIds: z.array(z.uuid()).max(20).default([]),
});
export const updateTalentSessionSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  year: z.number().int().min(2000).max(2100).optional(),
  companyIds: z.array(z.uuid()).min(1).max(50).optional(),
  orgUnitId: z.uuid().nullable().optional(),
  dueDate: day.nullable().optional(),
  committeeUserIds: z.array(z.uuid()).max(20).optional(),
});

export const talentSessionSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  year: z.number().int(),
  companies: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string() })),
  orgUnit: z.object({ id: z.uuid(), labels: z.record(z.string(), z.string()) }).nullable(),
  dueDate: day.nullable(),
  status: z.enum(TALENT_SESSION_STATUSES),
  committee: z.array(userRef),
  /** Critères figés au lancement (paramètres en vigueur tant que la session est en préparation) */
  criteria: z.array(potentialCriterionSchema),
  counts: z.object({ total: z.number(), proposed: z.number(), calibrated: z.number() }),
  launchedAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  /** Peut piloter la session (paramétrage, lancement, calibrage, clôture) */
  canManage: z.boolean(),
  /** Membre du comité ou gestionnaire : peut calibrer */
  canCalibrate: z.boolean(),
});
export type TalentSession = z.infer<typeof talentSessionSchema>;

export const talentAssessmentSchema = z.object({
  id: z.uuid(),
  sessionId: z.uuid(),
  sessionName: z.string(),
  sessionStatus: z.enum(TALENT_SESSION_STATUSES),
  person,
  jobLabels: z.record(z.string(), z.string()).nullable(),
  orgUnitLabels: z.record(z.string(), z.string()).nullable(),
  proposer: userRef.nullable(),
  status: z.enum(TALENT_ASSESSMENT_STATUSES),
  /** Performance proposée d'office : appréciation du dernier entretien terminé */
  review: z.object({ id: z.uuid(), rating: z.number().int(), campaignName: z.string() }).nullable(),
  suggestedPerformance: level.nullable(),
  performanceOverride: level.nullable(),
  overrideReason: z.string().nullable(),
  criteriaScores: z.record(z.string(), level).nullable(),
  proposedPerformance: level.nullable(),
  proposedPotential: level.nullable(),
  flightRisk: z.enum(RISK_LEVELS).nullable(),
  departureImpact: z.enum(RISK_LEVELS).nullable(),
  comment: z.string().nullable(),
  finalPerformance: level.nullable(),
  finalPotential: level.nullable(),
  /** Case retenue (calibrée, sinon proposée) ; null tant que rien n'est proposé */
  box: z.number().int().min(1).max(9).nullable(),
  calibrationComment: z.string().nullable(),
  calibratedAt: z.iso.datetime().nullable(),
  canPropose: z.boolean(),
  canCalibrate: z.boolean(),
});
export type TalentAssessment = z.infer<typeof talentAssessmentSchema>;

export const proposeAssessmentSchema = z
  .strictObject({
    criteriaScores: z.record(key, level),
    performanceOverride: level.nullish().transform((v) => v ?? null),
    overrideReason: optionalText(1000),
    flightRisk: z.enum(RISK_LEVELS),
    departureImpact: z.enum(RISK_LEVELS),
    comment: optionalText(2000),
  })
  .superRefine((v, ctx) => {
    if (v.performanceOverride !== null && !v.overrideReason)
      ctx.addIssue({
        code: 'custom',
        path: ['overrideReason'],
        message: 'Justification requise pour ajuster la performance',
      });
  });
export type ProposeAssessment = z.output<typeof proposeAssessmentSchema>;

export const calibrateAssessmentSchema = z.strictObject({
  performance: level,
  potential: level,
  comment: optionalText(2000),
});
export const assignProposerSchema = z.strictObject({ proposerUserId: z.uuid().nullable() });

// ---------------------------------------------------------------------------
// Postes nominatifs, postes clés, successions
// ---------------------------------------------------------------------------
export const positionInputSchema = z.strictObject({
  code,
  labels: labelsSchema,
  companyId: z.uuid(),
  jobId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  orgUnitId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  incumbentEmploymentId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  isKey: z.boolean().default(false),
  keyReason: optionalText(1000),
});
export const updatePositionSchema = z.strictObject({
  labels: labelsSchema.optional(),
  jobId: z.uuid().nullable().optional(),
  orgUnitId: z.uuid().nullable().optional(),
  incumbentEmploymentId: z.uuid().nullable().optional(),
  isKey: z.boolean().optional(),
  keyReason: z.string().trim().max(1000).nullable().optional(),
  status: z.enum(POSITION_STATUSES).optional(),
});

const placement = z.object({
  box: z.number().int().min(1).max(9),
  performance: level,
  potential: level,
  flightRisk: z.enum(RISK_LEVELS).nullable(),
  departureImpact: z.enum(RISK_LEVELS).nullable(),
  sessionName: z.string(),
  year: z.number().int(),
});
export type TalentPlacement = z.infer<typeof placement>;

export const successorSchema = z.object({
  id: z.uuid(),
  person,
  readiness: z.enum(SUCCESSION_READINESS),
  rank: z.number().int(),
  notes: z.string().nullable(),
  placement: placement.nullable(),
});
export type Successor = z.infer<typeof successorSchema>;

export const positionSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  company: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
  job: ref.nullable(),
  orgUnit: z.object({ id: z.uuid(), labels: z.record(z.string(), z.string()) }).nullable(),
  incumbent: person.extend({ placement: placement.nullable() }).nullable(),
  isKey: z.boolean(),
  keyReason: z.string().nullable(),
  status: z.enum(POSITION_STATUSES),
  successorCount: z.number(),
  readyNow: z.number(),
  risk: z.enum(RISK_LEVELS),
});
export type Position = z.infer<typeof positionSchema>;
export const positionDetailSchema = positionSchema.extend({
  successors: z.array(successorSchema),
  /** Collaborateurs occupant aujourd'hui l'emploi dans l'unité (titulaire suggéré) */
  suggestedIncumbents: z.array(person),
});
export type PositionDetail = z.infer<typeof positionDetailSchema>;

export const successorInputSchema = z.strictObject({
  employmentId: z.uuid(),
  readiness: z.enum(SUCCESSION_READINESS),
  notes: optionalText(1000),
});
export const updateSuccessorSchema = z.strictObject({
  readiness: z.enum(SUCCESSION_READINESS).optional(),
  rank: z.number().int().min(1).max(50).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

// ---------------------------------------------------------------------------
// Viviers
// ---------------------------------------------------------------------------
export const poolInputSchema = z.strictObject({
  code,
  labels: labelsSchema,
  description: optionalText(1000),
  isActive: z.boolean().default(true),
});
export const updatePoolSchema = z.strictObject({
  labels: labelsSchema.optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
});
export const poolSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  description: z.string().nullable(),
  isActive: z.boolean(),
  memberCount: z.number(),
});
export type TalentPool = z.infer<typeof poolSchema>;
export const poolMemberSchema = z.object({
  id: z.uuid(),
  person,
  reason: z.string().nullable(),
  addedAt: z.iso.datetime(),
  placement: placement.nullable(),
});
export type PoolMember = z.infer<typeof poolMemberSchema>;
export const poolDetailSchema = poolSchema.extend({
  members: z.array(poolMemberSchema),
  /** Hauts potentiels (dernière revue close) pas encore membres */
  suggestions: z.array(person.extend({ placement })),
});
export type PoolDetail = z.infer<typeof poolDetailSchema>;
export const poolMemberInputSchema = z.strictObject({
  employmentId: z.uuid(),
  reason: optionalText(500),
});

// ---------------------------------------------------------------------------
// Souhaits de mobilité
// ---------------------------------------------------------------------------
export const mobilityWishInputSchema = z.strictObject({
  type: z.enum(MOBILITY_TYPES),
  jobId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  targetText: optionalText(200),
  location: optionalText(200),
  horizon: z.enum(MOBILITY_HORIZONS),
  comment: optionalText(2000),
});
export const updateMobilityWishSchema = z.strictObject({
  type: z.enum(MOBILITY_TYPES).optional(),
  jobId: z.uuid().nullable().optional(),
  targetText: z.string().trim().max(200).nullable().optional(),
  location: z.string().trim().max(200).nullable().optional(),
  horizon: z.enum(MOBILITY_HORIZONS).optional(),
  comment: z.string().trim().max(2000).nullable().optional(),
});
export const mobilityManagerCommentSchema = z.strictObject({
  comment: z.string().trim().min(1).max(2000),
});
export const mobilityWishSchema = z.object({
  id: z.uuid(),
  person,
  type: z.enum(MOBILITY_TYPES),
  job: ref.nullable(),
  targetText: z.string().nullable(),
  location: z.string().nullable(),
  horizon: z.enum(MOBILITY_HORIZONS),
  comment: z.string().nullable(),
  status: z.enum(MOBILITY_STATUSES),
  managerComment: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  canEdit: z.boolean(),
  canComment: z.boolean(),
});
export type MobilityWish = z.infer<typeof mobilityWishSchema>;

// ---------------------------------------------------------------------------
// Feedback 360°
// ---------------------------------------------------------------------------
export const feedbackTemplateInputSchema = z
  .strictObject({
    code,
    labels: labelsSchema,
    questions: z.array(evaluationQuestionSchema).min(1).max(30),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    const keys = v.questions.map((q) => q.key);
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: 'custom', path: ['questions'], message: 'Clés de question en double' });
  });
export const updateFeedbackTemplateSchema = z.strictObject({
  labels: labelsSchema.optional(),
  questions: z.array(evaluationQuestionSchema).min(1).max(30).optional(),
  isActive: z.boolean().optional(),
});
/** Questionnaire 360° type, proposé à la création (modifiable) */
export const DEFAULT_FEEDBACK_QUESTIONS: z.input<typeof evaluationQuestionSchema>[] = [
  {
    key: 'communication',
    type: 'RATING',
    labels: {
      fr: 'Communique clairement et écoute',
      en: 'Communicates clearly and listens',
      ar: 'يتواصل بوضوح ويُصغي',
    },
  },
  {
    key: 'collaboration',
    type: 'RATING',
    labels: { fr: 'Coopère et partage', en: 'Cooperates and shares', ar: 'يتعاون ويتقاسم' },
  },
  {
    key: 'results',
    type: 'RATING',
    labels: { fr: 'Tient ses engagements', en: 'Delivers on commitments', ar: 'يفي بالتزاماته' },
  },
  {
    key: 'leadership',
    type: 'RATING',
    labels: {
      fr: 'Mobilise et fait grandir les autres',
      en: 'Engages and develops others',
      ar: 'يحفّز الآخرين ويطوّرهم',
    },
  },
  {
    key: 'strengths',
    type: 'TEXT',
    required: false,
    labels: { fr: 'Ses points forts', en: 'Strengths', ar: 'نقاط القوة' },
  },
  {
    key: 'improvements',
    type: 'TEXT',
    required: false,
    labels: {
      fr: 'Ce qu’il ou elle pourrait améliorer',
      en: 'Areas for improvement',
      ar: 'ما يمكن تحسينه',
    },
  },
];

export const feedbackTemplateSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  questions: z.array(evaluationQuestionSchema),
  isActive: z.boolean(),
});
export type FeedbackTemplate = z.infer<typeof feedbackTemplateSchema>;

const respondentInput = z.strictObject({
  userId: z.uuid(),
  relationship: z.enum(FEEDBACK_RELATIONSHIPS).exclude(['SELF']),
});
export const feedbackRequestInputSchema = z.strictObject({
  subjectEmploymentId: z.uuid(),
  templateId: z.uuid(),
  dueDate: day,
  includeSelf: z.boolean().default(true),
  respondents: z.array(respondentInput).min(1).max(30),
});
export const addRespondentsSchema = z.strictObject({
  respondents: z.array(respondentInput).min(1).max(30),
});

export const feedbackRespondentSchema = z.object({
  id: z.uuid(),
  user: userRef,
  relationship: z.enum(FEEDBACK_RELATIONSHIPS),
  status: z.enum(FEEDBACK_RESPONDENT_STATUSES),
});
export const feedbackRequestSchema = z.object({
  id: z.uuid(),
  subject: person,
  template: ref,
  dueDate: day,
  status: z.enum(FEEDBACK_STATUSES),
  anonymityThreshold: z.number().int(),
  /** Visibles du demandeur et des RH seulement (jamais du collaborateur évalué) */
  respondents: z.array(feedbackRespondentSchema).nullable(),
  counts: z.object({ invited: z.number(), submitted: z.number(), declined: z.number() }),
  requestedBy: userRef,
  createdAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  canManage: z.boolean(),
  canSeeResults: z.boolean(),
});
export type FeedbackRequest = z.infer<typeof feedbackRequestSchema>;

/** Questionnaire à remplir par un répondant (ses propres réponses seulement) */
export const feedbackTaskSchema = z.object({
  respondentId: z.uuid(),
  requestId: z.uuid(),
  subjectName: z.string(),
  relationship: z.enum(FEEDBACK_RELATIONSHIPS),
  anonymous: z.boolean(),
  dueDate: day,
  requestStatus: z.enum(FEEDBACK_STATUSES),
  status: z.enum(FEEDBACK_RESPONDENT_STATUSES),
  questions: z.array(evaluationQuestionSchema),
  answers: z.record(z.string(), z.unknown()).nullable(),
});
export type FeedbackTask = z.infer<typeof feedbackTaskSchema>;
export const feedbackAnswersSchema = z.strictObject({
  answers: z.record(z.string(), z.union([z.number(), z.boolean(), z.string().max(4000)])),
});

export const feedbackResultsSchema = z.object({
  requestId: z.uuid(),
  subject: person,
  template: ref,
  questions: z.array(evaluationQuestionSchema),
  anonymityThreshold: z.number().int(),
  groups: z.array(
    z.object({
      /** OTHERS : groupes trop petits regroupés pour atteindre le seuil d'anonymat */
      relationship: z.enum([...FEEDBACK_RELATIONSHIPS, 'OTHERS']),
      respondents: z.number(),
      ratings: z.record(z.string(), z.number()),
      choices: z.record(z.string(), z.record(z.string(), z.number())),
      comments: z.record(z.string(), z.array(z.string())),
    }),
  ),
  /** Réponses non affichées faute d'atteindre le seuil, même regroupées */
  hiddenRespondents: z.number(),
  /** Moyenne de chaque question notée, hors auto-évaluation */
  overall: z.record(z.string(), z.number()),
});
export type FeedbackResults = z.infer<typeof feedbackResultsSchema>;

type Answer = number | boolean | string;
interface Response_ {
  relationship: FeedbackRelationship;
  answers: Record<string, Answer>;
}

/**
 * Agrégation anonymisée du feedback 360° (partagée, testée) : l'auto-évaluation et le
 * manager sont affichés tels quels ; les autres groupes seulement s'ils atteignent le seuil,
 * sinon regroupés en « autres » ; en dessous, les réponses ne sont pas restituées.
 * Les commentaires sont mélangés (ordre alphabétique) pour ne pas trahir l'ordre de réponse.
 */
export function aggregateFeedback(
  questions: readonly z.infer<typeof evaluationQuestionSchema>[],
  responses: readonly Response_[],
  threshold: number,
): Pick<FeedbackResults, 'groups' | 'hiddenRespondents' | 'overall'> {
  const by = new Map<FeedbackRelationship, Response_[]>();
  for (const r of responses) by.set(r.relationship, [...(by.get(r.relationship) ?? []), r]);
  const shown: { relationship: FeedbackRelationship | 'OTHERS'; items: Response_[] }[] = [];
  const small: Response_[] = [];
  for (const rel of FEEDBACK_RELATIONSHIPS) {
    const items = by.get(rel) ?? [];
    if (!items.length) continue;
    if (NON_ANONYMOUS_RELATIONSHIPS.includes(rel) || items.length >= threshold)
      shown.push({ relationship: rel, items });
    else small.push(...items);
  }
  let hidden = 0;
  if (small.length >= threshold) shown.push({ relationship: 'OTHERS', items: small });
  else hidden = small.length;

  const summarize = (items: readonly Response_[]) => {
    const ratings: Record<string, number> = {};
    const choices: Record<string, Record<string, number>> = {};
    const comments: Record<string, string[]> = {};
    for (const q of questions) {
      const values = items.map((i) => i.answers[q.key]).filter((v) => v !== undefined);
      if (q.type === 'RATING') {
        const nums = values.filter((v): v is number => typeof v === 'number');
        if (nums.length)
          ratings[q.key] = Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
      } else if (q.type === 'TEXT') {
        const texts = values
          .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
          .map((v) => v.trim());
        if (texts.length) comments[q.key] = texts.sort((a, b) => a.localeCompare(b));
      } else {
        const counts: Record<string, number> = {};
        for (const v of values) counts[String(v)] = (counts[String(v)] ?? 0) + 1;
        if (values.length) choices[q.key] = counts;
      }
    }
    return { ratings, choices, comments };
  };
  const groups = shown.map((g) => ({
    relationship: g.relationship,
    respondents: g.items.length,
    ...summarize(g.items),
  }));
  const others = shown.filter((g) => g.relationship !== 'SELF').flatMap((g) => g.items);
  return { groups, hiddenRespondents: hidden, overall: summarize(others).ratings };
}

// ---------------------------------------------------------------------------
// Vue 360° du collaborateur
// ---------------------------------------------------------------------------
export const talentProfileSchema = z.object({
  employee: z.object({
    id: z.uuid(),
    displayName: z.string(),
    employments: z.array(
      z.object({
        id: z.uuid(),
        companyCode: z.string(),
        companyName: z.string(),
        employeeNumber: z.string(),
        hireDate: day,
        terminationDate: day.nullable(),
        isPrimary: z.boolean(),
      }),
    ),
  }),
  /** Parcours : affectations successives (emploi, unité) */
  career: z.array(
    z.object({
      from: day,
      to: day.nullable(),
      companyCode: z.string(),
      jobLabels: z.record(z.string(), z.string()).nullable(),
      orgUnitLabels: z.record(z.string(), z.string()).nullable(),
    }),
  ),
  skills: z
    .array(
      z.object({
        skillId: z.uuid(),
        labels: z.record(z.string(), z.string()),
        level: z.number().int(),
        source: z.string(),
      }),
    )
    .nullable(),
  reviews: z.array(
    z.object({
      id: z.uuid(),
      campaignName: z.string(),
      year: z.number().int(),
      status: z.string(),
      overallRating: z.number().int().nullable(),
      objectivesScore: z.number().nullable(),
      completedAt: z.iso.datetime().nullable(),
    }),
  ),
  trainings: z.array(
    z.object({
      sessionId: z.uuid(),
      title: z.string(),
      endDate: day,
      status: z.string(),
    }),
  ),
  /** Données confidentielles de la revue des talents : absentes pour le collaborateur lui-même */
  talent: z
    .object({
      current: placement.nullable(),
      history: z.array(placement),
      positions: z.array(ref.extend({ isKey: z.boolean() })),
      successorFor: z.array(ref.extend({ readiness: z.enum(SUCCESSION_READINESS) })),
      pools: z.array(ref),
    })
    .nullable(),
  mobility: z.array(mobilityWishSchema),
  feedback: z.array(
    z.object({
      requestId: z.uuid(),
      template: ref,
      status: z.enum(FEEDBACK_STATUSES),
      closedAt: z.iso.datetime().nullable(),
      submitted: z.number(),
      canSeeResults: z.boolean(),
    }),
  ),
});
export type TalentProfile = z.infer<typeof talentProfileSchema>;
