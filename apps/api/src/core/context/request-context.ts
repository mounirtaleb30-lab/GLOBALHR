import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Contexte propagé implicitement tout au long du traitement d'une requête
 * (docs/04-architecture-multi-tenant.md §3).
 *
 * tenantId / userId seront renseignés EXCLUSIVEMENT par le garde d'authentification
 * (Phase 4) à partir du jeton signé — jamais depuis le corps, l'URL ou un en-tête libre.
 */
export interface RequestContextData {
  requestId: string;
  ip?: string;
  userAgent?: string;
  tenantId?: string;
  userId?: string;
  sessionId?: string;
  /** Dernière (ré)authentification de la session (ADR-047), renseignée par AccessGuard */
  reauthenticatedAt?: Date;
  /** Utilisateur client authentifié (renseigné par AccessGuard, avec tenantId / userId) */
  tenantUser?: {
    email: string;
    capabilities: import('../authorization/capabilities.js').CapabilitySet;
  };
  /** Acteur de l'espace SuperAdmin (jamais combiné avec un tenantId de requête) */
  platform?: {
    userId: string;
    email: string;
    role: 'SUPERADMIN' | 'SUPPORT';
    sessionId: string;
  };
}

const storage = new AsyncLocalStorage<RequestContextData>();

export const RequestContext = {
  run<T>(data: RequestContextData, fn: () => T): T {
    return storage.run(data, fn);
  },

  get(): RequestContextData | undefined {
    return storage.getStore();
  },

  /** Complète le contexte courant (ex. après authentification) */
  assign(patch: Partial<Omit<RequestContextData, 'requestId'>>): void {
    const store = storage.getStore();
    if (!store) throw new Error('No active request context');
    Object.assign(store, patch);
  },
};
