import { z } from 'zod';
import { labelsSchema } from '../i18n.js';

/**
 * Recrutement (ATS, T5-11, ADR-072).
 *
 * - Demande d'ouverture de poste (manager) soumise au circuit « Ouverture de poste ».
 * - Offres créées depuis une demande approuvée, publiées sur la page carrière publique.
 * - Candidats (CVthèque) : candidature en ligne (CV contrôlé, consentement) ou saisie RH.
 * - Pipeline paramétrable (vue Kanban), entretiens planifiés et évalués (grille par
 *   intervenant), comparaison des candidats.
 * - Proposition salariale soumise au circuit « Proposition d'embauche », promesse en PDF,
 *   acceptation ; conversion en collaborateur (dossier, contrat, affectation pré-remplis).
 * - Protection des données : consentement, conservation limitée, anonymisation automatique.
 */
export const REQUISITION_REASONS = ['CREATION', 'REPLACEMENT', 'TEMPORARY', 'OTHER'] as const;
export const REQUISITION_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'FILLED',
] as const;
export type RequisitionStatus = (typeof REQUISITION_STATUSES)[number];
export const OPENING_STATUSES = ['DRAFT', 'PUBLISHED', 'CLOSED'] as const;
export const STAGE_KINDS = ['SCREENING', 'INTERVIEW', 'ASSESSMENT', 'OFFER', 'HIRED'] as const;
export type StageKind = (typeof STAGE_KINDS)[number];
export const APPLICATION_STATUSES = ['ACTIVE', 'REJECTED', 'WITHDRAWN', 'HIRED'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const CANDIDATE_SOURCES = [
  'CAREERS_PAGE',
  'MANUAL',
  'REFERRAL',
  'JOB_BOARD',
  'OTHER',
] as const;
export type CandidateSource = (typeof CANDIDATE_SOURCES)[number];
export const INTERVIEW_STATUSES = ['PLANNED', 'DONE', 'CANCELLED'] as const;
export const RECOMMENDATIONS = ['STRONG_YES', 'YES', 'NO', 'STRONG_NO'] as const;
export const OFFER_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'ACCEPTED',
  'DECLINED',
  'CANCELLED',
] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];
/** Durée de validité du lien de dépôt du CV après une candidature en ligne */
export const CV_UPLOAD_TTL_MINUTES = 30;

/** Règles métier (code dans `errors[0].code` de RECRUITMENT_VIOLATION) */
export const RECRUITMENT_RULES = [
  'APPROVAL_REQUIRED',
  'REQUISITION_NOT_APPROVED',
  'REQUISITION_CLOSED',
  'OPENING_NOT_PUBLISHED',
  'OPENING_CLOSED',
  'STAGE_UNKNOWN',
  'APPLICATION_CLOSED',
  'ALREADY_APPLIED',
  'CONSENT_REQUIRED',
  'NOT_INTERVIEWER',
  'INTERVIEW_CANCELLED',
  'OFFER_EXISTS',
  'OFFER_WRONG_STATUS',
  'OFFER_NOT_ACCEPTED',
  'ALREADY_HIRED',
  'CANDIDATE_ANONYMIZED',
  'CAREERS_DISABLED',
  'UPLOAD_EXPIRED',
  'SETTINGS_INVALID',
  'SALARY_RANGE',
] as const;
export type RecruitmentRule = (typeof RECRUITMENT_RULES)[number];

// ---------------------------------------------------------------------------
// Paramètres : étapes du pipeline, grille d'évaluation, conservation, page carrière
// ---------------------------------------------------------------------------
const stageCode = z.string().regex(/^[A-Z][A-Z0-9_]{1,29}$/);
const criterionKey = z.string().regex(/^[a-z][a-z0-9_]{0,29}$/);
export const pipelineStageSchema = z.strictObject({
  code: stageCode,
  labels: labelsSchema,
  kind: z.enum(STAGE_KINDS),
});
export type PipelineStage = z.infer<typeof pipelineStageSchema>;
export const scorecardCriterionSchema = z.strictObject({ key: criterionKey, labels: labelsSchema });
export type ScorecardCriterion = z.infer<typeof scorecardCriterionSchema>;

