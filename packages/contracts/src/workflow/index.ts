import { z } from 'zod';
import { labelsSchema } from '../i18n.js';

// ---------------------------------------------------------------------------
// Catalogue FERMÉ des objets pouvant suivre un workflow. Un type n'est ajouté qu'avec le
// module qui démarre réellement ses instances (congés, contrats… en Phase 6).
// ---------------------------------------------------------------------------
type VariableType = 'number' | 'string' | 'boolean' | 'date';

export interface WorkflowSubjectDefinition {
  labels: { fr: string; en: string; ar: string };
  /** Variables utilisables dans les conditions (figées au démarrage de l'instance) */
  variables: Record<string, { type: VariableType; labels: { fr: string; en: string; ar: string } }>;
}

export const WORKFLOW_SUBJECTS = {
  ROLE_ASSIGNMENT: {
    labels: {
      fr: 'Attribution de rôle',
      en: 'Role assignment',
      ar: 'إسناد دور',
    },
    variables: {
      roleCode: {
        type: 'string',
        labels: { fr: 'Code du rôle', en: 'Role code', ar: 'رمز الدور' },
      },
      rolePrivileged: {
        type: 'boolean',
        labels: { fr: 'Rôle privilégié', en: 'Privileged role', ar: 'دور امتيازي' },
      },
      tenantWide: {
        type: 'boolean',
        labels: {
          fr: 'Périmètre « tout l’espace »',
          en: '“Entire workspace” scope',
          ar: 'نطاق الفضاء بأكمله',
        },
      },
      permissionCount: {
        type: 'number',
        labels: {
          fr: 'Nombre de permissions du rôle',
          en: 'Number of role permissions',
          ar: 'عدد صلاحيات الدور',
        },
      },
    },
  },
  EMPLOYEE_MOVEMENT: {
    labels: { fr: 'Mouvement de collaborateur', en: 'Employee movement', ar: 'حركة موظف' },
    variables: {
      kind: {
        type: 'string',
        labels: {
          fr: 'Type de mouvement (TRANSFER, PROMOTION, MANAGER_CHANGE, WORKING_TIME, OTHER)',
          en: 'Movement type (TRANSFER, PROMOTION, MANAGER_CHANGE, WORKING_TIME, OTHER)',
          ar: 'نوع الحركة',
        },
      },
      changesOrgUnit: {
        type: 'boolean',
        labels: { fr: 'Change d’unité', en: 'Changes unit', ar: 'تغيير الوحدة' },
      },
      changesManager: {
        type: 'boolean',
        labels: { fr: 'Change de manager', en: 'Changes manager', ar: 'تغيير المدير' },
      },
      changesJob: {
        type: 'boolean',
        labels: { fr: 'Change de poste', en: 'Changes job', ar: 'تغيير المنصب' },
      },
      fte: {
        type: 'number',
        labels: { fr: 'Temps de travail après', en: 'Working time after', ar: 'مدة العمل بعد' },
      },
      companyCode: {
        type: 'string',
        labels: { fr: 'Code de la société', en: 'Company code', ar: 'رمز الشركة' },
      },
    },
  },
  LEAVE_REQUEST: {
    labels: { fr: 'Demande de congé', en: 'Leave request', ar: 'طلب إجازة' },
    variables: {
      days: {
        type: 'number',
        labels: { fr: 'Durée (jours)', en: 'Duration (days)', ar: 'المدة (أيام)' },
      },
      leaveTypeCode: {
        type: 'string',
        labels: { fr: 'Code du type de congé', en: 'Leave type code', ar: 'رمز نوع الإجازة' },
      },
      category: {
        type: 'string',
        labels: {
          fr: 'Catégorie (ANNUAL, SICK, EXCEPTIONAL, UNPAID, RECOVERY, AUTHORIZATION)',
          en: 'Category (ANNUAL, SICK, EXCEPTIONAL, UNPAID, RECOVERY, AUTHORIZATION)',
          ar: 'الفئة',
        },
      },
      isPaid: {
        type: 'boolean',
        labels: { fr: 'Congé rémunéré', en: 'Paid leave', ar: 'إجازة مدفوعة' },
      },
      noticeDays: {
        type: 'number',
        labels: {
          fr: 'Délai de prévenance (jours avant le début)',
          en: 'Notice (days before start)',
          ar: 'مهلة الإشعار (أيام قبل البداية)',
        },
      },
      companyCode: {
        type: 'string',
        labels: { fr: 'Code de la société', en: 'Company code', ar: 'رمز الشركة' },
      },
    },
  },
  LEAVE_CANCELLATION: {
    labels: {
      fr: 'Annulation d’une absence validée',
      en: 'Cancellation of an approved absence',
      ar: 'إلغاء غياب معتمد',
    },
    variables: {
      days: {
        type: 'number',
        labels: { fr: 'Durée (jours)', en: 'Duration (days)', ar: 'المدة (أيام)' },
      },
      leaveTypeCode: {
        type: 'string',
        labels: { fr: 'Code du type de congé', en: 'Leave type code', ar: 'رمز نوع الإجازة' },
      },
      category: {
        type: 'string',
        labels: {
          fr: 'Catégorie (ANNUAL, SICK, EXCEPTIONAL, UNPAID, RECOVERY, AUTHORIZATION)',
          en: 'Category (ANNUAL, SICK, EXCEPTIONAL, UNPAID, RECOVERY, AUTHORIZATION)',
          ar: 'الفئة',
        },
      },
      daysBeforeStart: {
        type: 'number',
        labels: {
          fr: 'Jours restant avant le début',
          en: 'Days left before start',
          ar: 'الأيام المتبقية قبل البداية',
        },
      },
      companyCode: {
        type: 'string',
        labels: { fr: 'Code de la société', en: 'Company code', ar: 'رمز الشركة' },
      },
    },
  },
  TRAINING_REQUEST: {
    labels: { fr: 'Demande de formation', en: 'Training request', ar: 'طلب تكوين' },
    variables: {
      estimatedCost: {
        type: 'number',
        labels: { fr: 'Coût estimé', en: 'Estimated cost', ar: 'التكلفة التقديرية' },
      },
      durationHours: {
        type: 'number',
        labels: { fr: 'Durée (heures)', en: 'Duration (hours)', ar: 'المدة (ساعات)' },
      },
      reasonCode: {
        type: 'string',
        labels: { fr: 'Code du motif', en: 'Reason code', ar: 'رمز السبب' },
      },
      origin: {
        type: 'string',
        labels: {
          fr: 'Origine (EMPLOYEE, MANAGER, HR)',
          en: 'Origin (EMPLOYEE, MANAGER, HR)',
          ar: 'المصدر (EMPLOYEE, MANAGER, HR)',
        },
      },
      inCatalog: {
        type: 'boolean',
        labels: { fr: 'Formation du catalogue', en: 'Catalog course', ar: 'تكوين من الدليل' },
      },
      companyCode: {
        type: 'string',
        labels: { fr: 'Code de la société', en: 'Company code', ar: 'رمز الشركة' },
      },
    },
  },
  JOB_REQUISITION: {
    labels: { fr: 'Ouverture de poste', en: 'Job requisition', ar: 'فتح منصب' },
    variables: {
      reason: {
        type: 'string',
        labels: {
          fr: 'Motif (CREATION, REPLACEMENT, TEMPORARY, OTHER)',
          en: 'Reason (CREATION, REPLACEMENT, TEMPORARY, OTHER)',
          ar: 'السبب (CREATION, REPLACEMENT, TEMPORARY, OTHER)',
        },
      },
      headcount: {
        type: 'number',
        labels: { fr: 'Nombre de postes', en: 'Headcount', ar: 'عدد المناصب' },
      },
      salaryMax: {
        type: 'number',
        labels: {
          fr: 'Salaire maximal prévu',
          en: 'Maximum planned salary',
          ar: 'الأجر الأقصى المتوقع',
        },
      },
      companyCode: {
        type: 'string',
        labels: { fr: 'Code de la société', en: 'Company code', ar: 'رمز الشركة' },
      },
    },
  },
  JOB_OFFER: {
    labels: { fr: 'Proposition d’embauche', en: 'Job offer', ar: 'عرض توظيف' },
    variables: {
      salary: {
        type: 'number',
        labels: { fr: 'Salaire proposé', en: 'Offered salary', ar: 'الأجر المقترح' },
      },
      aboveBudget: {
        type: 'boolean',
        labels: {
          fr: 'Au-dessus de la fourchette de la demande',
          en: 'Above the requisition range',
          ar: 'أعلى من نطاق الطلب',
        },
      },
      companyCode: {
        type: 'string',
        labels: { fr: 'Code de la société', en: 'Company code', ar: 'رمز الشركة' },
      },
    },
  },
} as const satisfies Record<string, WorkflowSubjectDefinition>;

