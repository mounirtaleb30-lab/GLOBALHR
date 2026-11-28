import { z } from 'zod';

/**
 * Codes d'erreur STABLES exposés par l'API (traduits côté web).
 * Ne jamais renommer un code existant : c'est un contrat public.
 */
export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  BAD_REQUEST: 'BAD_REQUEST',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  RATE_LIMITED: 'RATE_LIMITED',
  TENANT_SUSPENDED: 'TENANT_SUSPENDED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  INVALID_MFA_CODE: 'INVALID_MFA_CODE',
  CHALLENGE_EXPIRED: 'CHALLENGE_EXPIRED',
  /** Mot de passe provisoire expiré : l'administrateur doit en fixer un nouveau (ADR-069) */
  TEMPORARY_PASSWORD_EXPIRED: 'TEMPORARY_PASSWORD_EXPIRED',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  CSRF_TOKEN_INVALID: 'CSRF_TOKEN_INVALID',
  PASSWORD_POLICY_VIOLATION: 'PASSWORD_POLICY_VIOLATION',
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  MODULE_DEPENDENCY_VIOLATION: 'MODULE_DEPENDENCY_VIOLATION',
  LICENSE_QUOTA_EXCEEDED: 'LICENSE_QUOTA_EXCEEDED',
  SLUG_ALREADY_EXISTS: 'SLUG_ALREADY_EXISTS',
  INVITATION_INVALID: 'INVITATION_INVALID',
  SOD_VIOLATION: 'SOD_VIOLATION',
  LAST_ADMIN: 'LAST_ADMIN',
  SYSTEM_ROLE_READONLY: 'SYSTEM_ROLE_READONLY',
  /** Action critique : une authentification récente (≤ 5 min) est exigée (ADR-047) */
  REAUTH_REQUIRED: 'REAUTH_REQUIRED',
  /** Graphe de workflow invalide (détail des anomalies dans `errors`) */
  WORKFLOW_INVALID: 'WORKFLOW_INVALID',
  /** Fonctionnalité d'un module non activé pour ce client (licence) */
  MODULE_DISABLED: 'MODULE_DISABLED',
  /** Règle de structure organisationnelle enfreinte (règle dans `errors[0].code`, ADR-052) */
  ORG_STRUCTURE_VIOLATION: 'ORG_STRUCTURE_VIOLATION',
  /** Fichier refusé : type réel non autorisé, contenu actif, image illisible (ADR-055) */
  FILE_REJECTED: 'FILE_REJECTED',
  /** L'antivirus a détecté une menace : le fichier n'est pas conservé (ADR-055) */
  FILE_INFECTED: 'FILE_INFECTED',
  /** Fichier d'import inexploitable : colonnes manquantes ou inconnues, trop de lignes… (ADR-056) */
  IMPORT_FILE_INVALID: 'IMPORT_FILE_INVALID',
  /** Règles de paie invalides : anomalies du moteur dans `errors` (path, code, message) — ADR-062 */
  PAYROLL_DEFINITION_INVALID: 'PAYROLL_DEFINITION_INVALID',
  /** Calcul de paie impossible : cause dans `errors[0]` (code, path = entrée ou rubrique) */
  PAYROLL_CALCULATION_FAILED: 'PAYROLL_CALCULATION_FAILED',
  /** Règle de période de paie enfreinte (règle dans `errors[0].code`) — 6.10 */
  PAYROLL_PERIOD_VIOLATION: 'PAYROLL_PERIOD_VIOLATION',
  /** Modèle d'export invalide : anomalies dans `errors` (path, code, message) — 6.12 */
  PAYROLL_EXPORT_INVALID: 'PAYROLL_EXPORT_INVALID',
  /** Production d'un fichier de paie refusée (règle dans `errors[0].code`) — 6.12 */
  PAYROLL_EXPORT_VIOLATION: 'PAYROLL_EXPORT_VIOLATION',
  /** Texte de notification invalide : variables inconnues, accolades mal formées (`errors`) — 6.13 */
  NOTIFICATION_TEMPLATE_INVALID: 'NOTIFICATION_TEMPLATE_INVALID',
  /** Règle de formation non respectée (règle dans `errors[0].code`) — 6.14 */
  TRAINING_VIOLATION: 'TRAINING_VIOLATION',
  /** Règle des entretiens non respectée (règle dans `errors[0].code`) — 6.15 */
  PERFORMANCE_VIOLATION: 'PERFORMANCE_VIOLATION',
  /** Règle carrière et talents non respectée (règle dans `errors[0].code`) — 6.16 */
  TALENT_VIOLATION: 'TALENT_VIOLATION',
  /** Règle temps et présences non respectée (règle dans `errors[0].code`) — 6.17 */
  TIME_VIOLATION: 'TIME_VIOLATION',
  /** Règle de recrutement non respectée (règle dans `errors[0].code`) — 6.18 */
  RECRUITMENT_VIOLATION: 'RECRUITMENT_VIOLATION',
  /** Règle du tableau de bord non respectée (règle dans `errors[0].code`) — 6.22 */
  ANALYTICS_VIOLATION: 'ANALYTICS_VIOLATION',
  /** Règle des rapports personnalisés non respectée (règle dans `errors[0].code`) — 6.23 */
  REPORT_VIOLATION: 'REPORT_VIOLATION',
  /** Règle du serveur d'envoi du client non respectée (règle dans `errors[0].code`) — 6.27 */
  MAIL_SERVER_VIOLATION: 'MAIL_SERVER_VIOLATION',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Détail d'une erreur de validation de champ */
export const fieldErrorSchema = z.object({
  /** Chemin du champ, ex. "address.city" ou "items.0.quantity" */
  path: z.string(),
  /** Code machine (issu de Zod : too_small, invalid_type…) */
  code: z.string(),
  message: z.string(),
});
export type FieldError = z.infer<typeof fieldErrorSchema>;

/**
 * Réponse d'erreur au format RFC 9457 (application/problem+json).
 * Ne contient JAMAIS de trace, de requête SQL ni de nom de table — docs/07 §6.
 */
export const problemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  code: z.enum(Object.values(ErrorCode) as [ErrorCode, ...ErrorCode[]]),
  detail: z.string().optional(),
  instance: z.string().optional(),
  requestId: z.string().optional(),
  errors: z.array(fieldErrorSchema).optional(),
});
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

export const PROBLEM_JSON_CONTENT_TYPE = 'application/problem+json';
