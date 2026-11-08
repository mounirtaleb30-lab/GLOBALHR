import type { WorkflowSubjectType } from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';

export type CompletionStatus = 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'ERROR';

/**
 * Traitement propre à un type d'objet, fourni par le module métier qui en est propriétaire
 * (inversion de dépendance : le workflow ne connaît pas les modules métier).
 */
export interface SubjectHandler {
  readonly type: WorkflowSubjectType;
  /** Résumé lisible et neutre (codes, noms) affiché dans le centre de tâches */
  summarize(tx: TenantTransaction, subjectId: string): Promise<string>;
  /** Appelé dans la transaction qui termine l'instance */
  onCompleted(tx: TenantTransaction, subjectId: string, status: CompletionStatus): Promise<void>;
  /**
   * Emploi du collaborateur CONCERNÉ (validateur « manager du collaborateur concerné ») ;
   * null : l'objet ne concerne aucun dossier collaborateur.
   */
  subjectEmployment?(tx: TenantTransaction, subjectId: string): Promise<string | null>;
}

@Injectable()
export class WorkflowSubjectRegistry {
  private readonly handlers = new Map<WorkflowSubjectType, SubjectHandler>();

  register(handler: SubjectHandler): void {
    this.handlers.set(handler.type, handler);
  }

  get(type: string): SubjectHandler {
    const handler = this.handlers.get(type as WorkflowSubjectType);
    if (!handler) throw new Error(`No workflow subject handler registered for ${type}`);
    return handler;
  }
}