export type WorkflowSubjectType = keyof typeof WORKFLOW_SUBJECTS;
export const WORKFLOW_SUBJECT_TYPES = Object.keys(WORKFLOW_SUBJECTS) as WorkflowSubjectType[];

/** Schéma des variables d'un objet, au format du moteur d'expressions */
export function subjectVariableSchema(type: WorkflowSubjectType): Record<string, VariableType> {
  return Object.fromEntries(
    Object.entries(WORKFLOW_SUBJECTS[type].variables).map(([name, v]) => [name, v.type]),
  );
}

// ---------------------------------------------------------------------------
// Graphe (forme) — la validation de fond est faite par @ghr/workflow-engine
// ---------------------------------------------------------------------------
/**
 * Nœuds proposés par l'éditeur : uniquement ceux dont l'exécution est réalisée de bout en
 * bout. Notification, attente et action (pris en charge par le moteur) seront ouverts avec
 * les modules Notifications et la planification du worker.
 */
export const BUILDER_NODE_TYPES = [
  'start',
  'approval',
  'condition',
  'parallel',
  'join',
  'end',
] as const;
/**
 * Validateurs résolubles (ADR-054) : rôle, utilisateur, manager du demandeur, manager du
 * collaborateur concerné (N+1 / N+2, d'après les affectations en vigueur et le compte lié).
 * Responsable d'unité : quand les unités auront un responsable désigné.
 */