export const DEFAULT_PIPELINE: PipelineStage[] = [
  {
    code: 'SCREENING',
    kind: 'SCREENING',
    labels: { fr: 'Présélection', en: 'Screening', ar: 'الفرز الأولي' },
  },
  {
    code: 'HR_INTERVIEW',
    kind: 'INTERVIEW',
    labels: { fr: 'Entretien RH', en: 'HR interview', ar: 'مقابلة الموارد البشرية' },
  },
  {
    code: 'MANAGER_INTERVIEW',
    kind: 'INTERVIEW',
    labels: { fr: 'Entretien manager', en: 'Manager interview', ar: 'مقابلة المدير' },
  },
  { code: 'OFFER', kind: 'OFFER', labels: { fr: 'Proposition', en: 'Offer', ar: 'العرض' } },
  { code: 'HIRED', kind: 'HIRED', labels: { fr: 'Embauché', en: 'Hired', ar: 'تم التوظيف' } },
];
export const DEFAULT_SCORECARD: ScorecardCriterion[] = [
  {
    key: 'skills',
    labels: { fr: 'Compétences techniques', en: 'Technical skills', ar: 'الكفاءات التقنية' },
  },
  { key: 'experience', labels: { fr: 'Expérience', en: 'Experience', ar: 'الخبرة' } },
  { key: 'motivation', labels: { fr: 'Motivation', en: 'Motivation', ar: 'الدافعية' } },
  { key: 'fit', labels: { fr: 'Adéquation à l’équipe', en: 'Team fit', ar: 'الملاءمة مع الفريق' } },
];

/** Contrôle d'un pipeline : codes uniques, une seule étape « embauché », en dernier */
export function pipelineIssues(stages: readonly PipelineStage[]): string[] {
  const issues: string[] = [];
  const codes = stages.map((s) => s.code);
  if (new Set(codes).size !== codes.length) issues.push('Duplicate stage codes');
  const hired = stages.filter((s) => s.kind === 'HIRED');
  if (hired.length !== 1) issues.push('Exactly one HIRED stage');
  else if (stages.at(-1)?.kind !== 'HIRED') issues.push('The HIRED stage comes last');
  if (stages.length < 2) issues.push('At least two stages');
  return issues;
}

export const recruitmentSettingsSchema = z.object({
  stages: z.array(pipelineStageSchema),
  scorecard: z.array(scorecardCriterionSchema),
  retentionMonths: z.number().int(),
  careersEnabled: z.boolean(),
  careersIntro: z.record(z.string(), z.string()).nullable(),
  notifyCandidates: z.boolean(),
});
export type RecruitmentSettings = z.infer<typeof recruitmentSettingsSchema>;
export const updateRecruitmentSettingsSchema = z
  .strictObject({
    stages: z.array(pipelineStageSchema).min(2).max(15).optional(),
    scorecard: z.array(scorecardCriterionSchema).min(1).max(12).optional(),
    retentionMonths: z.number().int().min(1).max(60).optional(),
    careersEnabled: z.boolean().optional(),
    careersIntro: z.record(z.string(), z.string().max(2000)).nullable().optional(),
    notifyCandidates: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.stages)
      for (const message of pipelineIssues(v.stages))
        ctx.addIssue({ code: 'custom', path: ['stages'], message });
    if (v.scorecard) {
      const keys = v.scorecard.map((c) => c.key);
      if (new Set(keys).size !== keys.length)
        ctx.addIssue({ code: 'custom', path: ['scorecard'], message: 'Duplicate criteria' });
    }
  });

// ---------------------------------------------------------------------------
// Briques communes
// ---------------------------------------------------------------------------
const day = z.iso.date();
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const ref = z.object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) });
const userRef = z.object({ id: z.uuid(), displayName: z.string() });
const money = z.number().nonnegative().max(1e9);
const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ().-]{6,30}$/);

