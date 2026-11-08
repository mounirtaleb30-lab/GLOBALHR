import { ErrorCode } from '@ghr/contracts';
import { RequestContext } from '../../../core/context/request-context.js';
import { UnauthenticatedError } from '../../../core/errors/domain-error.js';

/** Acteur plateforme de la requête (garanti par AccessGuard sur les routes @PlatformAccess) */
export function currentPlatformActor() {
  const actor = RequestContext.get()?.platform;
  if (!actor) throw new UnauthenticatedError(ErrorCode.UNAUTHENTICATED);
  return actor;
}