export const AVAILABLE_APPROVER_TYPES = [
  'ROLE',
  'USER',
  'SUBJECT_MANAGER',
  'INITIATOR_MANAGER',
] as const;

const key = z.string().regex(/^[a-z][a-z0-9_]{0,49}$/);
const position = z.object({ x: z.number().finite(), y: z.number().finite() }).optional();
const approverRule = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ROLE'), roleCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,49}$/) }),
  z.strictObject({ type: z.literal('USER'), userId: z.uuid() }),
  z.strictObject({
    type: z.literal('SUBJECT_MANAGER'),
    level: z.union([z.literal(1), z.literal(2)]),
  }),
  z.strictObject({
    type: z.literal('INITIATOR_MANAGER'),
    level: z.union([z.literal(1), z.literal(2)]),
  }),
]);
const base = { key, labels: labelsSchema, position };

export const workflowNodeSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.literal('start') }),
  z.strictObject({
    ...base,
    type: z.literal('approval'),
    approvers: z.array(approverRule).min(1).max(20),
    mode: z.enum(['ANY', 'ALL']),
    slaHours: z.number().int().min(1).max(8760).optional(),
    escalation: z.array(approverRule).max(20).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal('condition'),
    expression: z.string().min(1).max(2000),
  }),
  z.strictObject({ ...base, type: z.literal('parallel') }),
  z.strictObject({ ...base, type: z.literal('join') }),
  z.strictObject({ ...base, type: z.literal('end'), result: z.enum(['APPROVED', 'REJECTED']) }),
]);
export type BuilderNode = z.infer<typeof workflowNodeSchema>;

export const workflowGraphSchema = z.strictObject({
  nodes: z.array(workflowNodeSchema).max(100),
  transitions: z
    .array(
      z.strictObject({
        from: key,
        to: key,
        outcome: z.enum(['APPROVED', 'REJECTED', 'TRUE', 'FALSE']).optional(),
      }),
    )
    .max(300),
});
export type BuilderGraph = z.infer<typeof workflowGraphSchema>;

export const graphIssueSchema = z.object({
  code: z.string(),
  nodeKey: z.string().optional(),
  detail: z.string().optional(),
});
export type GraphIssueDto = z.infer<typeof graphIssueSchema>;

// ---------------------------------------------------------------------------
// Définitions et versions
// ---------------------------------------------------------------------------
export const createWorkflowDefinitionSchema = z.strictObject({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{1,49}$/),
  labels: labelsSchema,
  subjectType: z.enum(WORKFLOW_SUBJECT_TYPES as [WorkflowSubjectType, ...WorkflowSubjectType[]]),
});
export type CreateWorkflowDefinition = z.infer<typeof createWorkflowDefinitionSchema>;

export const updateWorkflowDefinitionSchema = z
  .strictObject({ labels: labelsSchema.optional(), isActive: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });

export const saveDraftSchema = z.strictObject({ graph: workflowGraphSchema });

