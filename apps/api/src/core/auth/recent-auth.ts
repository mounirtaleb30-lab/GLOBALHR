import { ErrorCode, REAUTH_WINDOW_MINUTES } from '@ghr/contracts';
import { RequestContext } from '../context/request-context.js';
import { DomainError } from '../errors/domain-error.js';

/**
 * Action critique (ADR-047) : la session doit avoir été (ré)authentifiée depuis moins de
 * 5 minutes, sinon `REAUTH_REQUIRED`. Utilisé par `@RecentAuth()` et, quand le caractère
 * critique dépend de la donnée (document C3), directement par le service.
 */
export function assertRecentAuth(): void {
  const at = RequestContext.get()?.reauthenticatedAt;
  if (!at || at.getTime() < Date.now() - REAUTH_WINDOW_MINUTES * 60_000) {
    throw new DomainError(
      ErrorCode.REAUTH_REQUIRED,
      403,
      'This action requires a recent authentication.',
    );
  }
}