// ---------------------------------------------------------------------------
// Demandes d'ouverture de poste
// ---------------------------------------------------------------------------
export const requisitionInputSchema = z
  .strictObject({
    title: z.string().trim().min(2).max(150),
    companyId: z.uuid(),
    jobId: z
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
    orgUnitId: z
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
    /** Poste nominatif (carrière et talents) à pourvoir */
    positionId: z
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
    reason: z.enum(REQUISITION_REASONS),
    replacedEmploymentId: z
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
    headcount: z.number().int().min(1).max(50).default(1),
    contractTypeId: z
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
    salaryMin: money.nullish().transform((v) => v ?? null),
    salaryMax: money.nullish().transform((v) => v ?? null),
    targetDate: day.nullish().transform((v) => v ?? null),
    justification: z.string().trim().min(3).max(2000),
  })
  .superRefine((v, ctx) => {
    if (v.salaryMin !== null && v.salaryMax !== null && v.salaryMin > v.salaryMax)
      ctx.addIssue({ code: 'custom', path: ['salaryMax'], message: 'Fourchette inversée' });
  });
export type RequisitionInput = z.output<typeof requisitionInputSchema>;

export const requisitionSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  title: z.string(),
  company: z.object({ id: z.uuid(), code: z.string(), name: z.string(), currencyCode: z.string() }),
  job: ref.nullable(),
  orgUnit: z.object({ id: z.uuid(), labels: z.record(z.string(), z.string()) }).nullable(),
  position: ref.nullable(),
  reason: z.enum(REQUISITION_REASONS),
  replacedName: z.string().nullable(),
  headcount: z.number().int(),
  hired: z.number().int(),
  contractType: ref.nullable(),
  salaryMin: z.number().nullable(),
  salaryMax: z.number().nullable(),
  targetDate: day.nullable(),
  justification: z.string(),
  status: z.enum(REQUISITION_STATUSES),
  requestedBy: userRef,
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  openings: z.number().int(),
  canCancel: z.boolean(),
  canOpen: z.boolean(),
});
export type Requisition = z.infer<typeof requisitionSchema>;

// ---------------------------------------------------------------------------
// Offres d'emploi
// ---------------------------------------------------------------------------
export const openingInputSchema = z.strictObject({
  requisitionId: z.uuid(),
  title: z.string().trim().min(2).max(150),
  description: z.string().trim().min(10).max(20000),
  location: optionalText(150),
  contractLabel: optionalText(100),
  /** Visible sur la page carrière publique */
  isPublic: z.boolean().default(true),
});
export const updateOpeningSchema = z.strictObject({
  title: z.string().trim().min(2).max(150).optional(),
  description: z.string().trim().min(10).max(20000).optional(),
  location: z.string().trim().max(150).nullable().optional(),
  contractLabel: z.string().trim().max(100).nullable().optional(),
  isPublic: z.boolean().optional(),
});
export const openingSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  requisition: z.object({ id: z.uuid(), reference: z.string(), title: z.string() }),
  company: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
  title: z.string(),
  description: z.string(),
  location: z.string().nullable(),
  contractLabel: z.string().nullable(),
  isPublic: z.boolean(),
  status: z.enum(OPENING_STATUSES),
  stages: z.array(pipelineStageSchema),
  scorecard: z.array(scorecardCriterionSchema),
  publishedAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  counts: z.record(z.string(), z.number()),
  canManage: z.boolean(),
});
export type Opening = z.infer<typeof openingSchema>;

/** Offre publiée (page carrière) : aucune donnée interne */
export const publicOpeningSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  title: z.string(),
  description: z.string(),
  location: z.string().nullable(),
  contractLabel: z.string().nullable(),
  company: z.string(),
  publishedAt: z.iso.datetime(),
});
export type PublicOpening = z.infer<typeof publicOpeningSchema>;
export const careersPageSchema = z.object({
  tenantName: z.string(),
  intro: z.record(z.string(), z.string()).nullable(),
  openings: z.array(publicOpeningSchema),
});
export type CareersPage = z.infer<typeof careersPageSchema>;