export const simulateWorkflowSchema = z.strictObject({
  context: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  decisions: z.record(key, z.enum(['APPROVE', 'REJECT'])).default({}),
});

export const workflowVersionSchema = z.object({
  id: z.uuid(),
  versionNumber: z.number().int(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'RETIRED']),
  publishedAt: z.iso.datetime().nullable(),
  instanceCount: z.number().int(),
});

export const workflowDefinitionSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  subjectType: z.string(),
  isActive: z.boolean(),
  /** Version en vigueur (dernière publiée), le cas échéant */
  currentVersion: z.number().int().nullable(),
  hasDraft: z.boolean(),
  updatedAt: z.iso.datetime(),
});
export type WorkflowDefinitionDto = z.infer<typeof workflowDefinitionSchema>;

export const workflowDefinitionDetailSchema = workflowDefinitionSchema.extend({
  versions: z.array(workflowVersionSchema),
  /** Graphe du brouillon, ou de la version en vigueur s'il n'y a pas de brouillon */
  graph: workflowGraphSchema,
  editable: z.boolean(),
  issues: z.array(graphIssueSchema),
});
export type WorkflowDefinitionDetail = z.infer<typeof workflowDefinitionDetailSchema>;

export const simulationResultSchema = z.object({
  status: z.enum(['RUNNING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ERROR']),
  path: z.array(z.string()),
  steps: z.array(z.object({ nodeKey: z.string(), effect: z.record(z.string(), z.unknown()) })),
  error: z.string().optional(),
});
export type SimulationResultDto = z.infer<typeof simulationResultSchema>;

// ---------------------------------------------------------------------------
// Instances et tâches
// ---------------------------------------------------------------------------
export const workflowTaskSchema = z.object({
  id: z.uuid(),
  instanceId: z.uuid(),
  nodeKey: z.string(),
  stepLabels: z.record(z.string(), z.string()),
  definitionLabels: z.record(z.string(), z.string()),
  subjectType: z.string(),
  /** Résumé lisible de l'objet (ex. rôle et bénéficiaire) */
  subjectSummary: z.string(),
  initiator: z.string().nullable(),
  status: z.enum(['OPEN', 'APPROVED', 'REJECTED', 'CANCELLED']),
  dueAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  /** Tâche d'un autre utilisateur traitée par délégation (nom du délégant), sinon null */
  onBehalfOf: z.string().nullable(),
});
export type WorkflowTaskDto = z.infer<typeof workflowTaskSchema>;

// ---------------------------------------------------------------------------
// Délégations (T3-11, ADR-054) : traiter les tâches de validation d'un absent
// ---------------------------------------------------------------------------
export const createDelegationSchema = z
  .strictObject({
    /** Délégant (par défaut : soi-même ; un autre utilisateur exige iam.delegation:manage) */
    fromUserId: z.uuid().optional(),
    toUserId: z.uuid(),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.endsAt > v.startsAt, {
    message: 'La fin doit suivre le début',
    path: ['endsAt'],
  });
export type CreateDelegation = z.infer<typeof createDelegationSchema>;

export const delegationSchema = z.object({
  id: z.uuid(),
  from: z.object({ id: z.uuid(), displayName: z.string() }),
  to: z.object({ id: z.uuid(), displayName: z.string() }),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  reason: z.string().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  status: z.enum(['UPCOMING', 'ACTIVE', 'ENDED', 'REVOKED']),
});
export type DelegationDto = z.infer<typeof delegationSchema>;

export const decideTaskSchema = z.strictObject({
  decision: z.enum(['APPROVE', 'REJECT']),
  comment: z.string().trim().max(1000).optional(),
});

export const workflowInstanceSchema = z.object({
  id: z.uuid(),
  definitionLabels: z.record(z.string(), z.string()),
  versionNumber: z.number().int(),
  subjectType: z.string(),
  subjectSummary: z.string(),
  status: z.enum(['RUNNING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ERROR']),
  error: z.string().nullable(),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  path: z.array(z.string()),
  tasks: z.array(
    z.object({
      nodeKey: z.string(),
      assignee: z.string(),
      status: z.enum(['OPEN', 'APPROVED', 'REJECTED', 'CANCELLED']),
      decidedAt: z.iso.datetime().nullable(),
      comment: z.string().nullable(),
    }),
  ),
});
export type WorkflowInstanceDto = z.infer<typeof workflowInstanceSchema>;
