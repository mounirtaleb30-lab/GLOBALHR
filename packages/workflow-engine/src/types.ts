/**
 * Graphe de workflow (stocké en JSON, immuable une fois publié — docs/06 §3.6).
 * Tous les types sont sérialisables tels quels.
 */
export type Labels = { fr: string } & Record<string, string>;

/** Désignation d'un validateur, résolue PAR L'HÔTE à l'exécution (à date) */
export type ApproverRule =
  | { type: 'ROLE'; roleCode: string }
  | { type: 'USER'; userId: string }
  /** Manager du demandeur (N+1, N+2), d'après ses affectations en vigueur */
  | { type: 'INITIATOR_MANAGER'; level: 1 | 2 }
  /** Manager du collaborateur CONCERNÉ par la demande (N+1, N+2) */
  | { type: 'SUBJECT_MANAGER'; level: 1 | 2 }
  /** Responsable de l'unité de l'objet — données d'organisation : Phase 6 */
  | { type: 'ORG_UNIT_HEAD' };

/** Actions système autorisées (liste blanche) ; exécutées par l'hôte */
export const WORKFLOW_ACTIONS = ['SET_SUBJECT_STATUS', 'EMIT_EVENT'] as const;
export type WorkflowAction = (typeof WORKFLOW_ACTIONS)[number];

interface BaseNode {
  key: string;
  labels: Labels;
  /** Position dans l'éditeur visuel (sans effet sur l'exécution) */
  position?: { x: number; y: number };
}

export type WorkflowNode =
  | (BaseNode & { type: 'start' })
  | (BaseNode & {
      type: 'approval';
      approvers: ApproverRule[];
      /** ANY : la première décision l'emporte ; ALL : tous approuvent, un refus suffit à rejeter */
      mode: 'ANY' | 'ALL';
      /** Délai de traitement, en heures (échéance des tâches) */
      slaHours?: number;
      /** Validateurs de repli si aucun n'est trouvé ; sinon l'instance passe en erreur */
      escalation?: ApproverRule[];
    })
  | (BaseNode & { type: 'condition'; expression: string })
  | (BaseNode & { type: 'parallel' })
  | (BaseNode & { type: 'join' })
  | (BaseNode & { type: 'notification'; template: string; recipients: ApproverRule[] })
  | (BaseNode & { type: 'wait'; hours: number })
  | (BaseNode & { type: 'action'; action: WorkflowAction; params: Record<string, string> })
  | (BaseNode & { type: 'end'; result: 'APPROVED' | 'REJECTED' });

export type NodeType = WorkflowNode['type'];

/**
 * Transition. `outcome` : APPROVED / REJECTED (approbation), TRUE / FALSE (condition) ;
 * absent pour les autres nœuds (sortie unique, ou toutes les branches d'un `parallel`).
 */
export interface Transition {
  from: string;
  to: string;
  outcome?: 'APPROVED' | 'REJECTED' | 'TRUE' | 'FALSE';
}

export interface WorkflowGraph {
  nodes: WorkflowNode[];
  transitions: Transition[];
}

// ---------------------------------------------------------------------------
// Exécution
// ---------------------------------------------------------------------------
export type InstanceStatus = 'RUNNING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'ERROR';

export interface PendingApproval {
  mode: 'ANY' | 'ALL';
  assignees: string[];
  /** Décisions reçues : utilisateur → décision */
  decisions: Record<string, 'APPROVE' | 'REJECT'>;
}

/** État d'une instance, persisté par l'hôte (JSON) */
export interface InstanceState {
  status: InstanceStatus;
  /** Nœuds en attente (approbation, attente) */
  waiting: string[];
  approvals: Record<string, PendingApproval>;
  /** Arrivées sur chaque nœud `join` */
  joins: Record<string, number>;
  /** Parcours suivi (nœuds traversés, dans l'ordre) */
  path: string[];
  error?: string;
}

/** Effet demandé à l'hôte (le moteur n'a aucun effet de bord) */
export type Effect =
  | { type: 'CREATE_TASKS'; nodeKey: string; assignees: string[]; slaHours?: number }
  | { type: 'CANCEL_TASKS'; nodeKey: string }
  | { type: 'NOTIFY'; nodeKey: string; template: string; recipients: string[] }
  | { type: 'START_TIMER'; nodeKey: string; hours: number }
  | { type: 'RUN_ACTION'; nodeKey: string; action: WorkflowAction; params: Record<string, string> }
  | { type: 'COMPLETED'; status: Exclude<InstanceStatus, 'RUNNING'> };

export type WorkflowEvent =
  | { type: 'DECISION'; nodeKey: string; userId: string; decision: 'APPROVE' | 'REJECT' }
  | { type: 'TIMER_FIRED'; nodeKey: string }
  | { type: 'CANCEL' };

/** Résolution des validateurs / destinataires par l'hôte (identifiants d'utilisateurs) */
export type ApproverResolver = (rule: ApproverRule) => string[];

export interface StepResult {
  state: InstanceState;
  effects: Effect[];
}
