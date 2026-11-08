import { RequestContext } from '../context/request-context.js';
import { UnauthenticatedError } from '../errors/domain-error.js';
import type { CapabilitySet } from './capabilities.js';

export interface TenantActor {
  tenantId: string;
  userId: string;
  sessionId: string;
  capabilities: CapabilitySet;
}

/** Utilisateur client authentifié (garanti par AccessGuard sur les routes @TenantAccess) */
export function currentTenantActor(): TenantActor {
  const ctx = RequestContext.get();
  if (!ctx?.tenantId || !ctx.userId || !ctx.sessionId || !ctx.tenantUser)
    throw new UnauthenticatedError();
  return {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    sessionId: ctx.sessionId,
    capabilities: ctx.tenantUser.capabilities,
  };
}