/** Candidature en ligne (le CV est déposé ensuite avec le jeton renvoyé) */
export const publicApplySchema = z.strictObject({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  phone: phone.nullish().transform((v) => v ?? null),
  coverLetter: optionalText(5000),
  locale: z.enum(['fr', 'en', 'ar']).default('fr'),
  consent: z.literal(true, { message: 'Consentement requis' }),
  /** Champ piège (laissé vide par un humain) */
  website: z.string().max(0).optional(),
});
export const publicApplyResultSchema = z.object({
  /** Jeton de dépôt du CV (valable 30 minutes) */
  uploadToken: z.string(),
});

// ---------------------------------------------------------------------------
// Candidats et candidatures
// ---------------------------------------------------------------------------
export const candidateInputSchema = z.strictObject({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z
    .email()
    .max(254)
    .nullish()
    .transform((v) => v ?? null),
  phone: phone.nullish().transform((v) => v ?? null),
  source: z.enum(CANDIDATE_SOURCES).default('MANUAL'),
  /** Cooptation : salarié à l'origine */
  referrerUserId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  notes: optionalText(5000),
  /** Consentement recueilli (ex. accord écrit joint au CV) */
  consent: z.boolean(),
  openingId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
});
export const candidateSchema = z.object({
  id: z.uuid(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  source: z.enum(CANDIDATE_SOURCES),
  referrer: userRef.nullable(),
  notes: z.string().nullable(),
  hasCv: z.boolean(),
  cvName: z.string().nullable(),
  consentAt: z.iso.datetime().nullable(),
  retentionUntil: day,
  anonymizedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  applications: z.array(
    z.object({
      id: z.uuid(),
      opening: z.object({ id: z.uuid(), title: z.string(), reference: z.string() }),
      stage: z.string(),
      status: z.enum(APPLICATION_STATUSES),
    }),
  ),
});
export type Candidate = z.infer<typeof candidateSchema>;
export const candidateQuerySchema = z.object({ q: z.string().trim().max(100).optional() });

export const applicationCardSchema = z.object({
  id: z.uuid(),
  candidate: z.object({ id: z.uuid(), name: z.string(), email: z.string().nullable() }),
  stage: z.string(),
  status: z.enum(APPLICATION_STATUSES),
  source: z.enum(CANDIDATE_SOURCES),
  appliedAt: z.iso.datetime(),
  /** Moyenne des évaluations (1 à 5) et recommandations */
  score: z.number().nullable(),
  evaluations: z.number(),
  recommendations: z.record(z.string(), z.number()),
  offerStatus: z.enum(OFFER_STATUSES).nullable(),
});
export type ApplicationCard = z.infer<typeof applicationCardSchema>;

export const interviewSchema = z.object({
  id: z.uuid(),
  stage: z.string(),
  scheduledAt: z.iso.datetime(),
  durationMinutes: z.number().int(),
  location: z.string().nullable(),
  interviewers: z.array(userRef),
  status: z.enum(INTERVIEW_STATUSES),
  evaluations: z.array(
    z.object({
      interviewer: userRef,
      ratings: z.record(z.string(), z.number()),
      recommendation: z.enum(RECOMMENDATIONS),
      comment: z.string().nullable(),
      submittedAt: z.iso.datetime(),
    }),
  ),
  /** L'utilisateur courant est intervenant et n'a pas encore évalué */
  canEvaluate: z.boolean(),
});
export type Interview = z.infer<typeof interviewSchema>;

export const offerSchema = z.object({
  id: z.uuid(),
  status: z.enum(OFFER_STATUSES),
  salary: z.number(),
  currencyCode: z.string(),
  startDate: day,
  contractType: ref.nullable(),
  probationEndDate: day.nullable(),
  conditions: z.string().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  respondedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type Offer = z.infer<typeof offerSchema>;

export const applicationSchema = applicationCardSchema.extend({
  opening: z.object({
    id: z.uuid(),
    title: z.string(),
    reference: z.string(),
    status: z.enum(OPENING_STATUSES),
  }),
  stages: z.array(pipelineStageSchema),
  scorecard: z.array(scorecardCriterionSchema),
  candidate: z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    hasCv: z.boolean(),
    anonymized: z.boolean(),
  }),
  coverLetter: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  events: z.array(
    z.object({
      at: z.iso.datetime(),
      kind: z.string(),
      stage: z.string().nullable(),
      comment: z.string().nullable(),
      by: z.string().nullable(),
    }),
  ),
  interviews: z.array(interviewSchema),
  offer: offerSchema.nullable(),
  employeeId: z.uuid().nullable(),
  canManage: z.boolean(),
});
export type Application = z.infer<typeof applicationSchema>;

export const moveApplicationSchema = z.strictObject({
  stage: stageCode,
  comment: optionalText(1000),
});
export const rejectApplicationSchema = z.strictObject({
  reason: z.string().trim().min(3).max(1000),
  /** Prévenir le candidat par e-mail (si les e-mails aux candidats sont activés) */
  notify: z.boolean().default(true),
});
export const applySchema = z.strictObject({ openingId: z.uuid() });

export const interviewInputSchema = z.strictObject({
  stage: stageCode,
  scheduledAt: z.iso.datetime(),
  durationMinutes: z.number().int().min(15).max(480).default(60),
  location: optionalText(300),
  interviewerUserIds: z.array(z.uuid()).min(1).max(10),
});
export const evaluationInputSchema = z.strictObject({
  ratings: z.record(criterionKey, z.number().int().min(1).max(5)),
  recommendation: z.enum(RECOMMENDATIONS),
  comment: optionalText(3000),
});

export const offerInputSchema = z.strictObject({
  salary: money,
  startDate: day,
  contractTypeId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  probationEndDate: day.nullish().transform((v) => v ?? null),
  conditions: optionalText(3000),
});
export const offerResponseSchema = z.strictObject({ accepted: z.boolean() });

export const convertSchema = z.strictObject({
  /** Inviter un compte (si l'acteur en a le droit et que le candidat a un e-mail) */
  inviteAccount: z.boolean().default(true),
});
export const convertResultSchema = z.object({
  employeeId: z.uuid(),
  employmentId: z.uuid(),
  accountInvited: z.boolean(),
  /** Lien d'activation à transmettre (aucun envoi d'e-mail configuré), sinon null */
  invitationUrl: z.string().nullable(),
  positionFilled: z.boolean(),
  requisitionFilled: z.boolean(),
});
export type ConvertResult = z.infer<typeof convertResultSchema>;

/** Mes entretiens à évaluer */
export const myInterviewSchema = interviewSchema.extend({
  applicationId: z.uuid(),
  candidateName: z.string(),
  openingTitle: z.string(),
});
export type MyInterview = z.infer<typeof myInterviewSchema>;

// ---------------------------------------------------------------------------
// Indicateurs
// ---------------------------------------------------------------------------
export const recruitmentStatsSchema = z.object({
  from: day,
  to: day,
  openRequisitions: z.number(),
  publishedOpenings: z.number(),
  applications: z.number(),
  hires: z.number(),
  /** Délai moyen (jours) entre l'approbation de la demande et l'acceptation de la proposition */
  averageDaysToHire: z.number().nullable(),
  bySource: z.record(z.string(), z.number()),
  /** Candidatures parvenues au moins à chaque étape (pipeline par défaut du client) */
  funnel: z.array(
    z.object({ code: z.string(), labels: z.record(z.string(), z.string()), reached: z.number() }),
  ),
  rejected: z.number(),
});
export type RecruitmentStats = z.infer<typeof recruitmentStatsSchema>;

/**
 * Entonnoir : nombre de candidatures ayant atteint au moins chaque étape (rang maximal
 * atteint, d'après l'historique ; une candidature retenue a atteint la dernière étape).
 */
export function funnel(
  stages: readonly { code: string }[],
  furthest: readonly (string | null)[],
): number[] {
  const rank = new Map(stages.map((s, i) => [s.code, i]));
  return stages.map(
    (_, i) => furthest.filter((code) => code !== null && (rank.get(code) ?? -1) >= i).length,
  );
}

/** Moyenne des notes d'une évaluation (1 à 5), arrondie au dixième */
export function averageScore(ratings: readonly Record<string, number>[]): number | null {
  const all = ratings.flatMap((r) => Object.values(r));
  if (!all.length) return null;
  return Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 10) / 10;
}
