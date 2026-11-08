/** Événement de domaine tel que lu dans la table outbox_events */
export interface OutboxDomainEvent {
  id: string;
  tenantId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
  occurredAt: Date;
  attempts: number;
}

/**
 * Abonné à un type d'événement. Garantie at-least-once : un handler DOIT être
 * idempotent (un même événement peut être livré plusieurs fois après une reprise).
 * Pour lire des données tenant, il ouvre son propre runInTenantContext(event.tenantId).
 */
export interface DomainEventHandler {
  readonly name: string;
  readonly eventTypes: readonly string[];
  handle(event: OutboxDomainEvent): Promise<void>;
}

export const DOMAIN_EVENT_HANDLERS = Symbol('DOMAIN_EVENT_HANDLERS');

/** Délai avant nouvelle tentative : exponentiel, borné à 1 heure */
export function retryDelayMs(attempt: number): number {
  return Math.min(60 * 60 * 1000, 1000 * 2 ** Math.max(0, attempt - 1));
}
