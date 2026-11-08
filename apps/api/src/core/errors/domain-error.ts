import { ErrorCode, type FieldError } from '@ghr/contracts';

/**
 * Erreur métier ou applicative ATTENDUE, traduite en réponse RFC 9457 par le filtre global.
 * `detail` est destiné au client : il ne doit contenir aucune information technique.
 */
export class DomainError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    readonly detail?: string,
    readonly fieldErrors?: FieldError[],
  ) {
    super(detail ?? code);
    this.name = new.target.name;
  }
}

export class ValidationFailedError extends DomainError {
  constructor(fieldErrors: FieldError[]) {
    super(ErrorCode.VALIDATION_FAILED, 400, 'The request contains invalid data.', fieldErrors);
  }
}

/** Ressource inexistante OU hors périmètre : même réponse, pour ne pas révéler son existence */
export class ResourceNotFoundError extends DomainError {
  constructor(detail = 'The requested resource was not found.') {
    super(ErrorCode.NOT_FOUND, 404, detail);
  }
}

export class ForbiddenError extends DomainError {
  constructor(detail = 'You are not allowed to perform this action.') {
    super(ErrorCode.FORBIDDEN, 403, detail);
  }
}

export class ConflictError extends DomainError {
  constructor(detail: string, code: ErrorCode = ErrorCode.CONFLICT) {
    super(code, 409, detail);
  }
}

export class UnauthenticatedError extends DomainError {
  constructor(code: ErrorCode = ErrorCode.UNAUTHENTICATED, detail = 'Authentication is required.') {
    super(code, 401, detail);
  }
}

export class CsrfTokenError extends DomainError {
  constructor() {
    super(ErrorCode.CSRF_TOKEN_INVALID, 403, 'Missing or invalid anti-CSRF token.');
  }
}

/** Règle métier non respectée (transition d'état, dépendance, quota…) */
export class BusinessRuleError extends DomainError {
  constructor(code: ErrorCode, detail: string, status = 422) {
    super(code, status, detail);
  }
}

/** Erreur de programmation : accès aux données tenant sans contexte tenant */
export class MissingTenantContextError extends Error {
  constructor() {
    super('Tenant-scoped data access attempted without a tenant context');
    this.name = 'MissingTenantContextError';
  }
}
